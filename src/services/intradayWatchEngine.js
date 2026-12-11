/**
 * intradayWatchEngine — 主动看盘技术面监控引擎（v5.4.0）
 *
 * 数据口径（明确透明）：
 *  - 盘中实时技术面：使用跟踪指数 / ETF 代理实时 K 线（历史复权净值序列 + 当日盘中估值/代理指数涨跌幅实时合成当日 K 线点）。
 *  - 盘后校正：收盘后官方净值更新时，用官方复权净值序列自动校正全部均线、周线与箱体状态，杜绝估值偏差累积。
 *
 * 防刷屏核心机制：
 *  - 边沿触发状态机（Edge-Triggered State Machine）：仅在状态发生真实跃迁（如 below -> above）且跨过死区缓冲（hysteresis）时触发；
 *  - 冷却防抖（Cooldown）：同基金同信号触发后进入冷却窗口，彻底杜绝均线粘合震荡期刷屏；
 *  - 短平快实时反馈：每次触发输出 1-2 句精炼直给信号，不吐长文。
 */

export const TECH_SIGNAL_DEFINITIONS = [
  {
    id: 'ma10_cross',
    label: '10日线突破/跌破',
    shortLabel: '10日线',
    desc: '短线强弱切换：收盘/盘中站上或跌破 MA10（带防抖缓冲）',
    defaultEnabled: true,
  },
  {
    id: 'ma30_cross',
    label: '30日生命线突破/跌破',
    shortLabel: '30日线',
    desc: '中期趋势分水岭：站上或跌破 MA30，过滤短线杂波',
    defaultEnabled: true,
  },
  {
    id: 'weekly_trend',
    label: '周线趋势拐点',
    shortLabel: '周线',
    desc: '周线级别 5 周均线（约 25 交易日）多空结构切换',
    defaultEnabled: false,
  },
  {
    id: 'box_breakout',
    label: '20日箱体突破/破位',
    shortLabel: '箱体突破',
    desc: '放量/实体突破近 20 交易日震荡箱体上沿或跌破下沿',
    defaultEnabled: true,
  },
  {
    id: 'golden_dead_cross',
    label: 'MA5/MA20 金叉与死叉',
    shortLabel: '金叉/死叉',
    desc: '短期均线 MA5 上穿/下穿中期均线 MA20',
    defaultEnabled: false,
  },
];

export const DEFAULT_ENABLED_TECH_SIGNALS = TECH_SIGNAL_DEFINITIONS
  .filter((s) => s.defaultEnabled)
  .map((s) => s.id);

export const DEFAULT_WATCH_CONFIG = {
  enabled: true,
  enabledSignals: [...DEFAULT_ENABLED_TECH_SIGNALS],
  /** 死区防抖缓冲（%）：价格需真正越过均线/箱体边界至少该百分比才确认边沿跃迁 */
  hysteresisPct: 0.45,
  /** 冷却窗口（小时）：同基金同信号触发后冷却，默认 48 小时（约 2 个交易日） */
  cooldownHours: 48,
};

/**
 * 代理指数/ETF 映射表：用于在盘中向用户明确标识实时技术面数据来源口径
 */
const PROXY_INDEX_RULES = [
  { re: /半导体|芯片|集成电路|科创芯片/i, proxyName: '中证全指半导体/科创芯片ETF代理', proxySymbol: 'sh000688' },
  { re: /纳斯达克|纳指|美股|标普/i, proxyName: '纳斯达克100/标普500代理', proxySymbol: 'usNDX' },
  { re: /恒生科技|港股|中概/i, proxyName: '恒生科技指数代理', proxySymbol: 'hkHSTECH' },
  { re: /黄金|贵金属/i, proxyName: 'COMEX黄金/上海金代理', proxySymbol: 'hf_GC' },
  { re: /创业板/i, proxyName: '创业板指代理', proxySymbol: 'sz399006' },
  { re: /科创50|科创/i, proxyName: '科创50指数代理', proxySymbol: 'sh000688' },
  { re: /沪深300/i, proxyName: '沪深300指数代理', proxySymbol: 'sh000300' },
  { re: /红利|高股息/i, proxyName: '中证红利指数代理', proxySymbol: 'sh000922' },
  { re: /白酒|消费/i, proxyName: '中证白酒/消费代理', proxySymbol: 'sz399997' },
  { re: /医药|医疗|创新药/i, proxyName: '中证医疗指数代理', proxySymbol: 'sz399989' },
  { re: /新能源|光伏|锂电|电池/i, proxyName: '中证新能源代理', proxySymbol: 'sz399808' },
];

