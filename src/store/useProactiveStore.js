/**
 * useProactiveStore — 主动式 Personal Fund Agent 偏好、人设、打扰预算与未读光晕状态管理
 * - 1A：底栏「智囊」呼吸光晕由 unreadProactiveIds 驱动（零红点、零数字角标）
 * - 2B：每日 AI 主动简报 Token 预算（默认 2 次/天，可设 0~3 次，超额自动降级 0-Token 确定性简报）
 * - 3B：非交易时段/周末默认静默，但重磅法定公告（基金经理变更/限购/分红/业绩大变脸）可推送系统通知
 * - 4：支持 4 套智囊人设自由切换（买方研究员 / 熟人养基搭子 / 毒舌风控官 / 极简量化机）
 */

import { create } from 'zustand';
import { DEFAULT_PERSONA_ID } from '../config/advisorPersonas.js';
import { DEFAULT_ENABLED_TECH_SIGNALS } from '../services/intradayWatchEngine.js';

import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
const STORAGE_KEY = 'yangji-proactive-v1';
export const MAX_DAILY_CHAT_LIMIT = 100;

let patrolLockInFlight = null;

/**
 * 全局串行巡检锁：确保同一时刻全应用仅执行一条主动巡检链路，
 * 防止 60s 定时器、回前台唤醒与手动刷新并发击穿每日上限。
 */
export async function withProactivePatrolLock(fn) {
  if (typeof fn !== 'function') return null;
  if (patrolLockInFlight) return patrolLockInFlight;
  patrolLockInFlight = (async () => {
    try {
      return await fn();
    } finally {
      patrolLockInFlight = null;
    }
  })();
  return patrolLockInFlight;
}

/**
 * 计算单日一手新闻/快讯的子配额上限（防新闻霸屏，保证至少 75%+ 额度留给账本决策与看盘）
 * - 0 条 → 0；1~3 条 → 1；4~100 条 → floor(limit * 25%)（至少 1 条且严格小于总上限）
 */
export function deriveIntelSubQuota(limitInput = 6) {
  const limit = Math.min(MAX_DAILY_CHAT_LIMIT, Math.max(0, Math.round(Number(limitInput) || 0)));
  if (limit <= 0) return 0;
  if (limit <= 3) return 1;
  return Math.max(1, Math.min(Math.floor(limit * 0.25), limit - 1));
}

/**
 * 判断给定时间（中国时间 UTC+8）是否处于用户自定义夜间免打扰时段（支持跨午夜，如 22:30 ~ 08:00）
 */
export function isWithinQuietHours({
  nowMs = Date.now(),
  enabled = true,
  start = '22:30',
  end = '08:00',
} = {}) {
  if (!enabled) return false;
  const parseHHMM = (str, fallback) => {
    const m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return fallback;
    const hh = Math.min(23, Math.max(0, Number(m[1])));
    const mm = Math.min(59, Math.max(0, Number(m[2])));
    return hh * 60 + mm;
  };
  const startMin = parseHHMM(start, 22 * 60 + 30);
  const endMin = parseHHMM(end, 8 * 60);
  if (startMin === endMin) return false;

  const rawMs = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  const safeMs = Number.isFinite(rawMs) ? rawMs : Date.now();
  const cn = new Date(safeMs + 8 * 3600000);
  const curMin = cn.getUTCHours() * 60 + cn.getUTCMinutes();

  if (startMin > endMin) {
    // 跨午夜：例如 22:30 -> 08:00
    return curMin >= startMin || curMin < endMin;
  }
  return curMin >= startMin && curMin < endMin;
}

/**
 * 根据自定义每日上限（0..100）派生等效档位策略（向后兼容 4 档逻辑并支持最高 100 条/天连续调节）
 */
export function deriveProactivityPolicyFromLimit(limitInput = 6) {
  const limit = Math.min(MAX_DAILY_CHAT_LIMIT, Math.max(0, Math.round(Number(limitInput) || 0)));
  if (limit <= 0) {
    return {
      ...PROACTIVITY_TIERS[0],
      maxDailyChatMessages: 0,
      maxDailyNotifications: 0,
      minIntervalMinutes: 999,
      allowedSlots: [],
    };
  }
  if (limit <= 3) {
    return {
      ...PROACTIVITY_TIERS[1],
      maxDailyChatMessages: limit,
      maxDailyNotifications: Math.min(limit, 3),
      minIntervalMinutes: 90,
    };
  }
  if (limit <= 8) {
    return {
      ...PROACTIVITY_TIERS[2],
      maxDailyChatMessages: limit,
      maxDailyNotifications: Math.min(limit, 6),
      minIntervalMinutes: 35,
    };
  }
  // 9..100 条/天：随配额线性缩短最小冷却间隔（最低 3 分钟），释放实时主动看盘潜力
  const minInterval = Math.max(3, Math.round(320 / limit));
  return {
    ...PROACTIVITY_TIERS[3],
    id: limit > 15 ? 'custom' : 'companion',
    label: limit > 15 ? `自定义高频 (${limit}条/天)` : PROACTIVITY_TIERS[3].label,
    shortLabel: `${limit}条/天`,
    maxDailyChatMessages: limit,
    maxDailyNotifications: Math.min(limit, Math.max(10, Math.round(limit * 0.75))),
    minIntervalMinutes: minInterval,
    allowedSlots: PROACTIVITY_TIERS[3].allowedSlots,
  };
}

