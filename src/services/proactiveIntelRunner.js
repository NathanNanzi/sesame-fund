/**
 * proactiveIntelRunner — 一手金融情报巡检与聊天窗主动投递调度器（v4.3）
 *
 * 完整流水线：
 *  1. 拉取持仓基金前十大重仓股（复用日级缓存，不重复请求）→ 构建个人持仓敏感图谱
 *  2. 并行拉取 5 个实测一手源（公募法定公告 / 重仓股法定公告 / 东财 7×24 电报 / 新浪快讯 / 腾讯实时行情）
 *  3. 两级确定性过滤 + 2-gram 跨源去重 + 盘面 Priced-In 交叉验证
 *  4. 2B 预算内按所选人设调小额 LLM 润色（超额或无 Key 自动降级 0 Token 人设简报）
 *  5. 投递至智囊聊天窗（不打乱用户原会话）→ 若用户不在智囊页，点亮底栏「智囊」呼吸光晕（1A）
 *  6. 3B 规则：交易时段或重磅法定公告（周末/盘后也放行）在每日预算内推送安卓本地通知
 */

import useFundStore from '../store/useFundStore';
import useTradeStore from '../store/useTradeStore';
import useAccountStore from '../store/useAccountStore';
import useSettingsStore from '../store/useSettingsStore';
import useProactiveStore, {
  deriveProactivityPolicyFromLimit,
  getProactivityTierById,
  getTodayProactiveStats,
  withProactivePatrolLock,
} from '../store/useProactiveStore';
import useChatStore from '../store/useChatStore';
import { fetchFundHoldings } from './fundProfileService';
import { fetchAllPrimaryIntel } from './infoConnectorService';
import { fetchQuantAdjustedHistory } from './quantHistoryService';
import {
  buildEffectiveNavSeries,
  stepTechnicalEdgeMachine,
} from './intradayWatchEngine';
import {
  buildPortfolioExposureGraph,
  filterAndRankIntelEvents,
  composePersonaIntelBrief,
} from './intelPipelineEngine';
import {
  getChinaClock,
  evaluateScheduledCheckIns,
  evaluateActionablePortfolioAlerts,
} from './proactiveAgentEngine';
import { computePortfolioSummaryData } from '../utils/fundAnalyticsCore';
import { isLLMConfigured, generateShortProactiveBrief } from './aiService';
import { notifyProactiveSignal } from '../utils/notificationHelper';

const AUTO_SCAN_COOLDOWN_MS = 10 * 60 * 1000; // 自动巡检 10 分钟节流，防浪费电量与流量
let inFlightPromise = null;
let decisionInFlight = null;
let companionInFlight = null;
let watchInFlight = null;

export { withProactivePatrolLock };

/**
 * 全局串行主动巡检调度入口：
 * 合并 60s 定时器、回前台唤醒与手动刷新触发的巡检请求，确保同一时刻只有一条巡检链路在执行，
 * 从调度层+原子配额层双保险杜绝并发竞态穿透每日上限。
 */
export async function runProactivePatrolCycle({
  isAdvisorVisible = false,
  includeWatchAndIntel = true,
} = {}) {
  return withProactivePatrolLock(async () => {
    const decision = await runPortfolioDecisionPatrol({ isAdvisorVisible }).catch(() => null);
    let watch = null;
    if (includeWatchAndIntel) {
      watch = await runIntradayWatchPatrol({ isAdvisorVisible }).catch(() => null);
    }
    const companion = await runProactiveCompanionCheckIn({ isAdvisorVisible }).catch(() => null);
    let intel = null;
    if (includeWatchAndIntel) {
      intel = await runPrimaryIntelPatrol({ force: false, isAdvisorVisible }).catch(() => null);
    }
    return { ok: true, decision, watch, companion, intel };
  });
}