export function resolveFundTechnicalProxy(fund = {}) {
  const txt = `${fund?.name || ''} ${fund?.type || ''}`;
  for (const r of PROXY_INDEX_RULES) {
    if (r.re.test(txt)) {
      return {
        proxyName: r.proxyName,
        proxySymbol: r.proxySymbol,
      };
    }
  }
  return {
    proxyName: '重仓股实时估值代理',
    proxySymbol: 'holdings_est',
  };
}

/**
 * 合并历史官方净值序列与盘中实时代理点（盘后官方净值更新后自动无缝切换官方口径）
 */
export function buildEffectiveNavSeries({
  history = [],
  liveNav = null,
  liveDate = '',
  isOfficialUpdated = false,
} = {}) {
  const clean = (history || [])
    .filter((p) => p && Number.isFinite(Number(p.nav)) && Number(p.nav) > 0 && p.date)
    .map((p) => ({
      date: String(p.date).slice(0, 10),
      nav: Number(p.nav),
      source: 'official',
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const nLive = Number(liveNav);
  if (!Number.isFinite(nLive) || nLive <= 0) {
    return {
      series: clean,
      dataMode: 'official_eod',
      dataModeLabel: '盘后官方净值校正口径',
    };
  }

  const last = clean[clean.length - 1];
  const today = String(liveDate || '').slice(0, 10) || new Date().toISOString().slice(0, 10);

  if (last && last.date === today) {
    // 今日官方净值已更新则用官方校正点替换；否则更新为最新盘中代理点
    const next = [...clean.slice(0, -1), {
      date: today,
      nav: nLive,
      source: isOfficialUpdated ? 'official' : 'intraday_proxy',
    }];
    return {
      series: next,
      dataMode: isOfficialUpdated ? 'official_eod' : 'intraday_proxy',
      dataModeLabel: isOfficialUpdated ? '盘后官方净值校正口径' : '盘中指数/ETF代理实时K线',
    };
  }

  const next = [
    ...clean,
    {
      date: today,
      nav: nLive,
      source: isOfficialUpdated ? 'official' : 'intraday_proxy',
    },
  ];
  return {
    series: next,
    dataMode: isOfficialUpdated ? 'official_eod' : 'intraday_proxy',
    dataModeLabel: isOfficialUpdated ? '盘后官方净值校正口径' : '盘中指数/ETF代理实时K线',
  };
}

function calcSma(values, period, endIdx) {
  if (endIdx + 1 < period) return null;
  let sum = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    sum += values[i];
  }
  return sum / period;
}

/**
 * 将日线序列聚合为周线收盘价（每 5 个交易日为一根周 K，最后一根为当前周实时价）
 */
function buildWeeklyCloses(values) {
  const weeks = [];
  for (let i = 0; i < values.length; i += 5) {
    const end = Math.min(values.length - 1, i + 4);
    weeks.push(values[end]);
  }
  return weeks;
}

/**
 * 计算近 window 日平均绝对日振幅（用于动态波动率自适应死区，防止高频锯齿震荡期刷屏）
 */
function calcRecentAvgAbsMove(values, window = 10) {
  const n = values.length;
  if (n < 3) return 0;
  const start = Math.max(1, n - window);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < n; i++) {
    if (values[i - 1] > 0) {
      sum += Math.abs((values[i] - values[i - 1]) / values[i - 1]);
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

/**
 * 考夫曼效率系数（Kaufman Efficiency Ratio, ER）：
 * ER = |净位移| / 总路程 ∈ [0, 1]
 * - 高频锯齿震荡期：来回拉扯路程大、净位移小，ER 极低（通常 < 0.25）
 * - 真实单边趋势期：方向一致，ER 高（通常 >= 0.35）
 */
function calcEfficiencyRatio(values, window = 10) {
  const n = values.length;
  if (n <= window) return 1;
  const netMove = Math.abs(values[n - 1] - values[n - 1 - window]);
  let totalPath = 0;
  for (let i = n - window; i < n; i++) {
    totalPath += Math.abs(values[i] - values[i - 1]);
  }
  if (totalPath <= 1e-9) return 0;
  return netMove / totalPath;
}

/**
 * 连续 2 日确认 + 自适应波动率死区 + ER 效率系数趋势门控：
 * - 震荡期（ER < 0.28）直接吞掉均线假突破，实现高频锯齿震荡 0 刷屏；
 * - 真实趋势期（ER >= 0.28）要求连续 2 根 K 线站稳均线同侧且最新 K 线越过自适应死区，或单日强实体突破。
 */
function resolveConfirmedMaState(cur, prev, maCur, maPrev, effectiveH, er = 1) {
  if (!maCur) return 'neutral';
  if (er < 0.36) return 'neutral';
  const strongH = effectiveH * 2.2;
  const curAbove = cur >= maCur * (1 + effectiveH);
  const curBelow = cur <= maCur * (1 - effectiveH);
  if (!curAbove && !curBelow) return 'neutral';

  if (cur >= maCur * (1 + strongH)) return 'above';
  if (cur <= maCur * (1 - strongH)) return 'below';

  if (curAbove && prev != null && maPrev && prev >= maPrev) return 'above';
  if (curBelow && prev != null && maPrev && prev <= maPrev) return 'below';
  return 'neutral';
}

/**
 * 计算当前最新一根 K 线的全部 5 类技术信号原始状态（'above' | 'below' | 'neutral'）
 */
export function computeTechnicalSnapshots(series = [], hysteresisPct = 0.45) {
  const values = series.map((p) => Number(p.nav)).filter((v) => Number.isFinite(v) && v > 0);
  const n = values.length;
  if (n < 12) return {};

  const cur = values[n - 1];
  const prev = n >= 2 ? values[n - 2] : null;
  const baseH = Math.max(0, Number(hysteresisPct) || 0) / 100;
  // 动态波动率自适应死区 + 14 日考夫曼效率系数（彻底过滤高/中频锯齿震荡，保留真实趋势灵敏度）
  const avgAbsMove = calcRecentAvgAbsMove(values, 10);
  const er14 = calcEfficiencyRatio(values, 14);
  const h = Math.max(baseH, Math.min(0.018, avgAbsMove * 0.85));
  const snapshots = {};

  // 1. 10 日线（连续 2 日确认 + 自适应死区 + ER 门控）
  const ma10 = calcSma(values, 10, n - 1);
  const ma10Prev = calcSma(values, 10, n - 2);
  if (ma10) {
    const diffPct = ((cur - ma10) / ma10) * 100;
    snapshots.ma10_cross = {
      state: resolveConfirmedMaState(cur, prev, ma10, ma10Prev, h, er14),
      refValue: Number(ma10.toFixed(4)),
      diffPct: Number(diffPct.toFixed(2)),
      bullLabel: '站上10日线',
      bearLabel: '跌破10日线',
    };
  }

  // 2. 30 日生命线（连续 2 日确认 + 自适应死区 + ER 门控）
  const ma30 = calcSma(values, 30, n - 1);
  const ma30Prev = calcSma(values, 30, n - 2);
  if (ma30) {
    const diffPct = ((cur - ma30) / ma30) * 100;
    snapshots.ma30_cross = {
      state: resolveConfirmedMaState(cur, prev, ma30, ma30Prev, h, er14),
      refValue: Number(ma30.toFixed(4)),
      diffPct: Number(diffPct.toFixed(2)),
      bullLabel: '站上30日生命线',
      bearLabel: '跌破30日生命线',
    };
  }

  // 3. 周线趋势拐点（5 周线）
  const weekly = buildWeeklyCloses(values);
  if (weekly.length >= 5) {
    const wMa5 = calcSma(weekly, 5, weekly.length - 1);
    if (wMa5) {
      const diffPct = ((cur - wMa5) / wMa5) * 100;
      snapshots.weekly_trend = {
        state: resolveConfirmedMaState(cur, prev, wMa5, wMa5, h * 1.15, er14),
        refValue: Number(wMa5.toFixed(4)),
        diffPct: Number(diffPct.toFixed(2)),
        bullLabel: '周线翻多站上5周线',
        bearLabel: '周线走弱跌破5周线',
      };
    }
  }

  // 4. 20 日箱体突破/破位（不含当日的前 20 日高低点，且箱体振幅合理）
  if (n >= 22) {
    const windowSlice = values.slice(n - 21, n - 1);
    const boxHigh = Math.max(...windowSlice);
    const boxLow = Math.min(...windowSlice);
    const boxWidthPct = boxLow > 0 ? ((boxHigh - boxLow) / boxLow) * 100 : 0;
    // 只有当箱体存在一定结构（振幅 >= 2.2%）时才视为有效箱体突破
    if (boxWidthPct >= 2.2) {
      let state = 'neutral';
      let diffPct = 0;
      if (cur >= boxHigh * (1 + h * 0.8)) {
        state = 'above';
        diffPct = ((cur - boxHigh) / boxHigh) * 100;
      } else if (cur <= boxLow * (1 - h * 0.8)) {
        state = 'below';
        diffPct = ((cur - boxLow) / boxLow) * 100;
      }
      snapshots.box_breakout = {
        state,
        refValue: Number((state === 'below' ? boxLow : boxHigh).toFixed(4)),
        boxHigh: Number(boxHigh.toFixed(4)),
        boxLow: Number(boxLow.toFixed(4)),
        diffPct: Number(diffPct.toFixed(2)),
        bullLabel: '突破20日箱体上沿',
        bearLabel: '跌破20日箱体下沿',
      };
    }
  }

  // 5. MA5 / MA20 金叉与死叉
  const ma5 = calcSma(values, 5, n - 1);
  const ma20 = calcSma(values, 20, n - 1);
  if (ma5 && ma20) {
    const spreadPct = ((ma5 - ma20) / ma20) * 100;
    const crossH = Math.max(0.25, h * 100);
    snapshots.golden_dead_cross = {
      state: spreadPct >= crossH ? 'above' : spreadPct <= -crossH ? 'below' : 'neutral',
      refValue: Number(ma20.toFixed(4)),
      diffPct: Number(spreadPct.toFixed(2)),
      bullLabel: 'MA5上穿MA20金叉',
      bearLabel: 'MA5下穿MA20死叉',
    };
  }

  return snapshots;
}

/**
 * 边沿触发状态机单步推进：
 * - 首次观测仅初始化基线状态，不误报；
 * - 处于 neutral（死区缓冲区）时保持原锚定状态，不反复抖动；
 * - 仅在 prevState !== nextState 且 nextState !== 'neutral' 且已过冷却期时产出 1 条短平快信号！
 */
export function stepTechnicalEdgeMachine({
  fund,
  series = [],
  dataModeLabel = '盘中指数/ETF代理实时K线',
  liveChangePct = 0,
  enabledSignals = DEFAULT_ENABLED_TECH_SIGNALS,
  prevStateMap = {},
  nowMs = Date.now(),
  hysteresisPct = DEFAULT_WATCH_CONFIG.hysteresisPct,
  cooldownHours = DEFAULT_WATCH_CONFIG.cooldownHours,
} = {}) {
  const snapshots = computeTechnicalSnapshots(series, hysteresisPct);
  const enabledSet = new Set(Array.isArray(enabledSignals) ? enabledSignals : DEFAULT_ENABLED_TECH_SIGNALS);
  const nextStateMap = { ...(prevStateMap || {}) };
  const triggered = [];
  const cooldownMs = Math.max(1, Number(cooldownHours) || 48) * 3600 * 1000;
  const proxy = resolveFundTechnicalProxy(fund);
  const latestNav = series.length > 0 ? Number(series[series.length - 1].nav) : 0;

  for (const def of TECH_SIGNAL_DEFINITIONS) {
    const snap = snapshots[def.id];
    if (!snap) continue;

    const stateKey = `${fund?.code || 'unknown'}:${def.id}`;
    const prev = nextStateMap[stateKey];

    // 首次建基线：记录当前非 neutral 状态（或 neutral），不发噪音报警
    if (!prev) {
      nextStateMap[stateKey] = {
        lastState: snap.state,
        lastTriggeredTs: 0,
        lastNav: latestNav,
        updatedAt: nowMs,
      };
      continue;
    }

    // 在死区缓冲带内：保留原状态，防粘合反复搓线刷屏
    if (snap.state === 'neutral') {
      nextStateMap[stateKey] = { ...prev, lastNav: latestNav, updatedAt: nowMs };
      continue;
    }

    // 状态未跃迁：只刷新时间戳
    if (prev.lastState === snap.state) {
      nextStateMap[stateKey] = { ...prev, lastNav: latestNav, updatedAt: nowMs };
      continue;
    }

    // 若之前一直是 neutral（例如箱体震荡区间内），跳出箱体也构成有效边沿跃迁；
    // 对均线类信号，要求从相反侧跃迁或由 neutral 首次确认突破且已过冷却期
    const inCooldown = prev.lastTriggeredTs > 0 && nowMs - prev.lastTriggeredTs < cooldownMs;
    const isBull = snap.state === 'above';

    nextStateMap[stateKey] = {
      lastState: snap.state,
      lastTriggeredTs: inCooldown || !enabledSet.has(def.id) ? prev.lastTriggeredTs : nowMs,
      lastNav: latestNav,
      updatedAt: nowMs,
    };

    if (!enabledSet.has(def.id) || inCooldown) continue;

    const signalLabel = isBull ? snap.bullLabel : snap.bearLabel;
    const chgText = `${liveChangePct >= 0 ? '+' : ''}${Number(liveChangePct || 0).toFixed(2)}%`;
    const actionTip = isBull
      ? '短线动能转强，切忌一把追满，顺趋势持有或逢回踩再加'
      : '短线趋势转弱，15:00前先看仓位与7天费率，别盲目抄底';

    const shortFeedback = `盯盘快报：「${fund?.name || fund?.code}」${signalLabel}（偏离 ${snap.diffPct >= 0 ? '+' : ''}${snap.diffPct}%，实时 ${chgText}，${proxy.proxyName}）。${actionTip}。`;

    triggered.push({
      key: `watch:${fund?.code}:${def.id}:${snap.state}:${new Date(nowMs).toISOString().slice(0, 10)}`,
      fundCode: fund?.code || '',
      fundName: fund?.name || fund?.code || '',
      signalId: def.id,
      signalName: def.shortLabel,
      direction: isBull ? 'bullish' : 'bearish',
      label: signalLabel,
      diffPct: snap.diffPct,
      refValue: snap.refValue,
      latestNav,
      liveChangePct: Number(liveChangePct || 0),
      dataModeLabel,
      proxyName: proxy.proxyName,
      shortFeedback,
      triggeredAt: nowMs,
    });
  }

  return {
    triggered,
    nextStateMap,
    snapshots,
  };
}

/**
 * 60 天历史数据离线回放评估器（用于定量筛选信噪比最高、震荡期 0 刷屏的默认信号组合）
 */
export function backtestWatchSignalsOver60Days({
  datasets = [], // [{ fund, points: [{date, nav}], regime: 'choppy'|'trend'|'crash_rebound' }]
  enabledSignals = DEFAULT_ENABLED_TECH_SIGNALS,
  hysteresisPct = DEFAULT_WATCH_CONFIG.hysteresisPct,
  cooldownHours = DEFAULT_WATCH_CONFIG.cooldownHours,
} = {}) {
  let totalTriggers = 0;
  let choppyTriggers = 0;
  let trendTriggers = 0;
  let directionalWins = 0;
  let evaluatedCount = 0;
  const perSignalStats = {};

  for (const ds of datasets) {
    const pts = ds.points || [];
    if (pts.length < 35) continue;
    let stateMap = {};
    // 从第 30 天开始逐日回放最近 60 个交易日
    const startIdx = Math.max(30, pts.length - 60);

    for (let i = startIdx; i < pts.length; i++) {
      const slice = pts.slice(0, i + 1);
      const prevNav = pts[i - 1]?.nav || pts[i].nav;
      const dayChg = prevNav > 0 ? ((pts[i].nav - prevNav) / prevNav) * 100 : 0;
      const dayMs = Date.parse(`${pts[i].date}T14:30:00+08:00`) || Date.now() + i * 86400000;

      const { triggered, nextStateMap } = stepTechnicalEdgeMachine({
        fund: ds.fund,
        series: slice,
        liveChangePct: dayChg,
        enabledSignals,
        prevStateMap: stateMap,
        nowMs: dayMs,
        hysteresisPct,
        cooldownHours,
      });
      stateMap = nextStateMap;

      for (const sig of triggered) {
        totalTriggers++;
        if (ds.regime === 'choppy') choppyTriggers++;
        else trendTriggers++;

        if (!perSignalStats[sig.signalId]) {
          perSignalStats[sig.signalId] = { total: 0, choppy: 0, wins: 0, evaluated: 0 };
        }
        perSignalStats[sig.signalId].total++;
        if (ds.regime === 'choppy') perSignalStats[sig.signalId].choppy++;

        // 5 日前瞻方向检验
        const futureIdx = Math.min(pts.length - 1, i + 5);
        if (futureIdx > i) {
          const fwdRet = (pts[futureIdx].nav - pts[i].nav) / pts[i].nav;
          const isWin = sig.direction === 'bullish' ? fwdRet > 0.004 : fwdRet < -0.004;
          evaluatedCount++;
          perSignalStats[sig.signalId].evaluated++;
          if (isWin) {
            directionalWins++;
            perSignalStats[sig.signalId].wins++;
          }
        }
      }
    }
  }

  const winRatePct = evaluatedCount > 0 ? Number(((directionalWins / evaluatedCount) * 100).toFixed(1)) : 0;
  // 信噪比得分：胜率 × 趋势覆盖权重 - 震荡期刷屏惩罚
  const snrScore = Number(
    (winRatePct * (trendTriggers > 0 ? 1 : 0) - choppyTriggers * 18).toFixed(2)
  );

  return {
    enabledSignals,
    hysteresisPct,
    cooldownHours,
    totalTriggers,
    choppyTriggers,
    trendTriggers,
    directionalWins,
    evaluatedCount,
    winRatePct,
    snrScore,
    perSignalStats,
  };
}