export const PROACTIVE_CATEGORY_LABELS = {
  quant_signal: '量化买卖信号与止盈止损',
  account_role: '账户实盘/模拟身份确认',
  historical_pnl: '历史日/月/年收益补全',
  fee_window: '7天赎回费窗口提醒',
  portfolio_drift: '仓位偏离与重仓集中预警',
  weekly_checkup: '周末与盘后持仓体检',
  onboarding: '新手指引与建账提示',
  primary_intel: '一手金融公告与持仓快讯',
};

export const PROACTIVITY_TIERS = [
  {
    id: 'silent',
    label: '静默免打扰',
    shortLabel: '静默',
    maxDailyChatMessages: 0,
    maxDailyNotifications: 0,
    aiBriefDailyBudget: 0,
    minIntervalMinutes: 999,
    allowedSlots: [],
    desc: '只在你主动提问时回复，不主动发言、不推系统通知',
  },
  {
    id: 'minimal',
    label: '克制精选',
    shortLabel: '少量 · 3句/天',
    maxDailyChatMessages: 3,
    maxDailyNotifications: 2,
    aiBriefDailyBudget: 2,
    minIntervalMinutes: 120,
    allowedSlots: ['decision_window', 'post_close'],
    desc: '每天最多 3 句，只报重磅法定公告、量化信号与 14:35 尾盘决策',
  },
  {
    id: 'balanced',
    label: '均衡陪伴',
    shortLabel: '适中 · 6句/天',
    maxDailyChatMessages: 6,
    maxDailyNotifications: 4,
    aiBriefDailyBudget: 5,
    minIntervalMinutes: 45,
    allowedSlots: ['morning_open', 'noon_review', 'decision_window', 'post_close'],
    desc: '每天最多 6 句，覆盖早盘前瞻、午间核对、尾盘决策与收盘复盘',
  },
  {
    id: 'companion',
    label: '高频盯盘',
    shortLabel: '高频 · 15句/天',
    maxDailyChatMessages: 15,
    maxDailyNotifications: 10,
    aiBriefDailyBudget: 12,
    minIntervalMinutes: 18,
    allowedSlots: [
      'morning_open',
      'mid_morning',
      'noon_review',
      'afternoon_open',
      'decision_window',
      'post_close',
      'evening_recap',
    ],
    desc: '每天最多 15 句，全天候陪盘搭子：早中尾收盘 + 盘中异动 + 持仓快讯 + 情绪安抚',
  },
];

export function getProactivityTierById(tierId) {
  return PROACTIVITY_TIERS.find((t) => t.id === tierId) || PROACTIVITY_TIERS[2];
}

const DEFAULT_PREFS = {
  enabled: true,
  personaId: DEFAULT_PERSONA_ID,
  proactivityTier: 'balanced', // silent | minimal(3) | balanced(6) | companion(15) | custom(0..100)
  dailyChatLimit: 6, // 0..100 自定义滑块上限（默认 6 条/天，最高 100 条/天）
  quietHoursEnabled: true, // 夜间免打扰默认开启
  quietHoursStart: '22:30',
  quietHoursEnd: '08:00',
  p0MacroBypassQuietHours: false, // 硬底线：严守日上限与夜间免打扰，P0 仅用于高优排序
  techWatchEnabled: true, // 主动看盘技术面引擎总开关
  enabledTechSignals: [...DEFAULT_ENABLED_TECH_SIGNALS], // 60天回放优选默认组合（全部5信号可勾选）
  techWatchStates: {}, // 边沿触发状态机持久化 { [fundCode:signalId]: { lastState, lastTriggeredTs, lastNav, updatedAt } }
  backgroundWatchEnabled: false, // Android 盘中常驻前台保活与流体云盯盘胶囊
  intelEnabled: true,
  aiBriefDailyBudget: 5,
  aiBriefDate: '',
  aiBriefUsedToday: 0,
  proactiveChatDate: '',
  proactiveChatCountToday: 0,
  intelChatDate: '',
  intelChatCountToday: 0,
  decisionSentDates: {}, // 低频账本决策（如结构排雷体检）冷却记录 { [key]: timestampMs }
  lastProactiveChatTs: 0,
  sentSlotsDate: '',
  sentSlotsToday: [],
  consecutiveDismisses: 0, // 连续忽略退避保护（>=3 自动翻倍冷却间隔，防打扰）
  weekendStatutoryNotify: true, // 3B：周末/盘后放行重磅法定公告与 P0 宏观事件系统通知
  quantWindowEnabled: true,
  quantWindowTime: '14:35',
  instantNotifyEnabled: true,
  maxDailyNotifications: 4,
  notifiedDate: '',
  notifiedTodayCount: 0,
  notifiedKeysToday: [],
  dismissedUntil: {},
  mutedCategories: [],
  seenIntelIds: [],
  unreadProactiveIds: [],
  acceptedCount: 0,
  dismissedCount: 0,
};

