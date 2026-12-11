/**
 * sesameSessionEngine — 芝麻养基 v5.6.0
 * 会话三类分流（对话 / 情报 / 复盘）、混合专题分类、一句话自然语言归类规则、
 * 未完成短草稿识别与结构化复盘沉淀的纯函数引擎（零 DOM 依赖，可独立单测）。
 */

export const PRESET_TOPICS = [
  { id: 'all', label: '全部', preset: true },
  { id: 'diagnosis', label: '持仓诊断', preset: true, keywords: ['持仓', '重仓', '穿透', '集中度', '仓位', '配置', '诊断', '行业', '调仓', '偏离', '体检'] },
  { id: 'daily', label: '日常问答', preset: true, keywords: [] },
  { id: 'review', label: '定期复盘', preset: true, keywords: ['复盘', '收评', '周报', '月报', '盈亏', '总结', '回顾'] },
];

const STOPPED_PATTERNS = [
  '已停止生成',
  '(已停止生成)',
  '（已停止生成）',
  '已取消生成',
  '生成已中断',
];

const NOISY_TITLE_PREFIXES = [
  /^请先调用工具查询我的完整持仓组合[，,。:\s]*/i,
  /^请先调用工具[，,。:\s]*/i,
  /^请帮我/i,
  /^帮我/i,
  /^请问/i,
  /^请/i,
];

/**
 * 解析用户用自然语言「一句话教芝麻归类」的规则
 * 支持示例：
 * - "聊到美债、纳指的都归进海外配置"
 * - "提到红利、高股息归到红利低波"
 * - "关于半导体、科创的放进科技成长"
 */
export function parseNaturalRule(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  // 模式匹配：<关键词部分> + (都)?(归进|归入|归到|归类到|分到|放进|放入|划到|算作) + <专题名>
  const match = text.match(
    /^(?:以后|凡是|如果|只要)?(?:把|将)?(?:聊到|聊|提到|涉及|关于|包含|问到|问)?(.+?)(?:的|相关|话题|内容)?(?:都|统一|全部|自动)?(?:归进|归入|归到|归类到|分到|放进|放入|划到|算作|放到)[「「『"']?([^「」『"'\s，,。.!！]+)[」」』"']?[。!！]?$/
  );

  if (match) {
    const rawKw = match[1]
      .replace(/^(?:以后|凡是|如果|只要|把|将|聊到|提到|涉及|关于|包含|问到|聊|问)+/g, '')
      .replace(/(?:的|相关|话题|内容|之类|等等)+$/g, '')
      .trim();
    const topicLabel = match[2].trim().slice(0, 12);
    const keywords = rawKw
      .split(/[、,，/｜|和与或\s]+/)
      .map((k) => k.trim())
      .filter((k) => k.length >= 1 && k.length <= 16);

    if (topicLabel && keywords.length > 0) {
      return {
        id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        rawText: text,
        keywords: Array.from(new Set(keywords)),
        topicLabel,
        createdAt: Date.now(),
      };
    }
  }

  return null;
}

const DRAFT_GRACE_MS = 30_000;

/**
 * 判定一条会话是否为「未完成的短草稿」（如 ≤2 条消息的「已停止生成」残缺记录）
 * - 正在流式生成中（isPending / streaming）的会话绝不判为草稿
 * - 未明确停止的短会话在 30 秒宽限期内绝不判为草稿
 */
export function isIncompleteDraftSession(session, activeSessionId = '', nowMs = Date.now()) {
  if (!session) return false;
  const msgs = Array.isArray(session.messages) ? session.messages : [];
  if (msgs.length === 0) return false; // 纯空白新会话不算残缺草稿
  if (msgs.length > 2) return false;

  // 流式生成中的会话绝不判为未完成草稿，防止一键清理误删
  const isGenerating = msgs.some((m) => m?.isPending === true || m?.streaming === true);
  if (isGenerating) return false;

  const hasStoppedFlag = msgs.some((m) => {
    if (m.stopped || m.aborted || m.status === 'stopped') return true;
    const content = String(m.content || '').trim();
    return STOPPED_PATTERNS.some((p) => content.includes(p));
  });

  if (hasStoppedFlag) return true;

  const lastMsg = msgs[msgs.length - 1];
  const refTs = Number(lastMsg?.createdAt || session.updatedAt || session.createdAt || 0);
  if (refTs > 0 && nowMs - refTs < DRAFT_GRACE_MS) {
    return false;
  }

  // 仅 1 条用户消息、没有任何有效助手回复，且不是当前活跃会话，超过 30 秒视为未完成草稿
  const hasAssistantReply = msgs.some(
    (m) => m.role === 'assistant' && String(m.content || '').trim().length > 0
  );
  if (!hasAssistantReply && session.id !== activeSessionId) {
    return true;
  }

  // 有 1 条用户 + 1 条空内容助手消息（且非生成中、已过 30 秒宽限期）
  if (
    msgs.length === 2 &&
    lastMsg?.role === 'assistant' &&
    String(lastMsg.content || '').trim().length === 0
  ) {
    return true;
  }

  return false;
}

