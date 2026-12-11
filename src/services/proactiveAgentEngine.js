/**
 * proactiveAgentEngine — 零 Token 消耗的本地事件驱动主动智囊引擎（Rule-First, LLM-Second）
 *
 * 严格遵循主动式 Agent 工程原则：
 * 1. Event-Driven Trigger：只在真实高价值事件命中时发声，绝不无故刷屏。
 * 2. Rule-First, LLM-Second：所有触发评估均在本地毫秒级确定性计算，零 API 费用；
 *    仅在用户点击 NBA 按钮进入深聊时，才携带完整上下文唤醒大模型。
 * 3. Mixed Autonomy：主动场景只提供提案与直达按钮，涉及动账/修改的动作必须由用户点击确认。
 * 4. Notification Budget & Cooldown：严格遵守用户的屏蔽类别、冷却期与每日通知上限。
 */

import { calcAvgHoldingDays, calcPosition } from '../utils/tradeEngine.js';
import { evaluateStrategyDailySignal } from '../utils/quantBacktestEngine.js';
import { isValidLiveEstimation } from '../utils/marketHours.js';

/**
 * 判断定投/定时加减仓计划在某交易日是否安排了执行（不依赖是否已过 execTime，供扣款日前置护航使用）
 */
export function isPlanScheduledOnDate(plan, nowInput = new Date()) {
  if (!plan || !plan.isActive) return false;
  const clock = getChinaClock(nowInput);
  if (!clock.isWeekday) return false;

  const freq = plan.frequency || 'weekly';
  if (freq === 'daily') return true;
  if (freq === 'weekly') {
    return clock.day === Number(plan.dayOfWeek || 3);
  }
  if (freq === 'biweekly') {
    if (clock.day !== Number(plan.dayOfWeek || 3)) return false;
    const baseMs = plan.startDate
      ? Date.parse(`${String(plan.startDate).slice(0, 10)}T00:00:00+08:00`)
      : Date.parse(`${clock.dateStr.slice(0, 4)}-01-01T00:00:00+08:00`);
    const curMs = Date.parse(`${clock.dateStr}T00:00:00+08:00`);
    if (!Number.isFinite(baseMs) || !Number.isFinite(curMs)) return false;
    const diffWeeks = Math.floor((curMs - baseMs) / (7 * 24 * 3600 * 1000));
    return diffWeeks >= 0 && diffWeeks % 2 === 0;
  }
  if (freq === 'monthly') {
    const targetDay = Math.min(28, Math.max(1, Number(plan.dayOfMonth || 15)));
    const todayDate = Number(clock.dateStr.slice(8, 10));
    if (todayDate === targetDay) return true;
    // 若目标日落在周末，顺延到紧邻的周一
    if (clock.day === 1 && (todayDate === targetDay + 1 || todayDate === targetDay + 2)) {
      return true;
    }
    return false;
  }
  return false;
}

/**
 * 获取中国标准时间（UTC+8）组件，不依赖宿主机本地时区与夏令时，确保在任意设备准确判断 A 股交易日与 15:00 截点
 */
export function getChinaClock(nowInput = new Date()) {
  const rawMs = nowInput instanceof Date ? nowInput.getTime() : Number(nowInput);
  const safeMs = Number.isFinite(rawMs) ? rawMs : Date.now();
  const cn = new Date(safeMs + 8 * 3600000);
  const year = cn.getUTCFullYear();
  const month = cn.getUTCMonth() + 1;
  const date = cn.getUTCDate();
  const day = cn.getUTCDay(); // 0=Sun .. 6=Sat
  const hour = cn.getUTCHours();
  const minute = cn.getUTCMinutes();
  const totalMinutes = hour * 60 + minute;
  const isWeekday = day >= 1 && day <= 5;
  const isTradingSession = isWeekday && totalMinutes >= 9 * 60 + 25 && totalMinutes < 15 * 60;
  const isPreCloseWindow = isWeekday && totalMinutes >= 14 * 60 && totalMinutes < 15 * 60;
  const minutesToCutoff = isWeekday && totalMinutes < 15 * 60 ? 15 * 60 - totalMinutes : 0;
  const isWeeklyReviewTime =
    (day === 5 && totalMinutes >= 15 * 60 + 15) || day === 6 || day === 0;
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;

  return {
    day,
    hour,
    minute,
    totalMinutes,
    isWeekday,
    isTradingSession,
    isPreCloseWindow,
    minutesToCutoff,
    isWeeklyReviewTime,
    dateStr,
  };
}

function isLowConfidenceIntradayFund(fund) {
  const txt = `${fund?.type || ''} ${fund?.name || ''}`;
  return /债券|纯债|货币|短债|同业存单|QDII/i.test(txt);
}

/**
 * 批量扫描持仓基金的量化策略实盘信号（仅针对已启用且含 quantDsl 的策略）
 * - 复用带日级缓存的 fetchQuantAdjustedHistory，零 LLM 费用
 */
export async function scanPortfolioQuantSignals({
  funds = [],
  estimations = {},
  transactions = [],
  activeStrategies = [],
  selectedAccountId = 'all',
  maxFunds = 6,
} = {}) {
  const quantSkills = (activeStrategies || []).filter((s) => s?.quantDsl);
  if (quantSkills.length === 0) return {};

  const fundMap = new Map(funds.map((f) => [f.code, f]));
  const heldCodes = Array.from(
    new Set(
      (transactions || [])
        .filter(
          (tx) =>
            tx.status === 'confirmed' &&
            (selectedAccountId === 'all' || (tx.accountId || 'alipay') === selectedAccountId)
        )
        .map((tx) => tx.fundCode)
        .filter(Boolean)
    )
  ).slice(0, maxFunds);

  if (heldCodes.length === 0) return {};

  const { fetchQuantAdjustedHistory } = await import('./quantHistoryService.js');
  const resultMap = {};
  await Promise.all(
    heldCodes.map(async (code) => {
      const f = fundMap.get(code);
      if (!f) return;
      const histRes = await fetchQuantAdjustedHistory(code).catch(() => null);
      if (!histRes?.ok || !Array.isArray(histRes.points) || histRes.points.length < 5) return;

      const codeTxs = transactions.filter(
        (tx) =>
          tx.fundCode === code &&
          tx.status === 'confirmed' &&
          (selectedAccountId === 'all' || (tx.accountId || 'alipay') === selectedAccountId)
      );
      const nav = Number(f.nav) > 0 ? Number(f.nav) : 1;
      const pos = calcPosition(codeTxs, nav);
      if (!(pos.totalShares > 0)) return;

      const buyTxs = codeTxs.filter((tx) => tx.type === 'buy');
      const avgDays = calcAvgHoldingDays(buyTxs);
      const est = estimations[code];
      const hasEst = isValidLiveEstimation(est, f.navDate || '');
      const liveNav = hasEst && est.estNav > 0 ? est.estNav : nav;
      const liveChangePct = hasEst ? est.estChangePercent : f.dailyChange;

      const matched = [];
      for (const skill of quantSkills) {
        const targetCode = skill.quantDsl?.fundCode;
        // 策略绑定了特定基金时仅匹配该基金；通用策略匹配全部持仓权益基金
        if (targetCode && targetCode !== code) continue;
        const evalRes = evaluateStrategyDailySignal({
          dsl: skill.quantDsl,
          history: histRes.points,
          liveNav,
          liveChangePct,
          position: pos,
          avgHoldingDays: avgDays,
        });
        if (evalRes && evalRes.signal && evalRes.signal !== 'hold') {
          matched.push({
            skillId: skill.id,
            skillName: skill.name,
            ...evalRes,
          });
        }
      }

      if (matched.length > 0) {
        resultMap[code] = matched;
      }
    })
  );

  return resultMap;
}