export function todayKeyFromMs(nowMs = Date.now()) {
  const rawMs = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
  const safeMs = Number.isFinite(rawMs) ? rawMs : Date.now();
  const cn = new Date(safeMs + 8 * 3600000);
  return `${cn.getUTCFullYear()}-${String(cn.getUTCMonth() + 1).padStart(2, '0')}-${String(cn.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 按中国时间（UTC+8）今日日期校准主动统计与槽位，防止 App 跨午夜常驻不重启时沿用昨日计数或槽位
 */
export function getTodayProactiveStats(state, nowMs = Date.now()) {
  const s = state || {};
  const today = todayKeyFromMs(nowMs);
  return {
    today,
    proactiveChatCountToday:
      s.proactiveChatDate === today ? Number(s.proactiveChatCountToday) || 0 : 0,
    intelChatCountToday:
      s.intelChatDate === today ? Number(s.intelChatCountToday) || 0 : 0,
    aiBriefUsedToday:
      s.aiBriefDate === today ? Number(s.aiBriefUsedToday) || 0 : 0,
    sentSlotsToday:
      s.sentSlotsDate === today && Array.isArray(s.sentSlotsToday) ? s.sentSlotsToday : [],
    notifiedTodayCount:
      s.notifiedDate === today ? Number(s.notifiedTodayCount) || 0 : 0,
    notifiedKeysToday:
      s.notifiedDate === today && Array.isArray(s.notifiedKeysToday) ? s.notifiedKeysToday : [],
  };
}

/**
 * 生成同步给 Android 原生 SesameWatchdogWorker 的策略与当日配额镜像，
 * 确保后台原生轮询与 JS 侧共享同一把硬上限锁、新闻子配额、冷却间隔与夜间免打扰。
 */
export function buildNativeWatchdogPolicySnapshot(state, nowMs = Date.now()) {
  const s = state || {};
  const limit =
    typeof s.dailyChatLimit === 'number' && Number.isFinite(s.dailyChatLimit)
      ? Math.min(MAX_DAILY_CHAT_LIMIT, Math.max(0, Math.round(s.dailyChatLimit)))
      : getProactivityTierById(s.proactivityTier).maxDailyChatMessages;
  const policy = deriveProactivityPolicyFromLimit(limit);
  const intelSubQuota = deriveIntelSubQuota(policy.maxDailyChatMessages);
  const todayStats = getTodayProactiveStats(s, nowMs);
  const backoffFactor = (Number(s.consecutiveDismisses) || 0) >= 3 ? 2 : 1;
  const minIntervalMinutes = policy.minIntervalMinutes * backoffFactor;
  const intelEnabled = Boolean(
    s.enabled && s.intelEnabled && policy.maxDailyChatMessages > 0 && intelSubQuota > 0
  );

  return {
    enabled: intelEnabled,
    intelEnabled,
    dailyChatLimit: policy.maxDailyChatMessages,
    intelSubQuota,
    minIntervalMinutes,
    quietHoursEnabled: Boolean(s.quietHoursEnabled),
    quietHoursStart:
      typeof s.quietHoursStart === 'string' && /^\d{2}:\d{2}$/.test(s.quietHoursStart)
        ? s.quietHoursStart
        : '22:30',
    quietHoursEnd:
      typeof s.quietHoursEnd === 'string' && /^\d{2}:\d{2}$/.test(s.quietHoursEnd)
        ? s.quietHoursEnd
        : '08:00',
    quotaDate: todayStats.today,
    usedToday: todayStats.proactiveChatCountToday,
    intelUsedToday: todayStats.intelChatCountToday,
    lastDeliveredTs: Number(s.lastProactiveChatTs) || 0,
    intervalMinutes: 15,
  };
}

function todayKey() {
  return todayKeyFromMs(Date.now());
}

function loadPrefs() {
  try {
    const parsed = loadWithMigration(STORAGE_KEY);
    if (!parsed) return { ...DEFAULT_PREFS };
    const today = todayKey();
    const sameNotifDay = parsed.notifiedDate === today;
    const sameAiDay = parsed.aiBriefDate === today;
    const sameChatDay = parsed.proactiveChatDate === today;
    const sameIntelDay = parsed.intelChatDate === today;
    const sameSlotDay = parsed.sentSlotsDate === today;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      personaId: parsed.personaId || DEFAULT_PERSONA_ID,
      proactivityTier:
        parsed.proactivityTier === 'custom' ||
        PROACTIVITY_TIERS.some((t) => t.id === parsed.proactivityTier)
          ? parsed.proactivityTier
          : DEFAULT_PREFS.proactivityTier,
      dailyChatLimit:
        typeof parsed.dailyChatLimit === 'number' && Number.isFinite(parsed.dailyChatLimit)
          ? Math.min(MAX_DAILY_CHAT_LIMIT, Math.max(0, Math.round(parsed.dailyChatLimit)))
          : getProactivityTierById(parsed.proactivityTier).maxDailyChatMessages,
      quietHoursEnabled:
        typeof parsed.quietHoursEnabled === 'boolean'
          ? parsed.quietHoursEnabled
          : DEFAULT_PREFS.quietHoursEnabled,
      quietHoursStart:
        typeof parsed.quietHoursStart === 'string' && /^\d{2}:\d{2}$/.test(parsed.quietHoursStart)
          ? parsed.quietHoursStart
          : DEFAULT_PREFS.quietHoursStart,
      quietHoursEnd:
        typeof parsed.quietHoursEnd === 'string' && /^\d{2}:\d{2}$/.test(parsed.quietHoursEnd)
          ? parsed.quietHoursEnd
          : DEFAULT_PREFS.quietHoursEnd,
      // 升级迁移收口：无论历史缓存为何值，一律严守日上限与夜间免打扰
      p0MacroBypassQuietHours: false,
      techWatchEnabled:
        typeof parsed.techWatchEnabled === 'boolean'
          ? parsed.techWatchEnabled
          : DEFAULT_PREFS.techWatchEnabled,
      enabledTechSignals: Array.isArray(parsed.enabledTechSignals)
        ? parsed.enabledTechSignals.filter((x) => typeof x === 'string')
        : [...DEFAULT_ENABLED_TECH_SIGNALS],
      techWatchStates:
        parsed.techWatchStates && typeof parsed.techWatchStates === 'object'
          ? parsed.techWatchStates
          : {},
      backgroundWatchEnabled: Boolean(parsed.backgroundWatchEnabled),
      aiBriefDate: sameAiDay ? parsed.aiBriefDate : today,
      aiBriefUsedToday: sameAiDay ? Number(parsed.aiBriefUsedToday) || 0 : 0,
      proactiveChatDate: sameChatDay ? parsed.proactiveChatDate : today,
      proactiveChatCountToday: sameChatDay ? Number(parsed.proactiveChatCountToday) || 0 : 0,
      intelChatDate: sameIntelDay ? parsed.intelChatDate : today,
      intelChatCountToday: sameIntelDay ? Number(parsed.intelChatCountToday) || 0 : 0,
      decisionSentDates:
        parsed.decisionSentDates && typeof parsed.decisionSentDates === 'object'
          ? parsed.decisionSentDates
          : {},
      lastProactiveChatTs: Number(parsed.lastProactiveChatTs) || 0,
      sentSlotsDate: sameSlotDay ? parsed.sentSlotsDate : today,
      sentSlotsToday: sameSlotDay && Array.isArray(parsed.sentSlotsToday) ? parsed.sentSlotsToday : [],
      consecutiveDismisses: Number(parsed.consecutiveDismisses) || 0,
      notifiedDate: sameNotifDay ? parsed.notifiedDate : today,
      notifiedTodayCount: sameNotifDay ? Number(parsed.notifiedTodayCount) || 0 : 0,
      notifiedKeysToday:
        sameNotifDay && Array.isArray(parsed.notifiedKeysToday) ? parsed.notifiedKeysToday : [],
      dismissedUntil:
        parsed.dismissedUntil && typeof parsed.dismissedUntil === 'object'
          ? parsed.dismissedUntil
          : {},
      mutedCategories: Array.isArray(parsed.mutedCategories) ? parsed.mutedCategories : [],
      seenIntelIds: Array.isArray(parsed.seenIntelIds) ? parsed.seenIntelIds.slice(-150) : [],
      unreadProactiveIds: Array.isArray(parsed.unreadProactiveIds)
        ? parsed.unreadProactiveIds.slice(-20)
        : [],
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        withSchemaVersion({
        enabled: state.enabled,
        personaId: state.personaId,
        proactivityTier: state.proactivityTier,
        dailyChatLimit: state.dailyChatLimit,
        quietHoursEnabled: state.quietHoursEnabled,
        quietHoursStart: state.quietHoursStart,
        quietHoursEnd: state.quietHoursEnd,
        p0MacroBypassQuietHours: state.p0MacroBypassQuietHours,
        techWatchEnabled: state.techWatchEnabled,
        enabledTechSignals: state.enabledTechSignals,
        techWatchStates: state.techWatchStates,
        backgroundWatchEnabled: state.backgroundWatchEnabled,
        intelEnabled: state.intelEnabled,
        aiBriefDailyBudget: state.aiBriefDailyBudget,
        aiBriefDate: state.aiBriefDate,
        aiBriefUsedToday: state.aiBriefUsedToday,
        proactiveChatDate: state.proactiveChatDate,
        proactiveChatCountToday: state.proactiveChatCountToday,
        intelChatDate: state.intelChatDate,
        intelChatCountToday: state.intelChatCountToday,
        decisionSentDates: state.decisionSentDates || {},
        lastProactiveChatTs: state.lastProactiveChatTs,
        sentSlotsDate: state.sentSlotsDate,
        sentSlotsToday: state.sentSlotsToday,
        consecutiveDismisses: state.consecutiveDismisses,
        weekendStatutoryNotify: state.weekendStatutoryNotify,
        quantWindowEnabled: state.quantWindowEnabled,
        quantWindowTime: state.quantWindowTime,
        instantNotifyEnabled: state.instantNotifyEnabled,
        maxDailyNotifications: state.maxDailyNotifications,
        notifiedDate: state.notifiedDate,
        notifiedTodayCount: state.notifiedTodayCount,
        notifiedKeysToday: state.notifiedKeysToday,
        dismissedUntil: state.dismissedUntil,
        mutedCategories: state.mutedCategories,
        seenIntelIds: (state.seenIntelIds || []).slice(-150),
        unreadProactiveIds: (state.unreadProactiveIds || []).slice(-20),
          acceptedCount: state.acceptedCount,
          dismissedCount: state.dismissedCount,
        })
      )
    );
  } catch (err) {
    console.warn('[useProactiveStore] 保存失败:', err);
  }
}

const useProactiveStore = create((set, get) => {
  const initial = loadPrefs();

  return {
    ...initial,
    quantSignalsByFund: {},
    lastQuantScanAt: 0,
    lastIntelScanAt: 0,
    lastIntelStats: null,

    updateProactiveSettings: (patch = {}) => {
      set((s) => {
        const next = { ...s, ...patch };
        if (typeof next.dailyChatLimit === 'number') {
          next.dailyChatLimit = Math.min(
            MAX_DAILY_CHAT_LIMIT,
            Math.max(0, Math.round(next.dailyChatLimit))
          );
        }
        if (typeof next.maxDailyNotifications === 'number') {
          next.maxDailyNotifications = Math.min(
            MAX_DAILY_CHAT_LIMIT,
            Math.max(0, Math.round(next.maxDailyNotifications))
          );
        }
        if (typeof next.aiBriefDailyBudget === 'number') {
          next.aiBriefDailyBudget = Math.min(30, Math.max(0, Math.round(next.aiBriefDailyBudget)));
        }
        savePrefs(next);
        return next;
      });
    },

    setDailyChatLimit: (limitInput) => {
      const limit = Math.min(MAX_DAILY_CHAT_LIMIT, Math.max(0, Math.round(Number(limitInput) || 0)));
      const matchedTier = PROACTIVITY_TIERS.find((t) => t.maxDailyChatMessages === limit);
      const policy = deriveProactivityPolicyFromLimit(limit);
      set((s) => {
        const next = {
          ...s,
          enabled: limit > 0,
          dailyChatLimit: limit,
          proactivityTier: matchedTier ? matchedTier.id : 'custom',
          maxDailyNotifications: policy.maxDailyNotifications,
          consecutiveDismisses: 0,
        };
        savePrefs(next);
        return next;
      });
    },

    toggleTechSignal: (signalId) => {
      if (!signalId) return;
      set((s) => {
        const cur = Array.isArray(s.enabledTechSignals) ? s.enabledTechSignals : [];
        const nextSignals = cur.includes(signalId)
          ? cur.filter((id) => id !== signalId)
          : [...cur, signalId];
        const next = { ...s, enabledTechSignals: nextSignals };
        savePrefs(next);
        return next;
      });
    },

    setTechWatchStates: (nextStates = {}) => {
      set((s) => {
        const next = {
          ...s,
          techWatchStates: nextStates && typeof nextStates === 'object' ? nextStates : {},
        };
        savePrefs(next);
        return next;
      });
    },

    setProactivityTier: (tierId) => {
      const tier = getProactivityTierById(tierId);
      set((s) => {
        const next = {
          ...s,
          enabled: tier.id !== 'silent',
          proactivityTier: tier.id,
          dailyChatLimit: tier.maxDailyChatMessages,
          maxDailyNotifications: tier.maxDailyNotifications,
          aiBriefDailyBudget: tier.aiBriefDailyBudget,
          consecutiveDismisses: 0,
        };
        savePrefs(next);
        return next;
      });
    },

    canDeliverProactiveChat: ({
      channel = 'general',
      isCriticalStatutory = false,
      isP0Macro = false,
      nowMs = Date.now(),
      force = false,
    } = {}) => {
      void isCriticalStatutory;
      void isP0Macro;
      const s = get();
      if (force) return true;
      const limit =
        typeof s.dailyChatLimit === 'number'
          ? s.dailyChatLimit
          : getProactivityTierById(s.proactivityTier).maxDailyChatMessages;
      const policy = deriveProactivityPolicyFromLimit(limit);

      // 硬底线 1：关闭总开关或上限为 0 时一律拦截（P0/法定公告同样严守）
      if (!s.enabled || policy.maxDailyChatMessages <= 0) return false;

      // 硬底线 2：夜间免打扰绝对静默（22:30-08:00 绝不打扰）
      const inQuiet = isWithinQuietHours({
        nowMs,
        enabled: s.quietHoursEnabled,
        start: s.quietHoursStart,
        end: s.quietHoursEnd,
      });
      if (inQuiet) return false;

      // 硬底线 3：每日主动上限为全局绝对天花板，任何通道均不得突破
      const today = todayKeyFromMs(nowMs);
      const used = s.proactiveChatDate === today ? Number(s.proactiveChatCountToday) || 0 : 0;
      if (used >= policy.maxDailyChatMessages) return false;

      // 硬底线 4：一手新闻/快讯独立子配额（≤25%），防止新闻把账本决策配额挤干
      if (channel === 'intel') {
        const intelLimit = deriveIntelSubQuota(policy.maxDailyChatMessages);
        const intelUsed = s.intelChatDate === today ? Number(s.intelChatCountToday) || 0 : 0;
        if (intelUsed >= intelLimit) return false;
      }

      // 硬底线 5：冷却间隔全覆盖（含 P0 与法定公告），杜绝连环轰炸
      const backoffFactor = (s.consecutiveDismisses || 0) >= 3 ? 2 : 1;
      const minGapMs = policy.minIntervalMinutes * 60 * 1000 * backoffFactor;
      if (s.lastProactiveChatTs && nowMs - s.lastProactiveChatTs < minGapMs) {
        return false;
      }
      return true;
    },

    getTodayStats: (nowMs = Date.now()) => getTodayProactiveStats(get(), nowMs),

    /**
     * 原子检查并预占 1 个主动交互配额（同步事务，杜绝多条异步巡检并发击穿每日上限）
     * - force: true（仅限用户亲手点「立即巡检」）直接放行但不计入自动上限
     * - 返回 { allowed, reason, rollbackToken }；若后续写入因幂等去重跳过，可传 rollbackToken 精确回退
     */
    tryConsumeProactiveQuota: ({
      channel = 'general',
      slotKey = '',
      nowMs = Date.now(),
      isCriticalStatutory = false,
      isP0Macro = false,
      decisionCooldownKey = '',
      extraSlotKeys = [],
      force = false,
    } = {}) => {
      void isCriticalStatutory;
      void isP0Macro;
      if (force) {
        return { allowed: true, reason: 'manual_force', rollbackToken: null };
      }

      let outcome = { allowed: false, reason: 'blocked', rollbackToken: null };
      const today = todayKeyFromMs(nowMs);
      const isIntel = channel === 'intel' || String(slotKey || '').startsWith('intel:');

      set((s) => {
        const limit =
          typeof s.dailyChatLimit === 'number'
            ? s.dailyChatLimit
            : getProactivityTierById(s.proactivityTier).maxDailyChatMessages;
        const policy = deriveProactivityPolicyFromLimit(limit);

        // 硬底线 1：关闭总开关或上限为 0 时一律拦截
        if (!s.enabled || policy.maxDailyChatMessages <= 0) {
          outcome = { allowed: false, reason: 'disabled_or_zero', rollbackToken: null };
          return s;
        }

        // 硬底线 2：夜间免打扰铁闸
        const inQuiet = isWithinQuietHours({
          nowMs,
          enabled: s.quietHoursEnabled,
          start: s.quietHoursStart,
          end: s.quietHoursEnd,
        });
        if (inQuiet) {
          outcome = { allowed: false, reason: 'quiet_hours', rollbackToken: null };
          return s;
        }

        const sameChat = s.proactiveChatDate === today;
        const prevCount = sameChat ? Number(s.proactiveChatCountToday) || 0 : 0;
        const sameIntel = s.intelChatDate === today;
        const prevIntelCount = sameIntel ? Number(s.intelChatCountToday) || 0 : 0;
        const sameSlots = s.sentSlotsDate === today;
        const prevSlots = sameSlots && Array.isArray(s.sentSlotsToday) ? s.sentSlotsToday : [];

        // 硬底线 3：全局每日主动上限为绝对天花板
        if (prevCount >= policy.maxDailyChatMessages) {
          outcome = { allowed: false, reason: 'daily_limit_reached', rollbackToken: null };
          return s;
        }

        // 硬底线 4：一手新闻/快讯独立子配额（≤25%）
        if (isIntel) {
          const intelLimit = deriveIntelSubQuota(policy.maxDailyChatMessages);
          if (prevIntelCount >= intelLimit) {
            outcome = { allowed: false, reason: 'intel_subquota_reached', rollbackToken: null };
            return s;
          }
        }

        // 硬底线 5：同日同 slotKey 幂等防重
        if (slotKey && prevSlots.includes(slotKey)) {
          outcome = { allowed: false, reason: 'duplicate_slot', rollbackToken: null };
          return s;
        }

        // 硬底线 6：最小冷却间隔全覆盖
        const backoffFactor = (s.consecutiveDismisses || 0) >= 3 ? 2 : 1;
        const minGapMs = policy.minIntervalMinutes * 60 * 1000 * backoffFactor;
        if (s.lastProactiveChatTs && nowMs - s.lastProactiveChatTs < minGapMs) {
          outcome = { allowed: false, reason: 'cooldown', rollbackToken: null };
          return s;
        }

        const addedSlots = [slotKey, ...(Array.isArray(extraSlotKeys) ? extraSlotKeys : [])].filter(
          (k) => k && !prevSlots.includes(k)
        );
        const mergedSlots = [...prevSlots, ...addedSlots];

        let nextDecisionDates = s.decisionSentDates || {};
        const prevDecisionTs = decisionCooldownKey ? nextDecisionDates[decisionCooldownKey] : undefined;
        if (decisionCooldownKey) {
          const entries = Object.entries({ ...nextDecisionDates, [decisionCooldownKey]: nowMs })
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 30);
          nextDecisionDates = Object.fromEntries(entries);
        }

        const rollbackToken = {
          today,
          isIntel,
          prevLastProactiveChatTs: s.lastProactiveChatTs,
          addedSlots,
          decisionCooldownKey,
          prevDecisionTs,
        };

        const next = {
          ...s,
          proactiveChatDate: today,
          proactiveChatCountToday: prevCount + 1,
          intelChatDate: isIntel ? today : sameIntel ? s.intelChatDate : today,
          intelChatCountToday: isIntel ? prevIntelCount + 1 : prevIntelCount,
          decisionSentDates: nextDecisionDates,
          lastProactiveChatTs: nowMs,
          sentSlotsDate: today,
          sentSlotsToday: mergedSlots,
        };
        savePrefs(next);
        outcome = { allowed: true, reason: 'ok', rollbackToken };
        return next;
      });

      return outcome;
    },

    /**
     * 当原子占坑后底层写入因去重跳过（未产生真实消息）时，精确回退刚才占用的 1 个名额
     */
    rollbackConsumedQuota: (token) => {
      if (!token || !token.today) return;
      set((s) => {
        if (s.proactiveChatDate !== token.today) return s;
        const nextCount = Math.max(0, (Number(s.proactiveChatCountToday) || 0) - 1);
        const nextIntelCount =
          token.isIntel && s.intelChatDate === token.today
            ? Math.max(0, (Number(s.intelChatCountToday) || 0) - 1)
            : s.intelChatCountToday;
        const addedSet = new Set(token.addedSlots || []);
        const nextSlots =
          s.sentSlotsDate === token.today && Array.isArray(s.sentSlotsToday)
            ? s.sentSlotsToday.filter((k) => !addedSet.has(k))
            : s.sentSlotsToday;
        let nextDecisionDates = s.decisionSentDates || {};
        if (token.decisionCooldownKey) {
          nextDecisionDates = { ...nextDecisionDates };
          if (token.prevDecisionTs === undefined) {
            delete nextDecisionDates[token.decisionCooldownKey];
          } else {
            nextDecisionDates[token.decisionCooldownKey] = token.prevDecisionTs;
          }
        }
        const next = {
          ...s,
          proactiveChatCountToday: nextCount,
          intelChatCountToday: nextIntelCount,
          lastProactiveChatTs: token.prevLastProactiveChatTs ?? s.lastProactiveChatTs,
          sentSlotsToday: nextSlots,
          decisionSentDates: nextDecisionDates,
        };
        savePrefs(next);
        return next;
      });
    },

    /**
     * 合并 Android 原生 SesameWatchdogWorker 在后台消耗的当日主动额度，确保双端共享同一把硬上限总闸
     */
    reconcileNativeQuotaUsage: ({
      quotaDate = '',
      usedDelta = 0,
      intelUsedDelta = 0,
      lastDeliveredTs = 0,
      nowMs = Date.now(),
    } = {}) => {
      const today = todayKeyFromMs(nowMs);
      const delta = Math.max(0, Math.round(Number(usedDelta) || 0));
      const intelDelta = Math.max(0, Math.round(Number(intelUsedDelta) || 0));
      const ts = Number(lastDeliveredTs) || 0;
      if (quotaDate !== today || (delta <= 0 && intelDelta <= 0 && ts <= 0)) return false;

      set((s) => {
        const sameChat = s.proactiveChatDate === today;
        const prevCount = sameChat ? Number(s.proactiveChatCountToday) || 0 : 0;
        const sameIntel = s.intelChatDate === today;
        const prevIntel = sameIntel ? Number(s.intelChatCountToday) || 0 : 0;
        const sameNotif = s.notifiedDate === today;
        const prevNotif = sameNotif ? Number(s.notifiedTodayCount) || 0 : 0;

        const next = {
          ...s,
          proactiveChatDate: today,
          proactiveChatCountToday: prevCount + delta,
          intelChatDate: today,
          intelChatCountToday: prevIntel + intelDelta,
          notifiedDate: today,
          notifiedTodayCount: prevNotif + delta,
          lastProactiveChatTs: Math.max(Number(s.lastProactiveChatTs) || 0, ts),
        };
        savePrefs(next);
        return next;
      });
      return true;
    },

    markProactiveChatDelivered: (slotKey = '', nowMs = Date.now(), options = {}) => {
      const today = todayKeyFromMs(nowMs);
      const isIntel = options?.channel === 'intel' || String(slotKey || '').startsWith('intel:');
      const isManualForce = Boolean(options?.force || options?.manualForce);
      const decisionCooldownKey = options?.decisionCooldownKey || '';
      const extraSlotKeys = Array.isArray(options?.extraSlotKeys) ? options.extraSlotKeys : [];
      set((s) => {
        const sameChat = s.proactiveChatDate === today;
        const prevCount = sameChat ? Number(s.proactiveChatCountToday) || 0 : 0;
        const sameIntel = s.intelChatDate === today;
        const prevIntelCount = sameIntel ? Number(s.intelChatCountToday) || 0 : 0;
        const sameSlots = s.sentSlotsDate === today;
        const prevSlots = sameSlots && Array.isArray(s.sentSlotsToday) ? s.sentSlotsToday : [];
        const mergedSlots = Array.from(
          new Set([...prevSlots, ...(slotKey ? [slotKey] : []), ...extraSlotKeys.filter(Boolean)])
        );
        let nextDecisionDates = s.decisionSentDates || {};
        if (decisionCooldownKey) {
          const entries = Object.entries({ ...nextDecisionDates, [decisionCooldownKey]: nowMs })
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 30);
          nextDecisionDates = Object.fromEntries(entries);
        }
        let nextIntelChatDate = today;
        if (!isIntel && sameIntel) {
          nextIntelChatDate = s.intelChatDate;
        }
        // 手动点「立即巡检」(force: true) 不累加自动配额计数，杜绝出现 16/15、4/3 越界展示
        const nextCount = isManualForce ? prevCount : prevCount + 1;
        let nextIntelCount = prevIntelCount;
        if (!isManualForce && isIntel) {
          nextIntelCount = prevIntelCount + 1;
        }
        const next = {
          ...s,
          proactiveChatDate: today,
          proactiveChatCountToday: nextCount,
          intelChatDate: nextIntelChatDate,
          intelChatCountToday: nextIntelCount,
          decisionSentDates: nextDecisionDates,
          lastProactiveChatTs: isManualForce ? s.lastProactiveChatTs : nowMs,
          sentSlotsDate: today,
          sentSlotsToday: mergedSlots,
        };
        savePrefs(next);
        return next;
      });
    },

    setPersonaId: (personaId) => {
      if (!personaId) return;
      set((s) => {
        const next = { ...s, personaId };
        savePrefs(next);
        return next;
      });
    },

    setQuantSignalsByFund: (map) => {
      set({
        quantSignalsByFund: map && typeof map === 'object' ? map : {},
        lastQuantScanAt: Date.now(),
      });
    },

    recordIntelScan: (stats) => {
      set({
        lastIntelScanAt: Date.now(),
        lastIntelStats: stats || null,
      });
    },

    markIntelSeen: (ids = []) => {
      const arr = Array.isArray(ids) ? ids.filter(Boolean) : [ids].filter(Boolean);
      if (arr.length === 0) return;
      set((s) => {
        const merged = Array.from(new Set([...(s.seenIntelIds || []), ...arr])).slice(-150);
        const next = { ...s, seenIntelIds: merged };
        savePrefs(next);
        return next;
      });
    },

    addUnreadProactive: (msgId) => {
      if (!msgId) return;
      set((s) => {
        if ((s.unreadProactiveIds || []).includes(msgId)) return s;
        const next = {
          ...s,
          unreadProactiveIds: [...(s.unreadProactiveIds || []), msgId].slice(-20),
        };
        savePrefs(next);
        return next;
      });
    },

    clearUnreadProactive: () => {
      if ((get().unreadProactiveIds || []).length === 0) return;
      set((s) => {
        const next = { ...s, unreadProactiveIds: [] };
        savePrefs(next);
        return next;
      });
    },

    canSpendAiBriefToken: (nowMs = Date.now()) => {
      const s = get();
      const budget = Number(s.aiBriefDailyBudget ?? 2);
      if (budget <= 0) return false;
      const today = todayKeyFromMs(nowMs);
      const used = s.aiBriefDate === today ? Number(s.aiBriefUsedToday) || 0 : 0;
      return used < budget;
    },

    markAiBriefSpent: (nowMs = Date.now()) => {
      const today = todayKeyFromMs(nowMs);
      set((s) => {
        const prev = s.aiBriefDate === today ? Number(s.aiBriefUsedToday) || 0 : 0;
        const next = { ...s, aiBriefDate: today, aiBriefUsedToday: prev + 1 };
        savePrefs(next);
        return next;
      });
    },

    snoozeTrigger: (triggerKey, hours = 24) => {
      if (!triggerKey) return;
      const until = Date.now() + Math.max(1, hours) * 3600 * 1000;
      set((s) => {
        const next = {
          ...s,
          dismissedUntil: { ...s.dismissedUntil, [triggerKey]: until },
          dismissedCount: (s.dismissedCount || 0) + 1,
          consecutiveDismisses: (s.consecutiveDismisses || 0) + 1,
        };
        savePrefs(next);
        return next;
      });
    },

    muteCategory: (category) => {
      if (!category) return;
      set((s) => {
        const muted = s.mutedCategories.includes(category)
          ? s.mutedCategories
          : [...s.mutedCategories, category];
        const next = {
          ...s,
          mutedCategories: muted,
          dismissedCount: (s.dismissedCount || 0) + 1,
        };
        savePrefs(next);
        return next;
      });
    },

    unmuteCategory: (category) => {
      set((s) => {
        const next = {
          ...s,
          mutedCategories: s.mutedCategories.filter((c) => c !== category),
        };
        savePrefs(next);
        return next;
      });
    },

    resetAllCooldowns: () => {
      set((s) => {
        const next = {
          ...s,
          dismissedUntil: {},
          mutedCategories: [],
        };
        savePrefs(next);
        return next;
      });
    },

    recordAccepted: () => {
      set((s) => {
        const next = {
          ...s,
          acceptedCount: (s.acceptedCount || 0) + 1,
          consecutiveDismisses: 0,
        };
        savePrefs(next);
        return next;
      });
    },

    canPushNotification: (
      triggerKey,
      {
        isCriticalStatutory = false,
        isP0Macro = false,
        isOffHours = false,
        allowOffHours = false,
        forDeliveredChat = false,
        nowMs = Date.now(),
      } = {}
    ) => {
      const s = get();
      if (!s.enabled || !s.instantNotifyEnabled) return false;

      const limit =
        typeof s.dailyChatLimit === 'number'
          ? s.dailyChatLimit
          : getProactivityTierById(s.proactivityTier).maxDailyChatMessages;
      const policy = deriveProactivityPolicyFromLimit(limit);
      if (policy.maxDailyChatMessages <= 0) return false;

      const today = todayKeyFromMs(nowMs);
      const keys = s.notifiedDate === today ? s.notifiedKeysToday : [];
      if (triggerKey && keys.includes(triggerKey)) return false;

      // 硬底线：独立通知通道绝不可在每日主动上限已满时继续穿透推送
      const chatUsedToday =
        s.proactiveChatDate === today ? Number(s.proactiveChatCountToday) || 0 : 0;
      if (forDeliveredChat) {
        if (chatUsedToday > policy.maxDailyChatMessages) return false;
      } else {
        if (chatUsedToday >= policy.maxDailyChatMessages) return false;
        const backoffFactor = (s.consecutiveDismisses || 0) >= 3 ? 2 : 1;
        const minGapMs = policy.minIntervalMinutes * 60 * 1000 * backoffFactor;
        if (s.lastProactiveChatTs && nowMs - s.lastProactiveChatTs < minGapMs) {
          return false;
        }
      }

      // 硬底线：夜间免打扰时段内（如 22:30-08:00），无论 P0 或法定公告一律不推通知
      const inQuiet = isWithinQuietHours({
        nowMs,
        enabled: s.quietHoursEnabled,
        start: s.quietHoursStart,
        end: s.quietHoursEnd,
      });
      if (inQuiet) return false;

      // 3B：非交易时段/周末默认静默，仅重磅法定公告、P0 宏观（受周末开关控制）或明确允许盘后的晚间净值复盘放行
      const offHoursAllowed =
        allowOffHours || ((isCriticalStatutory || isP0Macro) && s.weekendStatutoryNotify);
      if (isOffHours && !offHoursAllowed) {
        return false;
      }

      // 硬底线：通知总数同时受 maxDailyNotifications 与 dailyChatLimit 双重封顶
      const effectiveMaxNotif = Math.min(
        Math.max(0, Number(s.maxDailyNotifications ?? policy.maxDailyNotifications)),
        policy.maxDailyChatMessages
      );
      const count = s.notifiedDate === today ? s.notifiedTodayCount : 0;
      if (count >= effectiveMaxNotif) return false;
      return true;
    },

    markNotified: (triggerKey, nowMs = Date.now()) => {
      const today = todayKeyFromMs(nowMs);
      set((s) => {
        const sameDay = s.notifiedDate === today;
        const prevCount = sameDay ? s.notifiedTodayCount : 0;
        const prevKeys = sameDay ? s.notifiedKeysToday : [];
        if (triggerKey && prevKeys.includes(triggerKey)) return s;
        const next = {
          ...s,
          notifiedDate: today,
          notifiedTodayCount: prevCount + 1,
          notifiedKeysToday: triggerKey ? [...prevKeys, triggerKey] : prevKeys,
        };
        savePrefs(next);
        return next;
      });
    },
  };
});

export default useProactiveStore;