/**
 * AI 静默起标题：清洗冗长指令前缀，保留高信息密度核心主题（<= 20 字）
 */
export function synthesizeCleanSessionTitle(session) {
  const existing = String(session?.title || '').trim();
  const msgs = Array.isArray(session?.messages) ? session.messages : [];

  // 如果用户已手动改过非默认且简洁的标题，直接沿用
  if (
    existing &&
    existing !== '新对话' &&
    existing !== '芝麻主动简报' &&
    !NOISY_TITLE_PREFIXES.some((re) => re.test(existing)) &&
    existing.length <= 22
  ) {
    return existing;
  }

  const firstUser = msgs.find((m) => m.role === 'user' && String(m.content || '').trim());
  let raw = String(firstUser?.content || existing || '新对话')
    .replace(/[#*`>\n\r]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const re of NOISY_TITLE_PREFIXES) {
    raw = raw.replace(re, '').trim();
  }

  if (!raw) return '新对话';
  if (/穿透.*重仓|前十大重仓/.test(raw)) return '持仓穿透：前十大重仓复核';
  if (/完整持仓组合|持仓诊断|持仓体检/.test(raw)) return '组合持仓全景诊断';
  if (/定投|加仓|网格/.test(raw)) return raw.slice(0, 18);

  return raw.length > 20 ? `${raw.slice(0, 19)}…` : raw;
}

/**
 * 提炼会话摘要（过滤主动电报前缀与已停止生成占位词，优先提取最后一条有效回复结论）
 */
export function extractSessionSummary(session) {
  const msgs = Array.isArray(session?.messages) ? session.messages : [];
  if (msgs.length === 0) return '空白会话，随时向芝麻提问';

  // 倒序找最后一条非主动推送的助手回复
  const validAssistant = [...msgs]
    .reverse()
    .find(
      (m) =>
        m.role === 'assistant' &&
        !m.isProactive &&
        String(m.content || '').trim().length > 0 &&
        !STOPPED_PATTERNS.some((p) => String(m.content || '').includes(p))
    );

  if (validAssistant) {
    return String(validAssistant.content)
      .replace(/[#*`>\n\r]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 56);
  }

  const last = msgs[msgs.length - 1];
  const fallback = String(last?.content || '')
    .replace(/[#*`>\n\r]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return fallback ? fallback.slice(0, 56) : '待继续对话';
}

/**
 * 混合分类：按优先级匹配（1. 显式手动指定 manualTopicId > 2. 一句话自定义规则 > 3. 自定义专题名称命中 > 4. 系统预设专题 > 5. 默认日常问答）
 */
export function classifySessionTopic(session, customTopics = [], customRules = []) {
  const manualId = session?.manualTopicId;
  if (manualId && manualId !== 'all') {
    const preset = PRESET_TOPICS.find((t) => t.id === manualId);
    if (preset) return { topicId: preset.id, topicLabel: preset.label, source: 'manual' };
    const custom = customTopics.find((t) => t.id === manualId);
    if (custom) return { topicId: custom.id, topicLabel: custom.label, source: 'manual' };
  }

  const msgs = Array.isArray(session?.messages) ? session.messages : [];
  const corpus = [
    session?.title || '',
    ...msgs.slice(0, 6).map((m) => String(m.content || '').slice(0, 160)),
  ]
    .join(' ')
    .toLowerCase();

  // 1. 用户自定义一句话规则最高优先
  for (const rule of customRules || []) {
    const matched = (rule.keywords || []).some((kw) => corpus.includes(String(kw).toLowerCase()));
    if (matched) {
      const presetTopic = PRESET_TOPICS.find((t) => t.id !== 'all' && t.label === rule.topicLabel);
      const targetTopic = customTopics.find((t) => t.label === rule.topicLabel);
      return {
        topicId: presetTopic
          ? presetTopic.id
          : targetTopic
            ? targetTopic.id
            : `custom:${rule.topicLabel}`,
        topicLabel: rule.topicLabel,
        source: 'rule',
        matchedRuleId: rule.id,
      };
    }
  }

  // 2. 自定义专题直接关键词命中
  for (const topic of customTopics || []) {
    if (topic?.label && corpus.includes(topic.label.toLowerCase())) {
      return { topicId: topic.id, topicLabel: topic.label, source: 'auto_custom' };
    }
  }

  // 3. 系统预设专题命中
  for (const preset of PRESET_TOPICS) {
    if (!preset.keywords || preset.keywords.length === 0) continue;
    if (preset.keywords.some((kw) => corpus.includes(kw.toLowerCase()))) {
      return { topicId: preset.id, topicLabel: preset.label, source: 'auto_preset' };
    }
  }

  return { topicId: 'daily', topicLabel: '日常问答', source: 'default' };
}

/**
 * 格式化中国日历周期 key
 */
export function formatPeriodKey(period = 'daily', nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (period === 'monthly') return `${y}-${m}`;
  if (period === 'weekly') {
    // ISO 风格周起始（周一）
    const tmp = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dow = tmp.getDay() || 7;
    tmp.setDate(tmp.getDate() - (dow - 1));
    return `${tmp.getFullYear()}-W${String(tmp.getMonth() + 1).padStart(2, '0')}${String(tmp.getDate()).padStart(2, '0')}`;
  }
  return `${y}-${m}-${day}`;
}

export function formatPeriodTitle(period = 'daily', nowMs = Date.now()) {
  const d = new Date(nowMs);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  if (period === 'monthly') return `${d.getFullYear()}年${m}月 · 月度复盘`;
  if (period === 'weekly') return `${m}月第${Math.ceil(day / 7)}周 · 周度复盘`;
  return `${m}月${day}日 · 今日收评`;
}

/**
 * 安全格式化金额盈亏：拒绝 NaN / Infinity，规范负号位于 ¥ 之前并附千分位分隔
 */
export function formatSafeCurrencyPnl(amount) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? num : 0;
  const absFormatted = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (safe > 0) return `+¥${absFormatted}`;
  if (safe < 0) return `-¥${absFormatted}`;
  return `¥${absFormatted}`;
}

/**
 * 安全格式化百分比盈亏：拒绝 NaN / Infinity
 */
export function formatSafePctPnl(pct) {
  const num = Number(pct);
  const safe = Number.isFinite(num) ? num : 0;
  const absFormatted = Math.abs(safe).toFixed(2);
  if (safe > 0) return `+${absFormatted}%`;
  if (safe < 0) return `-${absFormatted}%`;
  return `${absFormatted}%`;
}

function getPeriodRangeMs(period = 'daily', nowMs = Date.now()) {
  const d = new Date(nowMs);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (period === 'weekly') {
    const dow = start.getDay() || 7;
    start.setDate(start.getDate() - (dow - 1));
  } else if (period === 'monthly') {
    start.setDate(1);
  }
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

function parseLocalDateMs(rawDate) {
  if (!rawDate) return NaN;
  const str = String(rawDate).trim();
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime();
  }
  return new Date(str).getTime();
}

/**
 * 按日/周/月真实周期聚合操作记录与盈亏口径，杜绝周/月复盘直接把今日盈亏冒充周期累计收益
 */
export function aggregatePeriodicReviewInput({
  period = 'daily',
  nowMs = Date.now(),
  transactions = [],
  dailyReviews = [],
  todaySnapshot = null,
} = {}) {
  const { startMs, endMs } = getPeriodRangeMs(period, nowMs);
  const todayProfit = Number.isFinite(Number(todaySnapshot?.totalDayProfit))
    ? Number(todaySnapshot.totalDayProfit)
    : 0;
  const todayPct = Number.isFinite(Number(todaySnapshot?.totalDayProfitPct))
    ? Number(todaySnapshot.totalDayProfitPct)
    : 0;

  const periodTxs = (Array.isArray(transactions) ? transactions : [])
    .map((t) => ({ tx: t, ts: parseLocalDateMs(t?.date || t?.confirmDate) }))
    .filter(({ ts }) => Number.isFinite(ts) && ts >= startMs && ts <= endMs)
    .sort((a, b) => b.ts - a.ts);

  const operations = periodTxs.slice(0, 4).map(({ tx, ts }) => {
    const dt = new Date(ts);
    const prefix = period === 'daily' ? '' : `${dt.getMonth() + 1}/${dt.getDate()} `;
    const amt = Number.isFinite(Number(tx.amount)) ? Number(tx.amount).toFixed(0) : '0';
    return `${prefix}${tx.type === 'sell' ? '卖出' : '买入'} · ${tx.fundName || tx.code || '基金'} ¥${amt}`;
  });

  if (period === 'daily') {
    return {
      pnlAmount: todayProfit,
      pnlPct: todayPct,
      pnlScopeLabel: '今日估算',
      operations,
    };
  }

  // 周/月复盘：基于周期内已沉淀的日复盘快照累计聚合
  const periodDailySnapshots = (Array.isArray(dailyReviews) ? dailyReviews : []).filter((r) => {
    if (r?.period !== 'daily') return false;
    const ts = parseLocalDateMs(r.periodKey);
    return Number.isFinite(ts) && ts >= startMs && ts <= endMs;
  });

  if (periodDailySnapshots.length > 0) {
    const sumAmount = periodDailySnapshots.reduce(
      (acc, r) => acc + (Number.isFinite(Number(r.pnlAmount)) ? Number(r.pnlAmount) : 0),
      0
    );
    // 复利近似合成周期收益率
    const compoundFactor = periodDailySnapshots.reduce((acc, r) => {
      const p = Number.isFinite(Number(r.pnlPct)) ? Number(r.pnlPct) : 0;
      return acc * (1 + p / 100);
    }, 1);
    const periodPct = (compoundFactor - 1) * 100;
    const periodName = period === 'monthly' ? '本月' : '本周';
    return {
      pnlAmount: Number(sumAmount.toFixed(2)),
      pnlPct: Number(periodPct.toFixed(2)),
      pnlScopeLabel: `${periodName}已沉淀 ${periodDailySnapshots.length} 日累计`,
      operations,
    };
  }

  return {
    pnlAmount: 0,
    pnlPct: 0,
    pnlScopeLabel: period === 'monthly' ? '本月暂无历史日快照' : '本周暂无历史日快照',
    operations,
  };
}

/**
 * 构建结构化复盘档案卡片数据（供「生成今日/本周/本月复盘」使用）
 */
export function buildStructuredReview({
  period = 'daily',
  nowMs = Date.now(),
  pnlAmount = 0,
  pnlPct = 0,
  pnlScopeLabel = '',
  operations = [],
  notes = [],
  aiComment = '',
  linkedSessionId = '',
}) {
  const key = formatPeriodKey(period, nowMs);
  const title = formatPeriodTitle(period, nowMs);
  const safeOps =
    Array.isArray(operations) && operations.length > 0
      ? operations.slice(0, 4)
      : ['未操作 · 严守既定纪律'];

  const safePnlAmount = Number.isFinite(Number(pnlAmount)) ? Number(pnlAmount) : 0;
  const safePnlPct = Number.isFinite(Number(pnlPct)) ? Number(pnlPct) : 0;
  const periodLabel = period === 'monthly' ? '本月' : period === 'weekly' ? '本周' : '今日';

  let comment = String(aiComment || '').trim();
  if (!comment) {
    if (safePnlPct > 0.5) {
      comment = `组合${periodLabel}弹性修复明显，核心底仓运行稳健，建议继续按既定止盈与定投纪律执行，避免情绪追高。`;
    } else if (safePnlPct < -0.5) {
      comment = `组合${periodLabel}出现阶段性回撤，建议先核对是否触及网格加仓阈值，保持仓位节奏不盲目割肉。`;
    } else if (period !== 'daily' && safePnlAmount === 0 && safePnlPct === 0) {
      comment = `${periodLabel}尚无已沉淀的日度收益快照，已汇总本周期操作记录；建议先沉淀每日收评以形成连续周期曲线。`;
    } else {
      comment = `组合${periodLabel}净值窄幅震荡，整体波动可控；保持既定定投节奏并持续跟踪重仓景气度变化。`;
    }
  }

  return {
    id: `rev-${period}-${key}`,
    period,
    periodKey: key,
    title,
    pnlAmount: safePnlAmount,
    pnlPct: safePnlPct,
    pnlScopeLabel: String(pnlScopeLabel || (period === 'daily' ? '今日估算' : '周期统计')),
    operations: safeOps,
    notes: Array.isArray(notes) ? notes : [],
    aiComment: comment,
    linkedSessionId: String(linkedSessionId || ''),
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}