/**
 * 解析单只基金生效的止盈/止跌配置：
 * - 若该基金配置了独立阈值：严格服从其 enabled 开关与独立 takeProfit/stopLoss（互不串扰）；
 * - 若未配置独立阈值：沿用全局默认 settings.takeProfit / settings.stopLoss。
 */
export function resolveFundThreshold(fundCode, settings = {}) {
  const rawGlobalTP = Number(settings?.takeProfit);
  const rawGlobalSL = Number(settings?.stopLoss);
  const globalTP = Number.isFinite(rawGlobalTP) && rawGlobalTP > 0 ? rawGlobalTP : 10;
  const globalSL = Number.isFinite(rawGlobalSL) && rawGlobalSL < 0 ? rawGlobalSL : -5;

  const custom = fundCode ? settings?.fundThresholds?.[fundCode] : null;
  if (custom && typeof custom === 'object') {
    const rawTP = Number(custom.takeProfit);
    const rawSL = Number(custom.stopLoss);
    return {
      enabled: custom.enabled !== false,
      takeProfit: Number.isFinite(rawTP) && rawTP > 0 ? rawTP : globalTP,
      stopLoss: Number.isFinite(rawSL) && rawSL < 0 ? rawSL : globalSL,
      isCustom: true,
    };
  }
  return {
    enabled: true,
    takeProfit: globalTP,
    stopLoss: globalSL,
    isCustom: false,
  };
}

/**
 * 确定性主动洞察评估器（纯函数，可直接单测）
 * @returns {Array<ProactiveInsight>} 按优先级降序排列
 */