/**
 * 账本决策型主动巡检（优先级高于新闻快讯，优先使用用户每日主动配额）：
 * 覆盖 7天费率解锁与刹车 / 14:35尾盘唯一行动决策单 / 晚间官方净值真实日结 / 定投前置护航 / 持仓结构排雷体检
 */
export async function runPortfolioDecisionPatrol({ isAdvisorVisible = false } = {}) {
  const proactive = useProactiveStore.getState();
  if (!proactive.enabled) {
    return { ok: true, skipped: 'disabled', delivered: 0 };
  }
  const nowMs = Date.now();
  if (!proactive.canDeliverProactiveChat({ channel: 'decision', nowMs })) {
    return { ok: true, skipped: 'quota_or_quiet', delivered: 0 };
  }
  if (decisionInFlight) return decisionInFlight;

  decisionInFlight = (async () => {
    try {
      const funds = useFundStore.getState().funds;
      const estimations = useFundStore.getState().estimations;
      const tradeState = useTradeStore.getState();
      const accounts = useAccountStore.getState().accounts;
      const settings = useSettingsStore.getState();

      // 复用缓存拉取前 8 只持仓基金的重仓股（供跨基金重仓重合排雷，失败静默降级）
      const heldCodes = Array.from(
        new Set(
          (tradeState.transactions || [])
            .filter((tx) => tx.status === 'confirmed' && tx.fundCode)
            .map((tx) => tx.fundCode)
        )
      ).slice(0, 8);
      if (heldCodes.length === 0) {
        return { ok: true, skipped: 'empty_portfolio', delivered: 0 };
      }

      const holdingsByFund = {};
      await Promise.all(
        heldCodes.map(async (code) => {
          const h = await fetchFundHoldings(code).catch(() => null);
          if (h?.items?.length > 0) holdingsByFund[code] = h;
        })
      );

      const cur = useProactiveStore.getState();
      const todayStats = getTodayProactiveStats(cur, nowMs);
      const alerts = evaluateActionablePortfolioAlerts({
        nowMs,
        funds,
        estimations,
        transactions: tradeState.transactions,
        dcaPlans: tradeState.dcaPlans,
        accounts,
        settings,
        holdingsByFund,
        sentSlotsToday: todayStats.sentSlotsToday,
        decisionSentDates: cur.decisionSentDates,
        mutedCategories: cur.mutedCategories,
      });

      if (alerts.length === 0) {
        return { ok: true, delivered: 0, skipped: 'no_alert' };
      }

      // 单次自动巡检最多投递 1 条最高优账本决策，严防连环刷屏
      const top = alerts[0];
      const deliverNowMs = Date.now();
      const clock = getChinaClock(deliverNowMs);
      const extraSlotKeys = [];
      if (top.slotKey.startsWith('decision:preclose_brief:')) {
        extraSlotKeys.push(`slot:decision_window:${clock.dateStr}`);
      } else if (top.slotKey.startsWith('decision:eod_recap:')) {
        extraSlotKeys.push(`slot:evening_recap:${clock.dateStr}`);
      }

      // 原子校验并预占 1 个名额（防异步竞态突破上限）
      const quota = useProactiveStore.getState().tryConsumeProactiveQuota({
        channel: 'decision',
        slotKey: top.slotKey,
        nowMs: deliverNowMs,
        decisionCooldownKey: top.decisionCooldownKey || '',
        extraSlotKeys,
      });
      if (!quota.allowed) {
        return { ok: true, delivered: 0, skipped: quota.reason || 'quota_or_quiet' };
      }

      const msgId = useChatStore.getState().appendProactiveMessage(
        {
          dedupKey: top.slotKey,
          content: top.content,
          model: `芝麻账本决策 · ${top.tag}`,
        },
        { quotaAlreadyConsumed: true }
      );
      if (!msgId) {
        useProactiveStore.getState().rollbackConsumedQuota(quota.rollbackToken);
        return { ok: true, delivered: 0, skipped: 'duplicate_msg' };
      }

      if (!isAdvisorVisible) {
        useProactiveStore.getState().addUnreadProactive(msgId);
      }

      const isOffHours = !clock.isWeekday || clock.hour >= 21 || clock.hour < 8;
      if (
        useProactiveStore.getState().canPushNotification(top.slotKey, {
          isCriticalStatutory: false,
          isP0Macro: false,
          isOffHours,
          allowOffHours: Boolean(top.allowOffHours),
          forDeliveredChat: true,
          nowMs: deliverNowMs,
        })
      ) {
        const pushed = await notifyProactiveSignal({
          key: top.slotKey,
          eyebrow: `芝麻 · ${top.tag}`,
          title: top.title,
          summary: top.content.replace(/[*`#]+/g, '').replace(/\s+/g, ' ').slice(0, 110),
          fundCode: top.fundCode || '',
          primaryAction: { type: 'open_advisor_inbox' },
        });
        if (pushed) {
          useProactiveStore.getState().markNotified(top.slotKey, deliverNowMs);
        }
      }

      return { ok: true, delivered: 1, slotKey: top.slotKey, tag: top.tag };
    } finally {
      decisionInFlight = null;
    }
  })();

  return decisionInFlight;
}

/**
 * 执行一次一手情报巡检与主动播报
 * @param {Object} opts
 * @param {boolean} opts.force - 手动点「立即巡检」时设为 true，跳过 10 分钟节流
 * @param {boolean} opts.isAdvisorVisible - 用户当前是否正停留在「智囊」页（不在时点亮底栏呼吸光晕）
 */
export async function runPrimaryIntelPatrol({ force = false, isAdvisorVisible = false } = {}) {
  const proactive = useProactiveStore.getState();
  if (!proactive.enabled || !proactive.intelEnabled) {
    return { ok: true, skipped: 'disabled', delivered: 0 };
  }
  if (!force && proactive.mutedCategories?.includes('primary_intel')) {
    return { ok: true, skipped: 'muted', delivered: 0 };
  }
  if (!force && Date.now() - (proactive.lastIntelScanAt || 0) < AUTO_SCAN_COOLDOWN_MS) {
    return { ok: true, skipped: 'throttled', delivered: 0 };
  }
  // 自动巡检提前检查总上限、新闻 25% 子配额、冷却与夜间免打扰，未通过直接短路省电省流量
  if (!force && !proactive.canDeliverProactiveChat({ channel: 'intel' })) {
    return { ok: true, skipped: 'quota_or_quiet', delivered: 0 };
  }
  if (inFlightPromise) return inFlightPromise;

  inFlightPromise = (async () => {
    try {
      const funds = useFundStore.getState().funds;
      const estimations = useFundStore.getState().estimations;
      const transactions = useTradeStore.getState().transactions;
      const accounts = useAccountStore.getState().accounts;

      // 1) 初步构建持仓基金列表，并并行获取前十大重仓股（fetchFundHoldings 内置持久化缓存）
      const prelimGraph = buildPortfolioExposureGraph({
        funds,
        transactions,
        accounts,
        estimations,
      });
      if (prelimGraph.allFundCodes.length === 0) {
        proactive.recordIntelScan({ totalRaw: 0, accepted: 0, reason: 'empty_portfolio' });
        return { ok: true, skipped: 'empty_portfolio', delivered: 0 };
      }

      const holdingsByFund = {};
      await Promise.all(
        prelimGraph.allFundCodes.slice(0, 8).map(async (code) => {
          const h = await fetchFundHoldings(code).catch(() => null);
          if (h?.items?.length > 0) holdingsByFund[code] = h;
        })
      );

      // 2) 构建完整的反向实体暴露图谱
      const exposureGraph = buildPortfolioExposureGraph({
        funds,
        transactions,
        accounts,
        holdingsByFund,
        estimations,
      });

      // 3) 并行拉取 5 个实测一手源
      const fetched = await fetchAllPrimaryIntel({
        fundCodes: exposureGraph.allFundCodes,
        stockCodes: exposureGraph.allStockCodes,
      });

      const limit =
        typeof proactive.dailyChatLimit === 'number'
          ? proactive.dailyChatLimit
          : getProactivityTierById(proactive.proactivityTier).maxDailyChatMessages;
      const tier = deriveProactivityPolicyFromLimit(limit);
      // 自动巡检单次最多投递 1 条新闻，杜绝单轮灌多条刷屏；手动点击「立即巡检」最多返回 3 条
      const maxIntelItems = force ? 3 : 1;

      // 4) 两级漏斗 + 跨源去重 + Priced-In 交叉验证
      const filtered = filterAndRankIntelEvents({
        events: fetched.events,
        exposureGraph,
        priceMap: fetched.priceMap,
        seenEventIds: force ? [] : proactive.seenIntelIds,
        minImpactScore: tier.id === 'companion' ? 56 : 62,
        maxItems: maxIntelItems,
      });

      proactive.recordIntelScan({
        totalRaw: filtered.totalRaw,
        dedupCount: filtered.dedupCount,
        accepted: filtered.accepted.length,
        sourceStats: fetched.stats,
      });

      if (filtered.accepted.length === 0) {
        return {
          ok: true,
          delivered: 0,
          totalRaw: filtered.totalRaw,
          dedupCount: filtered.dedupCount,
        };
      }

      // 5) 逐条按人设生成简报并写入智囊聊天流
      const clock = getChinaClock();
      const isOffHours = !clock.isWeekday || clock.hour >= 21 || clock.hour < 8;
      const hasKey = isLLMConfigured();
      const deliveredIds = [];
      const seenNow = [];

      for (const item of filtered.accepted) {
        const currentProactive = useProactiveStore.getState();
        if (
          !currentProactive.canDeliverProactiveChat({
            channel: 'intel',
            isCriticalStatutory: item.allowOffHoursNotify,
            isP0Macro: Boolean(item.isP0Macro),
            force,
          })
        ) {
          break;
        }
        const allowAi = hasKey && currentProactive.canSpendAiBriefToken();
        const brief = await composePersonaIntelBrief(item, {
          personaId: currentProactive.personaId,
          allowAiPolish: allowAi,
          callLlmShort: allowAi ? generateShortProactiveBrief : null,
        });
        if (brief.usedLlm) {
          useProactiveStore.getState().markAiBriefSpent();
        }

        // 在异步 LLM 润色完成之后、写入之前执行原子占坑，彻底堵死并发竞态突破每日上限
        const deliverNowMs = Date.now();
        const slotKey = `intel:${item.id}`;
        const quota = force
          ? { allowed: true, reason: 'manual_force', rollbackToken: null }
          : useProactiveStore.getState().tryConsumeProactiveQuota({
              channel: 'intel',
              slotKey,
              isCriticalStatutory: item.allowOffHoursNotify,
              isP0Macro: Boolean(item.isP0Macro),
              nowMs: deliverNowMs,
              force: false,
            });
        if (!quota.allowed) {
          break;
        }

        const msgId = useChatStore.getState().appendProactiveMessage(
          {
            content: brief.text,
            model: brief.usedLlm ? `芝麻主动简报 · ${brief.personaName} (AI解读)` : `芝麻主动简报 · ${brief.personaName}`,
            proactiveIntel: {
              id: item.id,
              sourceLabel: item.sourceLabel,
              primaryLevel: item.primaryLevel,
              isCriticalStatutory: Boolean(item.isCriticalStatutory),
              publishedAt: item.publishedAt,
              title: item.title,
              rawSnippet: item.rawSnippet,
              sourceUrl: item.sourceUrl || '',
              pdfUrl: item.pdfUrl || '',
              noticeCategory: item.noticeCategory,
              impactScore: item.impactScore,
              matchedFunds: item.matchedFunds,
              matchedStocks: item.matchedStocks,
              pricedIn: item.pricedIn,
              actionHint: item.actionHint,
              personaId: brief.personaId,
              personaName: brief.personaName,
              usedLlm: brief.usedLlm,
            },
          },
          { quotaAlreadyConsumed: !force, manualForce: Boolean(force) }
        );

        seenNow.push(item.id);

        if (msgId) {
          deliveredIds.push(msgId);
          if (force) {
            useProactiveStore.getState().markProactiveChatDelivered(slotKey, deliverNowMs, {
              channel: 'intel',
              manualForce: true,
            });
          }
          // 1A：用户当前不在芝麻页时，点亮底栏「芝麻」呼吸光晕（零红点）
          if (!isAdvisorVisible) {
            useProactiveStore.getState().addUnreadProactive(msgId);
          }

          // 严守每日总上限与夜间免打扰：P0 宏观与重磅法定公告仅在白日/非静默且未超上限时推送
          const canNotify = useProactiveStore.getState().canPushNotification(slotKey, {
            isCriticalStatutory: item.allowOffHoursNotify,
            isP0Macro: Boolean(item.isP0Macro),
            isOffHours,
            forDeliveredChat: !force,
            nowMs: deliverNowMs,
          });
          if (canNotify) {
            const topFund = item.matchedFunds[0];
            const pushed = await notifyProactiveSignal({
              key: slotKey,
              eyebrow: item.isP0Macro
                ? `🚨 P0 重大宏观 · ${item.macroCategory || '全球市场'}`
                : `${item.sourceLabel} · ${item.noticeCategory}`,
              title: item.isP0Macro
                ? item.title
                : topFund
                  ? `关联持仓「${topFund.name}」`
                  : item.title,
              summary: brief.text.replace(/\s+/g, ' ').slice(0, 110),
              fundCode: topFund?.code || '',
              primaryAction: { type: 'open_advisor_inbox' },
            });
            if (pushed) {
              useProactiveStore.getState().markNotified(slotKey, deliverNowMs);
            }
          }
        } else if (!force) {
          useProactiveStore.getState().rollbackConsumedQuota(quota.rollbackToken);
        }
      }

      useProactiveStore.getState().markIntelSeen(seenNow);

      return {
        ok: true,
        delivered: deliveredIds.length,
        totalRaw: filtered.totalRaw,
        dedupCount: filtered.dedupCount,
      };
    } finally {
      inFlightPromise = null;
    }
  })();

  return inFlightPromise;
}

/**
 * 执行一次分档主动陪伴打卡检查（早盘/午盘/异动/14:35 尾盘决策/收盘复盘，严格服从用户所选档位与冷却退避）
 */
export async function runProactiveCompanionCheckIn({ isAdvisorVisible = false } = {}) {
  const proactive = useProactiveStore.getState();
  const limit =
    typeof proactive.dailyChatLimit === 'number'
      ? proactive.dailyChatLimit
      : getProactivityTierById(proactive.proactivityTier).maxDailyChatMessages;
  const tier = deriveProactivityPolicyFromLimit(limit);
  if (!proactive.enabled || tier.maxDailyChatMessages <= 0) {
    return { ok: true, delivered: 0, skipped: 'silent' };
  }
  const nowMs = Date.now();
  if (!proactive.canDeliverProactiveChat({ channel: 'companion', nowMs })) {
    return { ok: true, delivered: 0, skipped: 'quota_or_quiet' };
  }
  if (companionInFlight) return companionInFlight;

  companionInFlight = (async () => {
    try {
      const funds = useFundStore.getState().funds;
      const estimations = useFundStore.getState().estimations;
      const tradeState = useTradeStore.getState();
      const accounts = useAccountStore.getState().accounts;

      const summary = computePortfolioSummaryData({
        funds,
        estimations,
        transactions: tradeState.transactions,
        dcaPlans: tradeState.dcaPlans,
        accounts,
        getPosition: tradeState.getPosition,
        accountId: 'all',
      });

      const cur = useProactiveStore.getState();
      const todayStats = getTodayProactiveStats(cur, nowMs);
      const checkIn = evaluateScheduledCheckIns({
        nowMs,
        tier,
        holdings: summary.holdings,
        sentSlotsToday: todayStats.sentSlotsToday,
        deliveredTodayCount: todayStats.proactiveChatCountToday,
        lastDeliveredTs: cur.lastProactiveChatTs,
        consecutiveDismisses: cur.consecutiveDismisses,
      });

      if (!checkIn) {
        return { ok: true, delivered: 0, skipped: 'no_slot' };
      }

      const deliverNowMs = Date.now();
      const quota = useProactiveStore.getState().tryConsumeProactiveQuota({
        channel: 'companion',
        slotKey: checkIn.slotKey,
        nowMs: deliverNowMs,
      });
      if (!quota.allowed) {
        return { ok: true, delivered: 0, skipped: quota.reason || 'quota_or_quiet' };
      }

      const msgId = useChatStore.getState().appendProactiveMessage(
        {
          dedupKey: checkIn.slotKey,
          content: checkIn.content,
          model: `芝麻主动陪伴 · ${checkIn.tag}`,
        },
        { quotaAlreadyConsumed: true }
      );

      if (msgId) {
        if (!isAdvisorVisible) {
          useProactiveStore.getState().addUnreadProactive(msgId);
        }
        const clock = getChinaClock(deliverNowMs);
        const isOffHours = !clock.isWeekday || clock.hour >= 21 || clock.hour < 8;
        if (
          useProactiveStore.getState().canPushNotification(checkIn.slotKey, {
            isCriticalStatutory: false,
            isOffHours,
            forDeliveredChat: true,
            nowMs: deliverNowMs,
          })
        ) {
          const pushed = await notifyProactiveSignal({
            key: checkIn.slotKey,
            eyebrow: `芝麻 · ${checkIn.tag}`,
            title: checkIn.title,
            summary: checkIn.content.replace(/[*`#]+/g, '').slice(0, 100),
            primaryAction: { type: 'open_advisor_inbox' },
          });
          if (pushed) {
            useProactiveStore.getState().markNotified(checkIn.slotKey, deliverNowMs);
          }
        }
        return { ok: true, delivered: 1, slotKey: checkIn.slotKey };
      }

      useProactiveStore.getState().rollbackConsumedQuota(quota.rollbackToken);
      return { ok: true, delivered: 0, skipped: 'duplicate_msg' };
    } finally {
      companionInFlight = null;
    }
  })();

  return companionInFlight;
}

/**
 * 主动看盘技术面巡检（边沿触发状态机 + 冷却防抖 + 短平快实时反馈）
 * - 盘中采用指数/ETF 代理实时 K 线，盘后自动以官方复权净值校正
 * - 绝不因均线震荡刷屏；只在真实边沿跃迁时向聊天窗投递 1-2 句短平快提醒
 */
export async function runIntradayWatchPatrol({ isAdvisorVisible = false, maxFunds = 8 } = {}) {
  const proactive = useProactiveStore.getState();
  if (!proactive.enabled || !proactive.techWatchEnabled) {
    return { ok: true, skipped: 'disabled', delivered: 0 };
  }
  const enabledSignals = Array.isArray(proactive.enabledTechSignals)
    ? proactive.enabledTechSignals
    : [];
  if (enabledSignals.length === 0) {
    return { ok: true, skipped: 'no_signals', delivered: 0 };
  }
  if (!proactive.canDeliverProactiveChat({ channel: 'watch' })) {
    return { ok: true, skipped: 'quota_or_quiet', delivered: 0 };
  }
  if (watchInFlight) return watchInFlight;

  watchInFlight = (async () => {
    try {
      const funds = useFundStore.getState().funds;
      const estimations = useFundStore.getState().estimations;
      const tradeState = useTradeStore.getState();
      const accounts = useAccountStore.getState().accounts;
      const summary = computePortfolioSummaryData({
        funds,
        estimations,
        transactions: tradeState.transactions,
        dcaPlans: tradeState.dcaPlans,
        accounts,
        getPosition: tradeState.getPosition,
        accountId: 'all',
      });

      const targets = (summary.holdings || []).slice(0, maxFunds);
      if (targets.length === 0) return { ok: true, delivered: 0, skipped: 'empty_portfolio' };

      const clock = getChinaClock();
      const isOffHours = !clock.isWeekday || clock.hour >= 21 || clock.hour < 8;
      let mergedStates = { ...(useProactiveStore.getState().techWatchStates || {}) };
      const allTriggered = [];

      await Promise.all(
        targets.map(async (h) => {
          const hist = await fetchQuantAdjustedHistory(h.code).catch(() => null);
          if (!hist?.ok || !Array.isArray(hist.points) || hist.points.length < 15) return;
          const est = estimations[h.code];
          const isOfficial = Boolean(est?.isOfficialUpdated);
          const liveNav = !isOfficial && est?.estNav > 0 ? est.estNav : h.fund?.nav || 0;
          const liveChangePct =
            !isOfficial && typeof est?.estChangePercent === 'number'
              ? est.estChangePercent
              : Number(h.fund?.dailyChange) || 0;

          const { series, dataModeLabel } = buildEffectiveNavSeries({
            history: hist.points,
            liveNav,
            liveDate: clock.dateStr,
            isOfficialUpdated: isOfficial,
          });

          const res = stepTechnicalEdgeMachine({
            fund: { code: h.code, name: h.name, type: h.fund?.type || '' },
            series,
            dataModeLabel,
            liveChangePct,
            enabledSignals,
            prevStateMap: mergedStates,
            nowMs: Date.now(),
          });
          mergedStates = { ...mergedStates, ...res.nextStateMap };
          if (res.triggered.length > 0) {
            allTriggered.push(...res.triggered);
          }
        })
      );

      useProactiveStore.getState().setTechWatchStates(mergedStates);

      let delivered = 0;
      for (const sig of allTriggered) {
        const deliverNowMs = Date.now();
        const quota = useProactiveStore.getState().tryConsumeProactiveQuota({
          channel: 'watch',
          slotKey: sig.key,
          isCriticalStatutory: false,
          isP0Macro: false,
          nowMs: deliverNowMs,
        });
        if (!quota.allowed) {
          break;
        }
        const msgId = useChatStore.getState().appendProactiveMessage(
          {
            dedupKey: sig.key,
            content: sig.shortFeedback,
            model: `芝麻主动看盘 · ${sig.signalName}`,
          },
          { quotaAlreadyConsumed: true }
        );
        if (msgId) {
          delivered++;
          if (!isAdvisorVisible) {
            useProactiveStore.getState().addUnreadProactive(msgId);
          }
          if (
            useProactiveStore.getState().canPushNotification(sig.key, {
              isCriticalStatutory: false,
              isOffHours,
              forDeliveredChat: true,
              nowMs: deliverNowMs,
            })
          ) {
            const pushed = await notifyProactiveSignal({
              key: sig.key,
              eyebrow: `主动看盘 · ${sig.signalName}`,
              title: `${sig.fundName} ${sig.label}`,
              summary: sig.shortFeedback.slice(0, 110),
              fundCode: sig.fundCode,
              primaryAction: { type: 'open_advisor_inbox' },
            });
            if (pushed) {
              useProactiveStore.getState().markNotified(sig.key, deliverNowMs);
            }
          }
        } else {
          useProactiveStore.getState().rollbackConsumedQuota(quota.rollbackToken);
        }
      }

      return { ok: true, delivered, scanned: targets.length };
    } finally {
      watchInFlight = null;
    }
  })();

  return watchInFlight;
}