export function evaluateProactiveInsights({
  funds = [],
  estimations = {},
  transactions = [],
  dcaPlans = [],
  pendingOrders = [],
  historicalPnl = [],
  accounts = [],
  selectedAccountId = 'all',
  settings = {},
  quantSignalsByFund = {},
  proactivePrefs = {},
  now = new Date(),
  scopeFundCode = null, // 传入时仅返回与该基金强相关的情境提示（基金详情页）
} = {}) {
  if (proactivePrefs?.enabled === false) return [];

  const clock = getChinaClock(now);
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const dismissedUntil = proactivePrefs?.dismissedUntil || {};
  const mutedCategories = new Set(proactivePrefs?.mutedCategories || []);
  const fundMap = new Map(funds.map((f) => [f.code, f]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  const isSuppressed = (key, category) => {
    if (mutedCategories.has(category)) return true;
    const until = Number(dismissedUntil[key]) || 0;
    return until > nowMs;
  };

  // 按账户汇总当前真实持仓
  const confirmedTxs = (transactions || []).filter((tx) => tx.status === 'confirmed');
  const activeAccountFilter = (tx) =>
    selectedAccountId === 'all' || (tx.accountId || 'alipay') === selectedAccountId;

  const scopedTxs = confirmedTxs.filter(activeAccountFilter);
  const byFundAcc = new Map();
  const heldAccountIds = new Set();

  for (const tx of confirmedTxs) {
    const accId = tx.accountId || 'alipay';
    const k = `${accId}|${tx.fundCode}`;
    if (!byFundAcc.has(k)) byFundAcc.set(k, { accId, code: tx.fundCode, txs: [] });
    byFundAcc.get(k).txs.push(tx);
  }

  const holdings = [];
  let totalAsset = 0;

  for (const group of byFundAcc.values()) {
    const f = fundMap.get(group.code) || {
      code: group.code,
      name: group.txs[0]?.fundName || group.code,
      nav: group.txs[0]?.nav || 1,
      dailyChange: 0,
    };
    const nav = Number(f.nav) > 0 ? Number(f.nav) : 1;
    const pos = calcPosition(group.txs, nav);
    if (!(pos.totalShares > 0.01)) continue;

    heldAccountIds.add(group.accId);
    if (selectedAccountId !== 'all' && group.accId !== selectedAccountId) continue;

    const est = estimations[group.code];
    const hasEst =
      isValidLiveEstimation(est, f.navDate || '', now) &&
      !isLowConfidenceIntradayFund(f);
    const liveChangePct = hasEst ? est.estChangePercent : Number(f.dailyChange) || 0;
    const liveNav = hasEst && est.estNav > 0 ? est.estNav : nav;
    const liveVal = pos.totalShares * liveNav;
    const liveProfit = liveVal - pos.totalInvested;
    const liveRate = pos.totalInvested > 0 ? (liveProfit / pos.totalInvested) * 100 : 0;
    const buyTxs = group.txs.filter((t) => t.type === 'buy');
    const avgDays = calcAvgHoldingDays(buyTxs, now);
    const acc = accountMap.get(group.accId) || { id: group.accId, name: '支付宝', role: 'unset' };

    totalAsset += liveVal;
    holdings.push({
      code: group.code,
      name: f.name || group.code,
      fund: f,
      accountId: group.accId,
      accountName: acc.name,
      accountRole: acc.role || 'unset',
      currentValue: liveVal,
      holdingProfit: liveProfit,
      holdingRate: liveRate,
      liveChangePct,
      hasEst,
      avgDays,
    });
  }

  for (const h of holdings) {
    h.weightPct = totalAsset > 0 ? (h.currentValue / totalAsset) * 100 : 0;
  }
  // 实盘账户优先于模拟账户，高仓位优先
  holdings.sort((a, b) => {
    const roleScore = (r) => (r === 'real' ? 2 : r === 'unset' ? 1 : 0);
    const diff = roleScore(b.accountRole) - roleScore(a.accountRole);
    if (diff !== 0) return diff;
    return b.currentValue - a.currentValue;
  });

  const insights = [];
  const cutoffHint =
    clock.minutesToCutoff > 0 && clock.minutesToCutoff <= 90
      ? `距 15:00 截点剩 ${clock.minutesToCutoff} 分钟`
      : clock.isTradingSession
        ? '15:00 前操作按今日净值确认'
        : '下一交易日 15:00 前可操作';

  // ===== 触发器 1：量化策略实盘买卖信号 + 止盈止损阈值 + 7天锁定刹车 =====
  const candidateHoldings = scopeFundCode
    ? holdings.filter((h) => h.code === scopeFundCode)
    : holdings;

  for (const h of candidateHoldings) {
    const qList = quantSignalsByFund?.[h.code] || [];
    for (const q of qList) {
      const key = `quant:${h.code}:${q.skillId}:${q.signal}:${clock.dateStr}`;
      if (isSuppressed(key, 'quant_signal')) continue;
      const isBuy = q.signal === 'buy';
      const isBlocked = q.signal === 'blocked_7d';
      const roleTag = h.accountRole === 'real' ? '实盘 · ' : h.accountRole === 'sim' ? '模拟 · ' : '';

      insights.push({
        key,
        category: 'quant_signal',
        priority: isBlocked ? 96 : h.accountRole === 'real' ? 100 : 97,
        tone: isBlocked ? 'warn' : isBuy ? 'accent' : 'rise',
        eyebrow: `${roleTag}量化信号 · ${q.label}`,
        title: `${h.name} 触发「${q.skillName}」`,
        summary: `${q.reason}（${cutoffHint}）`,
        fundCode: h.code,
        fundName: h.name,
        accountId: h.accountId,
        notifiable: !isBlocked,
        primaryAction: {
          label: isBlocked ? '查看风控说明' : '问芝麻怎么操作',
          type: 'ask_advisor',
          prompt: `我的${h.accountName}（${h.accountRole === 'real' ? '实盘' : h.accountRole === 'sim' ? '模拟' : '未标注'}）持仓「${h.name}（${h.code}）」今天触发了量化策略「${q.skillName}」的【${q.label}】信号：${q.reason}。请结合我当前持仓占比(${h.weightPct.toFixed(1)}%)、持有天数(${h.avgDays}天)和 15:00 截点，告诉我具体应该怎么去原平台操作、金额多少、需要注意什么？`,
        },
        secondaryAction: !isBlocked
          ? {
              label: isBuy ? '已买 · 记一笔' : '去调仓同步',
              type: 'open_fund',
              fundCode: h.code,
            }
          : null,
      });
    }

    // 基金级独立止盈 / 止跌线触发（优先单基独立配置与独立开关，未配置时沿用全局默认）
    if (qList.length === 0) {
      const th = resolveFundThreshold(h.code, settings);
      if (th.enabled) {
        const hitTP = th.takeProfit > 0 && h.holdingRate >= th.takeProfit;
        const hitSL = th.stopLoss < 0 && h.holdingRate <= th.stopLoss;
        if (hitTP || hitSL) {
          const typeTag = hitTP ? 'tp' : 'sl';
          const key = `threshold:${h.code}:${typeTag}:${clock.dateStr}`;
          if (!isSuppressed(key, 'quant_signal')) {
            const under7 = h.avgDays < 7;
            const roleTag = h.accountRole === 'real' ? '实盘 · ' : '';
            const scopeTag = th.isCustom ? '独立' : '';
            insights.push({
              key,
              category: 'quant_signal',
              priority: under7 ? 94 : h.accountRole === 'real' ? 98 : 95,
              tone: under7 ? 'warn' : hitTP ? 'rise' : 'fall',
              eyebrow: under7
                ? `${roleTag}7天费率刹车`
                : `${roleTag}${hitTP ? `触及${scopeTag}止盈线 +${th.takeProfit}%` : `触及${scopeTag}止跌线 ${th.stopLoss}%`}`,
              title: `${h.name} 当前收益 ${h.holdingRate >= 0 ? '+' : ''}${h.holdingRate.toFixed(2)}%`,
              summary: under7
                ? `已达阈值，但当前仅持有 ${h.avgDays} 天（未满 7 天赎回将扣 1.5% 惩罚费），建议今天先按兵不动`
                : `${hitTP ? '已达设定止盈纪律，可考虑分批落袋 30%~40%' : '已触及风控止跌线，建议检查基本面或分批控风险'}（${cutoffHint}）`,
              fundCode: h.code,
              fundName: h.name,
              accountId: h.accountId,
              notifiable: !under7,
              primaryAction: {
                label: under7 ? '查费率方案' : '让芝麻出方案',
                type: 'ask_advisor',
                prompt: `我的持仓「${h.name}（${h.code}）」目前收益率 ${h.holdingRate.toFixed(2)}%（已触及我的${hitTP ? `${scopeTag}止盈线 +${th.takeProfit}%` : `${scopeTag}止跌线 ${th.stopLoss}%`}），当前持有 ${h.avgDays} 天，仓位占比 ${h.weightPct.toFixed(1)}%。请给出具体、克制的分批操作或按兵不动建议。`,
              },
              secondaryAction: {
                label: '看详情',
                type: 'open_fund',
                fundCode: h.code,
              },
            });
          }
        }
      }
    }
  }

  // ===== 触发器 2：刚满 7 天免 1.5% 惩罚费窗口（情绪刹车解除提醒）=====
  for (const h of candidateHoldings) {
    if (h.avgDays >= 7 && h.avgDays <= 9 && h.holdingRate >= 2) {
      const key = `fee_unlock:${h.code}:${clock.dateStr.slice(0, 7)}`;
      if (!isSuppressed(key, 'fee_window')) {
        insights.push({
          key,
          category: 'fee_window',
          priority: 81,
          tone: 'teal',
          eyebrow: '7天免罚金窗口已解锁',
          title: `${h.name} 已满 ${h.avgDays} 天（+${h.holdingRate.toFixed(2)}%）`,
          summary: `1.5% 短期惩罚性赎回费已解除，如需锁定收益或调仓，现在不再吃高额罚金。`,
          fundCode: h.code,
          fundName: h.name,
          accountId: h.accountId,
          notifiable: false,
          primaryAction: {
            label: '问芝麻是否止盈',
            type: 'ask_advisor',
            prompt: `「${h.name}（${h.code}）」刚刚满 ${h.avgDays} 天（已避开 1.5% 惩罚费），当前收益 +${h.holdingRate.toFixed(2)}%。请结合近期走势和我的仓位，判断是否需要分批止盈还是继续拿住。`,
          },
          secondaryAction: {
            label: '打开详情',
            type: 'open_fund',
            fundCode: h.code,
          },
        });
      }
    }
  }

  // 若是基金详情页作用域，直接返回与该基金相关的洞察
  if (scopeFundCode) {
    return insights.sort((a, b) => b.priority - a.priority);
  }

  // ===== 触发器 3：冷启动引导（空仓时递出最短上手路径）=====
  if (confirmedTxs.length === 0) {
    const key = 'onboarding:empty_portfolio';
    if (!isSuppressed(key, 'onboarding')) {
      insights.push({
        key,
        category: 'onboarding',
        priority: 92,
        tone: 'accent',
        eyebrow: '芝麻上手引导 · 第 1 步',
        title: '10 秒建好持仓账本，解锁量化盯盘',
        summary: '传张持仓截图自动识别建账，芝麻就能帮你算重仓穿透、盯 7 天费率与自定义策略信号提醒。',
        notifiable: false,
        primaryAction: {
          label: '截图导入持仓',
          type: 'open_import_ocr',
        },
        secondaryAction: {
          label: '去和芝麻聊聊',
          type: 'ask_advisor',
          prompt: '我是刚开始使用芝麻养基的新手，请用 3 步帮我快速规划：怎么建账、怎么区分实盘和模拟账户、以及怎么用自定义策略与阈值提醒帮我做好 15:00 前的持仓复盘？',
        },
      });
    }
  }

  // ===== 触发器 4：账户实盘/模拟身份识别（朔南重点需求 a）=====
  const unsetHeldAccounts = accounts.filter(
    (a) => heldAccountIds.has(a.id) && (!a.role || a.role === 'unset')
  );
  if (unsetHeldAccounts.length > 0) {
    const targetAcc = unsetHeldAccounts[0];
    const key = `account_role:${targetAcc.id}`;
    if (!isSuppressed(key, 'account_role')) {
      insights.push({
        key,
        category: 'account_role',
        priority: 86,
        tone: 'indigo',
        eyebrow: '账户身份确认 · 定制规划',
        title: `「${targetAcc.name}」是实盘账户还是模拟练手？`,
        summary:
          '标注后，实盘账户将优先守护回撤与 7 天费率纪律，模拟账户则可放开测试高弹性量化策略。',
        accountId: targetAcc.id,
        accountName: targetAcc.name,
        inlineRolePicker: true,
        notifiable: false,
        primaryAction: {
          label: '让芝麻按实盘/模拟规划',
          type: 'ask_advisor',
          prompt: `请先帮我核对一下我的多账户列表，和我确认哪些是实盘真实资金账户、哪些是模拟练手账户，然后分别给实盘与模拟账户定一套不同的风控和量化策略方案。`,
        },
      });
    }
  }

  // ===== 触发器 5：历史日/月/年收益缺失补全（朔南重点需求 b + c 联动）=====
  if (confirmedTxs.length > 0 && (historicalPnl || []).length === 0) {
    const earliestDate = confirmedTxs
      .map((t) => t.confirmDate || '')
      .filter(Boolean)
      .sort()[0];
    const daysSinceFirst = earliestDate
      ? Math.max(0, Math.floor((nowMs - new Date(`${earliestDate}T00:00:00`).getTime()) / 86400000))
      : 0;
    if (daysSinceFirst <= 21) {
      const key = 'historical_pnl:missing_baseline';
      if (!isSuppressed(key, 'historical_pnl')) {
        insights.push({
          key,
          category: 'historical_pnl',
          priority: 79,
          tone: 'teal',
          eyebrow: '历史收益补全 · 日历更完整',
          title: '要补全导入前的月/年历史收益吗？',
          summary:
            '当前账本仅从导入日起算。你可以直接发张支付宝日/月/年收益截图给芝麻自动识别，或手动填空补录进收益日历。',
          notifiable: false,
          primaryAction: {
            label: '发截图给芝麻补全',
            type: 'ask_advisor_image',
            prompt:
              '我想补全导入之前的历史日/月/年收益数据，我待会发一张支付宝/天天基金的历史收益截图给你，请你识别并列出表格，向我确认后再帮我补录进账本。',
          },
          secondaryAction: {
            label: '填空手动补录',
            type: 'open_historical_pnl',
          },
        });
      }
    }
  }

  // ===== 触发器 6：仓位偏离 / 集中度风险 =====
  if (holdings.length >= 2) {
    const top1 = holdings[0];
    const top3Weight = holdings.slice(0, 3).reduce((s, h) => s + h.weightPct, 0);
    if (top1.weightPct >= 45 || (holdings.length >= 4 && top3Weight >= 85)) {
      const key = `drift:${top1.code}:${clock.dateStr.slice(0, 7)}`;
      if (!isSuppressed(key, 'portfolio_drift')) {
        insights.push({
          key,
          category: 'portfolio_drift',
          priority: 72,
          tone: 'warn',
          eyebrow: '组合偏离预警',
          title: `单只「${top1.name}」占比达 ${top1.weightPct.toFixed(1)}%`,
          summary: `前 3 大持仓合计 ${top3Weight.toFixed(1)}%，单一方向波动会放大整体回撤，建议跑一次重仓穿透排雷。`,
          notifiable: false,
          primaryAction: {
            label: '一键重仓排雷',
            type: 'ask_advisor',
            prompt:
              '请穿透分析我所有持仓基金的前十大重仓股，揪出跨基金重复持仓的股票和单一方向占比过高风险，并给出分批分散思路。',
          },
        });
      }
    }
  }

  // ===== 触发器 7：盘后/周末定期持仓体检 =====
  if (clock.isWeeklyReviewTime && holdings.length > 0) {
    const weekNum = Math.floor(nowMs / (7 * 86400000));
    const key = `weekly_checkup:${weekNum}`;
    if (!isSuppressed(key, 'weekly_checkup')) {
      insights.push({
        key,
        category: 'weekly_checkup',
        priority: 65,
        tone: 'accent',
        eyebrow: '每周持仓体检仪式',
        title: `本周 ${holdings.length} 只持仓复盘已就绪`,
        summary: '休市时段适合安静复盘：检查本周仓位结构、7 天免罚金进度与下周定时加减仓纪律。',
        notifiable: false,
        primaryAction: {
          label: '生成本周体检',
          type: 'ask_advisor',
          prompt:
            '请给我做一次完整的周末持仓体检：汇总各账户（区分实盘与模拟）仓位结构、本周收益贡献、下周可避开 7 天罚金的标的，以及下周需要关注的量化观察位。',
        },
      });
    }
  }

  // ===== 触发器 8：临近 15:00 且有未设置定投/待复核提醒 =====
  const activePendingCount = (pendingOrders || []).filter((o) => o.status === 'pending').length;
  if (clock.isPreCloseWindow && activePendingCount === 0 && (dcaPlans || []).some((p) => p.isActive)) {
    const key = `preclose:dca:${clock.dateStr}`;
    if (!isSuppressed(key, 'quant_signal')) {
      insights.push({
        key,
        category: 'quant_signal',
        priority: 74,
        tone: 'accent',
        eyebrow: `15:00 尾盘决策窗 · 剩 ${clock.minutesToCutoff} 分钟`,
        title: '盘尾量化与定投巡检',
        summary: '距离 15:00 交易截止临近，点击让芝麻按今日最新估算快速核对一遍是否需要加减仓。',
        notifiable: false,
        primaryAction: {
          label: '盘尾快速巡检',
          type: 'ask_advisor',
          prompt:
            '现在临近 15:00 交易截点，请调用工具核对我的持仓今日盘中估算、已启用量化策略信号和 7 天赎回费状态，简明告诉我今天 15:00 前有哪些必须操作的、哪些应该按兵不动。',
        },
      });
    }
  }

  // 忽略未使用的 scopedTxs 静态检查，保留给后续扩展
  void scopedTxs;

  return insights.sort((a, b) => b.priority - a.priority);
}

const CHECKIN_SLOTS = [
  { id: 'morning_open', startMin: 565, endMin: 590, label: '早盘前瞻' }, // 09:25 - 09:50
  { id: 'mid_morning', startMin: 630, endMin: 675, label: '早盘异动快评' }, // 10:30 - 11:15
  { id: 'noon_review', startMin: 695, endMin: 745, label: '午间休盘速报' }, // 11:35 - 12:25
  { id: 'afternoon_open', startMin: 790, endMin: 830, label: '午盘观察' }, // 13:10 - 13:50
  { id: 'decision_window', startMin: 865, endMin: 898, label: '15:00 尾盘决策窗' }, // 14:25 - 14:58
  { id: 'post_close', startMin: 910, endMin: 990, label: '今日收盘复盘' }, // 15:10 - 16:30
  { id: 'evening_recap', startMin: 1200, endMin: 1290, label: '晚间持仓复盘' }, // 20:00 - 21:30
];

/**
 * 5 类账本决策型主动能力评估器（纯函数，直接围绕真实持仓/费率/定投/净值/重仓结构发声）
 * 1) 7 天免 1.5% 惩罚费解锁 & 防冲动刹车
 * 2) 14:35 尾盘唯一一份「行动决策单」（合并止盈/止跌/异动/定投，绝不刷屏）
 * 3) 晚间官方净值落定 · 真实日结复盘（确认今日官方净值已出才触发）
 * 4) 定投 / 定时加减仓前置护航（扣款日结合盘面冷热提示照扣/逢跌/减半）
 * 5) 持仓结构风险低频体检（单基超重、前3集中或跨基金底层重仓股高度重合，7天冷却）
 */
export function evaluateActionablePortfolioAlerts({
  nowMs = Date.now(),
  funds = [],
  estimations = {},
  transactions = [],
  dcaPlans = [],
  accounts = [],
  settings = {},
  holdingsByFund = {},
  sentSlotsToday = [],
  decisionSentDates = {},
  mutedCategories = [],
} = {}) {
  const clock = getChinaClock(nowMs);
  const nowDate = new Date(nowMs);
  const sentSet = new Set(sentSlotsToday || []);
  const mutedSet = new Set(mutedCategories || []);
  const fundMap = new Map((funds || []).map((f) => [f.code, f]));
  const accountMap = new Map((accounts || []).map((a) => [a.id, a]));
  const confirmedTxs = (transactions || []).filter((tx) => tx.status === 'confirmed');
  if (confirmedTxs.length === 0) return [];

  // 按基金汇总持仓（合并多账户，保留实盘标记与逐笔买入批次天数）
  const byFund = new Map();
  for (const tx of confirmedTxs) {
    if (!tx.fundCode) continue;
    if (!byFund.has(tx.fundCode)) byFund.set(tx.fundCode, []);
    byFund.get(tx.fundCode).push(tx);
  }

  const holdings = [];
  let totalAsset = 0;
  let totalTodayProfit = 0;
  let officialUpdatedCount = 0;
  let officialUpdatedValue = 0;
  let officialTodayProfit = 0;
  const msPerDay = 24 * 3600 * 1000;

  const safeFinite = (val, fallback = 0) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  const safeDailyPct = (val) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-95, Math.min(200, n));
  };
  const safeFundLabel = (rawName, fallbackCode = '', maxLen = 24) => {
    const cleaned = String(rawName || fallbackCode || '未命名基金')
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    if (!cleaned) return fallbackCode || '未命名基金';
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
  };
  const parseTxConfirmMs = (tx) => {
    const rawDate = String(tx?.confirmDate || tx?.orderTime || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      const ms = Date.parse(`${rawDate}T00:00:00+08:00`);
      if (Number.isFinite(ms)) return ms;
    }
    const fallbackMs = Date.parse(String(tx?.orderTime || ''));
    return Number.isFinite(fallbackMs) ? fallbackMs : null;
  };

  for (const [code, rawTxs] of byFund.entries()) {
    const f = fundMap.get(code) || {
      code,
      name: rawTxs[0]?.fundName || code,
      nav: rawTxs[0]?.nav || 1,
      dailyChange: 0,
      navDate: '',
      type: '',
    };
    const rawNav = Number(f.nav);
    const nav = Number.isFinite(rawNav) && rawNav > 0 ? rawNav : 1;
    // 过滤非正/非有限脏交易记录，防 Infinity / NaN / 负数污染持仓与成本
    const txs = rawTxs.filter((tx) => {
      if (tx.type !== 'buy' && tx.type !== 'sell') return false;
      const sh = Number(tx.shares);
      const amt = Number(tx.amount);
      const hasValidShares = Number.isFinite(sh) && sh > 0;
      const hasValidAmt = Number.isFinite(amt) && amt > 0;
      return hasValidShares || hasValidAmt;
    });
    if (txs.length === 0) continue;

    const pos = calcPosition(txs, nav);
    if (!Number.isFinite(pos.totalShares) || !(pos.totalShares > 0.01)) continue;

    const est = estimations[code];
    const isOfficialToday = String(f.navDate || '').slice(0, 10) === clock.dateStr;
    const estNavNum = Number(est?.estNav);
    const estChgNum = Number(est?.estChangePercent);
    const hasEst =
      !isOfficialToday &&
      isValidLiveEstimation(est, f.navDate || '', nowDate) &&
      !isLowConfidenceIntradayFund(f) &&
      Number.isFinite(estNavNum) &&
      estNavNum > 0;
    const liveNav = hasEst ? estNavNum : nav;
    const liveChangePct = hasEst && Number.isFinite(estChgNum)
      ? safeDailyPct(estChgNum)
      : safeDailyPct(f.dailyChange);
    const currentValue = safeFinite(pos.totalShares * liveNav, 0);
    const safeInvested = Number.isFinite(pos.totalInvested) && pos.totalInvested > 0 ? pos.totalInvested : 0;
    const holdingProfit = safeFinite(currentValue - safeInvested, 0);
    const holdingRate = safeInvested > 0 ? safeFinite((holdingProfit / safeInvested) * 100, 0) : 0;
    const prevNav =
      liveChangePct > -99 ? liveNav / (1 + liveChangePct / 100) : liveNav;
    const todayProfit = safeFinite(currentValue - pos.totalShares * prevNav, 0);

    const officialNav = nav;
    const officialChangePct = safeDailyPct(f.dailyChange);
    const officialVal = safeFinite(pos.totalShares * officialNav, 0);
    const officialPrevNav =
      officialChangePct > -99 ? officialNav / (1 + officialChangePct / 100) : officialNav;
    const officialProfit = safeFinite(officialVal - pos.totalShares * officialPrevNav, 0);

    const estGapPct =
      isOfficialToday && Number.isFinite(estChgNum)
        ? Number((officialChangePct - safeDailyPct(estChgNum)).toFixed(2))
        : null;

    if (isOfficialToday) {
      officialUpdatedCount++;
      officialUpdatedValue += officialVal;
      officialTodayProfit += officialProfit;
    }

    const buyTxs = txs.filter((t) => t.type === 'buy');
    const hasRealAccount = txs.some((t) => accountMap.get(t.accountId || 'alipay')?.role === 'real');

    // 按时间正序执行 FIFO（先进先出）抵扣已确认卖出份额，只基于当前剩余在手份额 × 当前净值计算未满 7 天/刚满 7 天金额与罚金
    const orderedTxs = txs
      .map((tx, idx) => ({
        tx,
        idx,
        ts: parseTxConfirmMs(tx) ?? idx,
        typeOrder: tx.type === 'buy' ? 0 : 1,
      }))
      .sort((a, b) => a.ts - b.ts || a.typeOrder - b.typeOrder || a.idx - b.idx);

    const fifoLots = [];
    for (const { tx } of orderedTxs) {
      const txNavRaw = Number(tx.nav);
      const txNav = Number.isFinite(txNavRaw) && txNavRaw > 0 ? txNavRaw : liveNav;
      const shRaw = Number(tx.shares);
      const amtRaw = Number(tx.amount ?? tx.netAmount ?? tx.grossAmount);
      const txShares =
        Number.isFinite(shRaw) && shRaw > 0
          ? shRaw
          : Number.isFinite(amtRaw) && amtRaw > 0 && txNav > 0
            ? amtRaw / txNav
            : 0;
      if (!(txShares > 0)) continue;

      if (tx.type === 'buy') {
        fifoLots.push({
          remainingShares: txShares,
          confirmMs: parseTxConfirmMs(tx),
        });
      } else if (tx.type === 'sell') {
        let toDeduct = txShares;
        for (const lot of fifoLots) {
          if (toDeduct <= 1e-9) break;
          if (lot.remainingShares <= 1e-9) continue;
          const used = Math.min(lot.remainingShares, toDeduct);
          lot.remainingShares -= used;
          toDeduct -= used;
        }
      }
    }

    let lockedUnder7Amount = 0;
    let soonestUnlockDaysLeft = 99;
    let soonestUnlockDate = '';
    let freshlyUnlockedAmount = 0;
    let fifoWeightedDaysSum = 0;
    let fifoDatedShares = 0;

    for (const lot of fifoLots) {
      if (!(lot.remainingShares > 0.01) || !Number.isFinite(lot.confirmMs)) continue;
      const days = Math.floor((nowMs - lot.confirmMs) / msPerDay);
      if (days < 0) continue;
      const lotValue = safeFinite(lot.remainingShares * liveNav, 0);
      if (!(lotValue > 0)) continue;
      fifoWeightedDaysSum += days * lot.remainingShares;
      fifoDatedShares += lot.remainingShares;

      if (days < 7) {
        lockedUnder7Amount += lotValue;
        const left = 7 - days;
        if (left < soonestUnlockDaysLeft) {
          soonestUnlockDaysLeft = left;
          const unlockD = new Date(lot.confirmMs + 7 * msPerDay);
          soonestUnlockDate = getChinaClock(unlockD).dateStr;
        }
      } else if (days === 7 || days === 8) {
        freshlyUnlockedAmount += lotValue;
      }
    }

    const avgDays =
      fifoDatedShares > 0
        ? Math.floor(fifoWeightedDaysSum / fifoDatedShares)
        : calcAvgHoldingDays(buyTxs, nowDate);

    totalAsset += currentValue;
    totalTodayProfit += todayProfit;

    holdings.push({
      code,
      name: safeFundLabel(f.name, code),
      fund: f,
      currentValue,
      weightPct: 0,
      holdingProfit,
      holdingRate,
      liveChangePct,
      todayProfit,
      isOfficialToday,
      officialChangePct,
      officialProfit,
      estChangePercent: Number.isFinite(estChgNum) ? safeDailyPct(estChgNum) : null,
      estGapPct,
      avgDays,
      hasRealAccount,
      lockedUnder7Amount,
      soonestUnlockDaysLeft: soonestUnlockDaysLeft < 99 ? soonestUnlockDaysLeft : 0,
      soonestUnlockDate,
      freshlyUnlockedAmount,
      topStocks: Array.isArray(holdingsByFund?.[code]?.items)
        ? holdingsByFund[code].items
        : Array.isArray(holdingsByFund?.[code])
          ? holdingsByFund[code]
          : [],
    });
  }

  if (holdings.length === 0) return [];
  for (const h of holdings) {
    h.weightPct = totalAsset > 0 ? Number(((h.currentValue / totalAsset) * 100).toFixed(1)) : 0;
  }
  holdings.sort((a, b) => b.currentValue - a.currentValue);

  const alerts = [];
  const mins = clock.totalMinutes;
  const duePlansToday = (dcaPlans || []).filter((p) => isPlanScheduledOnDate(p, nowDate));

  // ===== 能力 1：7 天免 1.5% 惩罚费解锁 & 防冲动刹车 =====
  if (!mutedSet.has('fee_window') && clock.isWeekday && mins >= 570 && mins <= 895) {
    for (const h of holdings) {
      const th = resolveFundThreshold(h.code, settings);
      const hitTakeProfit = th.enabled && th.takeProfit > 0 && h.holdingRate >= th.takeProfit;
      const hotGain = h.holdingRate >= 3 && h.liveChangePct >= 1.5;

      // 1A：防冲动刹车（盈利达标或盘中拉高，但存在未满 7 天份额）
      if (h.lockedUnder7Amount > 0 && (hitTakeProfit || hotGain)) {
        const slotKey = `decision:fee_brake:${h.code}:${clock.dateStr}`;
        if (!sentSet.has(slotKey)) {
          const penaltyYuan = Math.max(1, Math.round(h.lockedUnder7Amount * 0.015));
          alerts.push({
            slotKey,
            category: 'fee_window',
            tag: '7天费率刹车',
            title: `管住手！${h.name} 还有 ¥${Math.round(h.lockedUnder7Amount)} 未满 7 天`,
            content: `「${h.name}」当前累计收益 **+${h.holdingRate.toFixed(2)}%**${hitTakeProfit ? `（已触及 +${th.takeProfit}% 止盈线）` : `（今日 +${h.liveChangePct.toFixed(2)}%）`}，但仍有约 **¥${Math.round(h.lockedUnder7Amount)}** 未满 7 天（最快 **${h.soonestUnlockDate}** 解锁，还差 ${h.soonestUnlockDaysLeft} 天）。今天赎回这部分会白交约 **¥${penaltyYuan}** 的 1.5% 惩罚费，建议先按兵不动或只动已满 7 天的老份额。`,
            fundCode: h.code,
            priority: 96,
            allowOffHours: false,
          });
          break;
        }
      }

      // 1B：刚满 7 天免罚金解锁提醒（7 天冷却防连报两日）
      if (h.freshlyUnlockedAmount > 0 && h.holdingRate >= 1.5) {
        const cooldownKey = `fee_unlock:${h.code}`;
        const lastSent = Number(decisionSentDates?.[cooldownKey]) || 0;
        const slotKey = `decision:fee_unlock:${h.code}:${clock.dateStr}`;
        if (!sentSet.has(slotKey) && nowMs - lastSent >= 7 * msPerDay) {
          const savedYuan = Math.max(1, Math.round(h.freshlyUnlockedAmount * 0.015));
          alerts.push({
            slotKey,
            decisionCooldownKey: cooldownKey,
            category: 'fee_window',
            tag: '7天免罚金解锁',
            title: `${h.name} 今日满 7 天，省下约 ¥${savedYuan} 罚金`,
            content: `「${h.name}」有 **¥${Math.round(h.freshlyUnlockedAmount)}** 今日刚满 7 天（当前收益 **+${h.holdingRate.toFixed(2)}%**），1.5% 短期惩罚费已正式解除，可省下约 **¥${savedYuan}**。如果你打算落袋止盈或换仓，今天 15:00 前可以放心操作了。`,
            fundCode: h.code,
            priority: 88,
            allowOffHours: false,
          });
          break;
        }
      }
    }
  }

  // ===== 能力 2：14:35 尾盘唯一一份「行动决策单」（工作日 14:25-14:55，每日严格 1 条）=====
  if (!mutedSet.has('quant_signal') && clock.isWeekday && mins >= 865 && mins <= 895) {
    const slotKey = `decision:preclose_brief:${clock.dateStr}`;
    if (!sentSet.has(slotKey)) {
      const actionLines = [];

      for (const h of holdings) {
        const th = resolveFundThreshold(h.code, settings);
        if (th.enabled && th.takeProfit > 0 && h.holdingRate >= th.takeProfit) {
          actionLines.push(
            h.avgDays < 7
              ? `• 刹车「${h.name}」：收益 +${h.holdingRate.toFixed(2)}% 已到止盈线，但仅持 ${h.avgDays} 天（未满7天扣1.5%），今日禁赎`
              : `• 止盈「${h.name}」：收益 +${h.holdingRate.toFixed(2)}%（已达 +${th.takeProfit}% 线且满 ${h.avgDays} 天），可考虑分批落袋 30%`
          );
        } else if (th.enabled && th.stopLoss < 0 && h.holdingRate <= th.stopLoss) {
          actionLines.push(
            `• 风控「${h.name}」：浮亏 ${h.holdingRate.toFixed(2)}% 触及 ${th.stopLoss}% 警戒线，核查逻辑再决定减仓或停扣`
          );
        } else if (h.liveChangePct >= 2.2) {
          actionLines.push(
            `• 防追高「${h.name}」：盘中冲高 +${h.liveChangePct.toFixed(2)}%（仓位 ${h.weightPct}%），别情绪加仓`
          );
        } else if (h.liveChangePct <= -2.2) {
          actionLines.push(
            `• 观察「${h.name}」：盘中回撤 ${h.liveChangePct.toFixed(2)}%（仓位 ${h.weightPct}%），若符合分批低吸纪律再小额出手`
          );
        }
      }

      for (const p of duePlansToday.slice(0, 2)) {
        const h = holdings.find((x) => x.code === p.fundCode);
        const f = fundMap.get(p.fundCode);
        const chg = h ? h.liveChangePct : safeDailyPct(f?.dailyChange);
        const name = safeFundLabel(h?.name || f?.name || p.fundName, p.fundCode);
        const isSell = p.direction === 'sell';
        const planVerb = isSell ? '定时减仓' : '定投';
        const advice = isSell
          ? chg >= 2.0
            ? '盘中冲高正好按计划分批落袋'
            : chg <= -1.5
              ? '盘中回撤建议减半或顺延，避免低位割肉'
              : '平稳按原计划执行'
          : chg <= -1.5
            ? '逢跌正好照常执行'
            : chg >= 2.0
              ? '今日偏热建议减半或顺延'
              : '平稳按原计划执行';
        actionLines.push(
          `• ${planVerb}「${name}」¥${Math.round(Math.max(0, safeFinite(p.amount, 0)))}（今日 ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%）：${advice}`
        );
      }

      const pnlSign = totalTodayProfit >= 0 ? '+' : '-';
      const pnlText = `${pnlSign}¥${Math.abs(totalTodayProfit).toFixed(0)}`;
      const body =
        actionLines.length > 0
          ? `距离 **15:00 交易截止**剩 ${Math.max(1, clock.minutesToCutoff)} 分钟，今日组合盘中预估 **${pnlText}**。尾盘行动清单：\n${actionLines.slice(0, 4).join('\n')}`
          : `距离 **15:00 交易截止**剩 ${Math.max(1, clock.minutesToCutoff)} 分钟，组合预估 **${pnlText}**。全部 ${holdings.length} 只持仓均未触及止盈/止跌线、无大幅异动，今天安心按兵不动。`;

      alerts.push({
        slotKey,
        category: 'quant_signal',
        tag: '尾盘行动决策单',
        title:
          actionLines.length > 0
            ? `15:00 前有 ${actionLines.length} 项待拍板动作`
            : `15:00 尾盘确认：全仓平稳按兵不动`,
        content: body,
        priority: 98,
        allowOffHours: false,
      });
    }
  }

  // ===== 能力 3：晚间官方净值落定 · 真实日结复盘（工作日 19:30-22:00；21:00 前须全部更新或市值覆盖率 ≥ 80%，21:00 后允许部分覆盖兜底）=====
  const officialValueCoverage = totalAsset > 0 ? officialUpdatedValue / totalAsset : 0;
  const isOfficialRecapReady =
    officialUpdatedCount > 0 &&
    (officialUpdatedCount === holdings.length ||
      officialValueCoverage >= 0.8 ||
      mins >= 1260);
  if (clock.isWeekday && mins >= 1170 && mins <= 1320 && isOfficialRecapReady) {
    const slotKey = `decision:eod_recap:${clock.dateStr}`;
    if (!sentSet.has(slotKey)) {
      const updatedHoldings = holdings.filter((h) => h.isOfficialToday);
      const byProfitDesc = [...updatedHoldings].sort((a, b) => b.officialProfit - a.officialProfit);
      const best = byProfitDesc[0];
      const worst = byProfitDesc[byProfitDesc.length - 1];
      const maxGap = [...updatedHoldings]
        .filter((h) => typeof h.estGapPct === 'number' && Math.abs(h.estGapPct) >= 0.4)
        .sort((a, b) => Math.abs(b.estGapPct) - Math.abs(a.estGapPct))[0];

      const sign = officialTodayProfit >= 0 ? '+' : '-';
      const headerPart =
        officialUpdatedCount === holdings.length
          ? `今日官方净值已落定（${officialUpdatedCount}/${holdings.length} 只更新），真实日盈亏 **${sign}¥${Math.abs(officialTodayProfit).toFixed(2)}**`
          : `今日官方净值已更新 ${officialUpdatedCount}/${holdings.length} 只（覆盖约 ${Math.round(officialValueCoverage * 100)}% 市值），已落定部分真实日盈亏 **${sign}¥${Math.abs(officialTodayProfit).toFixed(2)}**`;
      const parts = [headerPart];
      if (best && best.officialProfit > 0) {
        parts.push(
          `贡献最大：「${best.name}」（${best.officialChangePct >= 0 ? '+' : ''}${best.officialChangePct.toFixed(2)}%，+¥${best.officialProfit.toFixed(0)}）`
        );
      }
      if (worst && worst.officialProfit < 0 && worst.code !== best?.code) {
        parts.push(
          `主要拖累：「${worst.name}」（${worst.officialChangePct.toFixed(2)}%，-¥${Math.abs(worst.officialProfit).toFixed(0)}）`
        );
      }
      if (maxGap) {
        parts.push(
          `估值偏差提示：「${maxGap.name}」盘中估 ${maxGap.estChangePercent >= 0 ? '+' : ''}${maxGap.estChangePercent.toFixed(2)}%，实际收 ${maxGap.officialChangePct >= 0 ? '+' : ''}${maxGap.officialChangePct.toFixed(2)}%`
        );
      }

      alerts.push({
        slotKey,
        category: 'weekly_checkup',
        tag: '晚间净值日结',
        title: `今日真实日结 ${sign}¥${Math.abs(officialTodayProfit).toFixed(0)}`,
        content: parts.join('；') + '。',
        priority: 92,
        allowOffHours: true, // 19:30-22:00 属于收盘后但未到 22:30 夜间免打扰
      });
    }
  }

  // ===== 能力 4：定投 / 定时加减仓前置护航（工作日 10:00-14:24，避开与 14:35 尾盘单重叠）=====
  if (clock.isWeekday && mins >= 600 && mins < 865 && duePlansToday.length > 0) {
    for (const plan of duePlansToday) {
      const planKey = plan.id || plan.fundCode;
      const slotKey = `decision:dca:${planKey}:${clock.dateStr}`;
      if (sentSet.has(slotKey)) continue;
      const h = holdings.find((x) => x.code === plan.fundCode);
      const f = fundMap.get(plan.fundCode);
      const name = safeFundLabel(h?.name || f?.name || plan.fundName, plan.fundCode);
      const chg = h ? h.liveChangePct : safeDailyPct(f?.dailyChange);
      const amt = Math.round(Math.max(0, safeFinite(plan.amount, 0)));
      const isSell = plan.direction === 'sell';
      const dirLabel = isSell ? '定时减仓' : '定投扣款';

      let actionText = `今日盘面平稳（${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%），15:00 前按原计划执行 ¥${amt} 即可。`;
      if (isSell) {
        if (chg >= 2.0) {
          actionText = `今天盘中走强 **+${chg.toFixed(2)}%**，正好借冲高分批落袋，建议 15:00 前按原计划执行定时减仓 ¥${amt}（留意是否已满 7 天免罚金）。`;
        } else if (chg <= -1.5) {
          actionText = `今天盘中回撤 **${chg.toFixed(2)}%**，低位机械减仓容易卖在地板，原计划 ¥${amt} 建议今日减半或顺延一交易日，非急用钱不必割肉。`;
        }
      } else if (chg <= -1.5) {
        actionText = `今天盘中回撤 **${chg.toFixed(2)}%**，正是逢跌捡便宜筹码的窗口，按原计划 ¥${amt} 照常执行，纪律允许可小幅加档。`;
      } else if (chg >= 2.0) {
        actionText = `今天盘中已冲高 **+${chg.toFixed(2)}%**，情绪偏热，原计划 ¥${amt} 建议今日减半或顺延一交易日，别机械追高。`;
      }

      alerts.push({
        slotKey,
        category: 'quant_signal',
        tag: '定投前置护航',
        title: `今日「${name}」${dirLabel} ¥${amt} 护航建议`,
        content: `提醒：今天是「${name}」的${dirLabel}日（计划 ¥${amt}）。${actionText}`,
        fundCode: plan.fundCode,
        priority: 90,
        allowOffHours: false,
      });
      break;
    }
  }

  // ===== 能力 5：持仓结构风险低频体检（7 天冷却，绝不天天轰炸）=====
  if (!mutedSet.has('portfolio_drift') && holdings.length >= 2) {
    const cooldownKey = 'portfolio_risk_checkup';
    const lastSent = Number(decisionSentDates?.[cooldownKey]) || 0;
    const slotKey = `decision:risk_checkup:${clock.dateStr}`;
    if (!sentSet.has(slotKey) && nowMs - lastSent >= 7 * msPerDay) {
      const riskIssues = [];
      const top1 = holdings[0];
      const top3Weight = Number(
        holdings.slice(0, 3).reduce((s, x) => s + x.weightPct, 0).toFixed(1)
      );

      if (top1.weightPct >= 40) {
        riskIssues.push(`单只「${top1.name}」占比达 **${top1.weightPct}%**（单基超重，波动会放大整仓回撤）`);
      }
      if (holdings.length >= 4 && top3Weight >= 80) {
        riskIssues.push(`前 3 大持仓合计占 **${top3Weight}%**，其余基金几乎起不到分散作用`);
      }

      // 跨基金底层前十大重仓股隐含重合穿透
      const stockAgg = new Map();
      for (const h of holdings) {
        for (const st of h.topStocks || []) {
          const sKey = String(st?.code || st?.name || '').trim();
          const sName = safeFundLabel(st?.name || sKey, sKey, 20);
          const ratio = Number(st?.ratio);
          if (!sKey || !Number.isFinite(ratio) || ratio <= 0 || ratio > 100) continue;
          const prev = stockAgg.get(sKey) || { name: sName, effPct: 0, fundCount: 0 };
          prev.effPct += (h.weightPct * ratio) / 100;
          prev.fundCount += 1;
          stockAgg.set(sKey, prev);
        }
      }
      const heavyOverlap = Array.from(stockAgg.values())
        .filter((x) => x.fundCount >= 2 && x.effPct >= 6)
        .sort((a, b) => b.effPct - a.effPct)[0];
      if (heavyOverlap) {
        riskIssues.push(
          `穿透发现 **${heavyOverlap.fundCount} 只基金**同时重仓「${heavyOverlap.name}」（隐含总仓位 **${heavyOverlap.effPct.toFixed(1)}%**），存在隐蔽同涨同跌风险`
        );
      }

      if (riskIssues.length > 0) {
        alerts.push({
          slotKey,
          decisionCooldownKey: cooldownKey,
          category: 'portfolio_drift',
          tag: '结构排雷体检',
          title: `持仓集中度风险预警（${riskIssues.length} 项）`,
          content: `例行持仓结构体检发现风险点：\n${riskIssues.map((x) => `• ${x}`).join('\n')}\n建议后续定投或止盈调仓时，逐步把新增资金往低相关方向分散。`,
          priority: 82,
          allowOffHours: false,
        });
      }
    }
  }

  return alerts.sort((a, b) => b.priority - a.priority);
}

/**
 * 分档主动陪伴消息评估器（纯函数，支持 24 小时模拟时钟回放测试）
 * 结合用户所选档位（silent=0 / minimal=3 / balanced=6 / companion=15）、交易时段与实时持仓波动生成高信噪比主动消息
 */
export function evaluateScheduledCheckIns({
  nowMs = Date.now(),
  tier = null,
  holdings = [],
  sentSlotsToday = [],
  deliveredTodayCount = 0,
  lastDeliveredTs = 0,
  consecutiveDismisses = 0,
} = {}) {
  const safeTier = tier || {
    id: 'balanced',
    maxDailyChatMessages: 6,
    minIntervalMinutes: 45,
    allowedSlots: ['morning_open', 'noon_review', 'decision_window', 'post_close'],
  };
  if (safeTier.maxDailyChatMessages <= 0) return null;
  if (deliveredTodayCount >= safeTier.maxDailyChatMessages) return null;

  const backoffFactor = consecutiveDismisses >= 3 ? 2 : 1;
  const minGapMs = (safeTier.minIntervalMinutes || 45) * 60 * 1000 * backoffFactor;
  if (lastDeliveredTs && nowMs - lastDeliveredTs < minGapMs) return null;

  const clock = getChinaClock(nowMs);
  if (!clock.isWeekday) return null;
  // 夜间/凌晨兜底铁闸（22:30 - 08:00 绝不产出任何主动陪伴打卡）
  if (clock.totalMinutes >= 22 * 60 + 30 || clock.totalMinutes < 8 * 60) return null;

  const safePct = (val) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(-95, Math.min(200, n)) : 0;
  };
  const safeMoney = (val) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  };
  const safeName = (raw, fallback = '') => {
    const s = String(raw || fallback || '未命名基金').replace(/[\r\n\t]+/g, ' ').trim();
    return s.length > 24 ? `${s.slice(0, 23)}…` : s;
  };
  const mins = clock.hour * 60 + clock.minute;
  const sentSet = new Set(sentSlotsToday || []);
  const sortedHoldings = [...(holdings || [])].sort(
    (a, b) => Math.abs(safePct(b.todayChangePct)) - Math.abs(safePct(a.todayChangePct))
  );
  const topMover = sortedHoldings[0] || null;
  const topMoverPct = topMover ? safePct(topMover.todayChangePct) : 0;
  const topMoverName = topMover ? safeName(topMover.name, topMover.code) : '';
  const totalTodayProfit = (holdings || []).reduce((s, h) => s + safeMoney(h.todayProfit), 0);
  const holdingCount = (holdings || []).length;

  // 1) 盘中大幅异动优先触发（仅均衡/高频档，|涨跌| >= 2.0%，每只基金当天限报 1 次）
  if (
    (safeTier.id === 'companion' || safeTier.id === 'balanced') &&
    mins >= 575 &&
    mins <= 895 &&
    topMover &&
    Math.abs(topMoverPct) >= 2.0
  ) {
    const movePct = topMoverPct;
    const moveKey = `move:${topMover.code}:${movePct >= 0 ? 'up' : 'down'}:${clock.dateStr}`;
    if (!sentSet.has(moveKey)) {
      const isUp = movePct >= 0;
      return {
        slotKey: moveKey,
        title: `${topMoverName} 盘中${isUp ? '冲高' : '急跌'} ${isUp ? '+' : ''}${movePct.toFixed(2)}%`,
        tag: '盘中异动',
        content: isUp
          ? `盯到「${topMoverName}」盘中拉升 **+${movePct.toFixed(2)}%**（当前仓位约 ${safeMoney(topMover.weightPct)}%）。如果已满 7 天且接近你的止盈线，14:40 前可看一眼是否分批落袋，别追高加仓。`
          : `盯到「${topMoverName}」盘中回撤 **${movePct.toFixed(2)}%**（当前仓位约 ${safeMoney(topMover.weightPct)}%）。先别情绪化补仓，等 14:30 后看尾盘是否企稳再按分批纪律定。`,
      };
    }
  }

  // 2) 命中当前档位允许的定时打卡时段（每时段每天严格只发 1 次）
  for (const slot of CHECKIN_SLOTS) {
    if (!safeTier.allowedSlots.includes(slot.id)) continue;
    if (mins < slot.startMin || mins > slot.endMin) continue;
    const slotKey = `slot:${slot.id}:${clock.dateStr}`;
    if (sentSet.has(slotKey)) continue;

    const pnlSign = totalTodayProfit >= 0 ? '+' : '-';
    const pnlText = `${pnlSign}¥${Math.abs(totalTodayProfit).toFixed(0)}`;
    const moverText = topMover
      ? `波动最明显的是「${topMoverName}」（${topMoverPct >= 0 ? '+' : ''}${topMoverPct.toFixed(2)}%）`
      : '当前尚未录入持仓，可发张持仓截图建账';

    let content = '';
    if (slot.id === 'morning_open') {
      const openPhrase = mins < 9 * 60 + 30 ? '即将开盘（09:30）' : '新交易日已开盘';
      content = `早安！${openPhrase}，当前跟踪 ${holdingCount} 只持仓。今天重点盯紧 15:00 前的节奏，有大波动我会第一时间叫你。`;
    } else if (slot.id === 'mid_morning') {
      content = `早盘过半，组合盘中预估 ${pnlText}，${moverText}。上午波动往往情绪偏重，先看戏不急着下手。`;
    } else if (slot.id === 'noon_review') {
      content = `午间休盘速报：半日预估盈亏 **${pnlText}**，${moverText}。吃午饭休息下，14:30 我再帮你盯尾盘。`;
    } else if (slot.id === 'afternoon_open') {
      content = `下午开盘了，目前预估 **${pnlText}**，${moverText}。若想调仓可以提前想好金额，留到 14:35 决策窗定案。`;
    } else if (slot.id === 'decision_window') {
      content = `距离 **15:00 交易截止**还有约 ${Math.max(1, clock.minutesToCutoff)} 分钟！当前预估 **${pnlText}**，${moverText}。需要我快速过一遍今天动不动手吗？`;
    } else if (slot.id === 'post_close') {
      content = `今日收盘啦，全天盘中预估 **${pnlText}**（待晚间官方净值确认），${moverText}。点我随时可以做今天的持仓复盘。`;
    } else {
      content = `晚间净值陆续出炉中，今天一共跟踪 ${holdingCount} 只持仓。要不要顺手记下今天的复盘心得，或者给明天定一条观察纪律？`;
    }

    return {
      slotKey,
      title: slot.label,
      tag: slot.label,
      content,
    };
  }

  return null;
}
