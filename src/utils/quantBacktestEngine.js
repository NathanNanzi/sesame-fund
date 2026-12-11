/**
 * quantBacktestEngine — 中国公募基金确定性量化策略 DSL 校验、回测与实盘信号引擎（纯函数，0 UI 依赖）
 *
 * 硬核公募风控不变量：
 * 1. 严禁任意代码 eval：所有 AI 生成策略必须编译为严格 Schema 校验的 QuantStrategyDSL。
 * 2. 严格零前视偏差（Zero Look-ahead Bias）：T 日收盘后仅用 [0..T] 历史计算信号，统一在 T+1 交易日净值成交。
 * 3. 中国公募真实摩擦：外扣申购费、FIFO 份额批次追踪、持有 < 7 自然日强制 1.50% 惩罚性赎回费（或锁定期拦截计数）。
 * 4. 双重硬基准 + 样本内外切分：同屏对比「期初买入持有」与「等额固定周定投」，并独立输出前 70% 样本内 / 后 30% 样本外盲测表现。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_QUANT_DSL = {
  schemaVersion: '1.0',
  name: '均线回撤分批低吸 + 满7天阶梯止盈',
  description: '跌破20日均线或单日急跌时分批加仓，盈利达标且持有满7自然日后分批落袋。',
  fundCode: '',
  fundName: '',
  lookbackDays: 365,
  initialCash: 100000,
  initialPositionPct: 30,
  buyRules: {
    maPeriod: 20,
    maBelowPct: -2.0,
    dailyDropTriggerPct: -1.5,
    drawdownFromPeakPct: 0,
    buyAmount: 5000,
    cooldownDays: 3,
    mode: 'any', // 'any' 任一条件满足 | 'all' 全部启用条件同时满足
  },
  sellRules: {
    takeProfitPct: 12,
    trailingDrawdownPct: 0,
    stopLossPct: 0,
    sellSharePct: 35,
    cooldownDays: 3,
    respectSevenDayRule: true,
  },
  fees: {
    buyFeeRate: 0.0015,
    normalSellFeeRate: 0.005,
    shortTermPenaltyRate: 0.015,
  },
};

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * 校验并规范化 QuantStrategyDSL，确保绝无非法参数或越界仓位
 */
export function normalizeStrategyDSL(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const b = src.buyRules && typeof src.buyRules === 'object' ? src.buyRules : {};
  const s = src.sellRules && typeof src.sellRules === 'object' ? src.sellRules : {};
  const f = src.fees && typeof src.fees === 'object' ? src.fees : {};

  const maPeriod = Math.round(clampNum(b.maPeriod, 5, 120, DEFAULT_QUANT_DSL.buyRules.maPeriod));
  // 容忍用户/LLM 传正数或负数表示「低于均线 X%」「单日跌超 X%」「回撤超 X%」
  const rawMaBelow = Number(b.maBelowPct);
  const maBelowPct = Number.isFinite(rawMaBelow)
    ? rawMaBelow === 0
      ? 0
      : -Math.abs(clampNum(rawMaBelow, -30, 30, 0))
    : DEFAULT_QUANT_DSL.buyRules.maBelowPct;

  const rawDrop = Number(b.dailyDropTriggerPct);
  const dailyDropTriggerPct = Number.isFinite(rawDrop)
    ? rawDrop === 0
      ? 0
      : -Math.abs(clampNum(rawDrop, -15, 15, 0))
    : DEFAULT_QUANT_DSL.buyRules.dailyDropTriggerPct;

  const rawDd = Number(b.drawdownFromPeakPct);
  const drawdownFromPeakPct = Number.isFinite(rawDd)
    ? rawDd === 0
      ? 0
      : -Math.abs(clampNum(rawDd, -60, 60, 0))
    : DEFAULT_QUANT_DSL.buyRules.drawdownFromPeakPct;

  const rawStop = Number(s.stopLossPct);
  const stopLossPct = Number.isFinite(rawStop)
    ? rawStop === 0
      ? 0
      : -Math.abs(clampNum(rawStop, -50, 50, 0))
    : 0;

  return {
    schemaVersion: '1.0',
    name: String(src.name || DEFAULT_QUANT_DSL.name).trim().slice(0, 48),
    description: String(src.description || DEFAULT_QUANT_DSL.description).trim().slice(0, 200),
    fundCode: String(src.fundCode || '').trim(),
    fundName: String(src.fundName || '').trim(),
    lookbackDays: Math.round(clampNum(src.lookbackDays, 60, 1200, 365)),
    initialCash: Math.round(clampNum(src.initialCash, 1000, 10000000, 100000)),
    initialPositionPct: clampNum(src.initialPositionPct, 0, 100, 30),
    buyRules: {
      maPeriod,
      maBelowPct,
      dailyDropTriggerPct,
      drawdownFromPeakPct,
      buyAmount: Math.round(clampNum(b.buyAmount, 100, 5000000, 5000)),
      cooldownDays: Math.round(clampNum(b.cooldownDays, 1, 60, 3)),
      mode: b.mode === 'all' ? 'all' : 'any',
    },
    sellRules: {
      takeProfitPct: clampNum(s.takeProfitPct, 0, 200, 12),
      trailingDrawdownPct: clampNum(s.trailingDrawdownPct, 0, 50, 0),
      stopLossPct,
      sellSharePct: clampNum(s.sellSharePct, 5, 100, 35),
      cooldownDays: Math.round(clampNum(s.cooldownDays, 1, 60, 3)),
      respectSevenDayRule: s.respectSevenDayRule !== false,
    },
    fees: {
      buyFeeRate: clampNum(f.buyFeeRate, 0, 0.02, 0.0015),
      normalSellFeeRate: clampNum(f.normalSellFeeRate, 0, 0.02, 0.005),
      shortTermPenaltyRate: clampNum(f.shortTermPenaltyRate, 0.015, 0.02, 0.015),
    },
  };
}

export function validateStrategyDSL(dsl) {
  const errors = [];
  const norm = normalizeStrategyDSL(dsl);
  const { buyRules, sellRules } = norm;
  const hasAnyBuyTrigger =
    buyRules.maBelowPct < 0 || buyRules.dailyDropTriggerPct < 0 || buyRules.drawdownFromPeakPct < 0;
  const hasAnySellTrigger =
    sellRules.takeProfitPct > 0 || sellRules.trailingDrawdownPct > 0 || sellRules.stopLossPct < 0;

  if (!hasAnyBuyTrigger && norm.initialPositionPct <= 0) {
    errors.push('至少需要设置一项买入触发条件或非零初始底仓比例');
  }
  if (!hasAnySellTrigger && !hasAnyBuyTrigger) {
    errors.push('策略未配置任何买入或卖出信号条件');
  }
  return { valid: errors.length === 0, errors, dsl: norm };
}

function calendarDaysBetween(d1Str, d2Str) {
  const t1 = Date.parse(`${String(d1Str).slice(0, 10)}T00:00:00Z`);
  const t2 = Date.parse(`${String(d2Str).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.floor((t2 - t1) / DAY_MS);
}

function computeCurveStats(equityCurve, initialCash, tradeStats) {
  const n = equityCurve.length;
  if (n < 2 || initialCash <= 0) {
    return {
      totalReturnPct: 0,
      annualizedReturnPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      calmarRatio: 0,
      ...tradeStats,
    };
  }

  const finalEq = equityCurve[n - 1];
  const totalReturn = (finalEq - initialCash) / initialCash;
  const years = Math.max(1 / 252, (n - 1) / 242);
  const annualized = Math.pow(Math.max(0.01, 1 + totalReturn), 1 / years) - 1;

  let peak = equityCurve[0];
  let maxDd = 0;
  const dailyRets = [];
  for (let i = 0; i < n; i++) {
    const eq = equityCurve[i];
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? (eq - peak) / peak : 0;
    if (dd < maxDd) maxDd = dd;
    if (i > 0 && equityCurve[i - 1] > 0) {
      dailyRets.push((eq - equityCurve[i - 1]) / equityCurve[i - 1]);
    }
  }

  const meanRet =
    dailyRets.length > 0 ? dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length : 0;
  const variance =
    dailyRets.length > 1
      ? dailyRets.reduce((sum, r) => sum + (r - meanRet) ** 2, 0) / (dailyRets.length - 1)
      : 0;
  const stdDaily = Math.sqrt(variance);
  const rfDaily = 0.02 / 242;
  const sharpe = stdDaily > 1e-8 ? ((meanRet - rfDaily) / stdDaily) * Math.sqrt(242) : 0;
  const maxDdAbs = Math.abs(maxDd);
  const calmar = maxDdAbs > 1e-4 ? annualized / maxDdAbs : annualized > 0 ? 5 : 0;

  return {
    totalReturnPct: Number((totalReturn * 100).toFixed(2)),
    annualizedReturnPct: Number((annualized * 100).toFixed(2)),
    maxDrawdownPct: Number((maxDd * 100).toFixed(2)), // 负值，如 -12.35
    sharpeRatio: Number(sharpe.toFixed(2)),
    calmarRatio: Number(calmar.toFixed(2)),
    ...tradeStats,
  };
}

/**
 * 内部单区间撮合核心（保证绝对零前视偏差：第 t 日收盘信号仅在 t+1 日净值成交）
 */
function simulateWindow(series, dsl) {
  const n = series.length;
  const { buyRules, sellRules, fees, initialCash, initialPositionPct } = dsl;

  let cash = initialCash;
  const lots = []; // FIFO: [{ shares, costNav, buyDate }]
  let lastBuyIdx = -999;
  let lastSellIdx = -999;
  let holdingPeakReturn = -Infinity;

  let totalFees = 0;
  let buyCount = 0;
  let sellCount = 0;
  let winSellCount = 0;
  let sevenDayBlockedCount = 0;
  const trades = [];

  // 辅助：初始底仓（第 0 天建仓）
  if (initialPositionPct > 0 && n > 0) {
    const initAmt = Number(((initialCash * initialPositionPct) / 100).toFixed(2));
    if (initAmt > 0 && series[0].nav > 0) {
      const fee = Number(((initAmt / (1 + fees.buyFeeRate)) * fees.buyFeeRate).toFixed(2));
      const net = initAmt - fee;
      const sh = net / series[0].nav;
      cash -= initAmt;
      totalFees += fee;
      lots.push({ shares: sh, costNav: initAmt / sh, buyDate: series[0].date });
      buyCount++;
      lastBuyIdx = 0;
      trades.push({
        signalDate: series[0].date,
        execDate: series[0].date,
        type: 'buy',
        nav: series[0].nav,
        amount: initAmt,
        shares: Number(sh.toFixed(2)),
        fee,
        reason: `初始底仓 ${initialPositionPct}%`,
      });
    }
  }

  // 待执行的 T+1 委托（由第 t 日收盘信号挂单，第 t+1 日按 nav[t+1] 成交）
  let pendingOrder = null;

  const equityCurve = [];
  let rollingPeakNav = series[0]?.nav || 1;

  for (let t = 0; t < n; t++) {
    const bar = series[t];
    const nav = bar.nav;

    // 1) 先在当日按当日净值撮合前一日收盘触发的 T+1 挂单（严格杜绝前视偏差）
    if (pendingOrder && nav > 0) {
      if (pendingOrder.type === 'buy') {
        const invest = Math.min(cash, pendingOrder.amount);
        if (invest >= 10) {
          const fee = Number(((invest / (1 + fees.buyFeeRate)) * fees.buyFeeRate).toFixed(2));
          const net = invest - fee;
          const sh = net / nav;
          cash -= invest;
          totalFees += fee;
          lots.push({ shares: sh, costNav: invest / sh, buyDate: bar.date });
          buyCount++;
          lastBuyIdx = t;
          trades.push({
            signalDate: pendingOrder.signalDate,
            execDate: bar.date,
            type: 'buy',
            nav,
            amount: Number(invest.toFixed(2)),
            shares: Number(sh.toFixed(2)),
            fee,
            reason: pendingOrder.reason,
          });
        }
      } else if (pendingOrder.type === 'sell') {
        const totalSharesNow = lots.reduce((s, l) => s + l.shares, 0);
        let targetSellShares = totalSharesNow * (sellRules.sellSharePct / 100);
        let soldShares = 0;
        let soldGross = 0;
        let soldCost = 0;
        let sellFee = 0;
        let blockedThisOrder = false;

        for (let li = 0; li < lots.length && targetSellShares > 1e-6; li++) {
          const lot = lots[li];
          if (lot.shares <= 1e-6) continue;
          const daysHeld = calendarDaysBetween(lot.buyDate, bar.date);
          if (daysHeld < 7 && sellRules.respectSevenDayRule) {
            blockedThisOrder = true;
            continue;
          }
          const take = Math.min(lot.shares, targetSellShares);
          const rate = daysHeld < 7 ? fees.shortTermPenaltyRate : fees.normalSellFeeRate;
          const gross = take * nav;
          const fee = gross * rate;
          lot.shares -= take;
          targetSellShares -= take;
          soldShares += take;
          soldGross += gross;
          soldCost += take * lot.costNav;
          sellFee += fee;
        }

        // 清理已卖空批次
        for (let li = lots.length - 1; li >= 0; li--) {
          if (lots[li].shares <= 1e-6) lots.splice(li, 1);
        }

        if (blockedThisOrder && soldShares <= 1e-6) {
          sevenDayBlockedCount++;
        } else if (soldShares > 1e-6) {
          if (blockedThisOrder) sevenDayBlockedCount++;
          const netProceeds = soldGross - sellFee;
          cash += netProceeds;
          totalFees += sellFee;
          sellCount++;
          if (netProceeds > soldCost) winSellCount++;
          lastSellIdx = t;
          if (lots.length === 0) holdingPeakReturn = -Infinity;
          trades.push({
            signalDate: pendingOrder.signalDate,
            execDate: bar.date,
            type: 'sell',
            nav,
            amount: Number(netProceeds.toFixed(2)),
            shares: Number(soldShares.toFixed(2)),
            fee: Number(sellFee.toFixed(2)),
            pnl: Number((netProceeds - soldCost).toFixed(2)),
            reason: pendingOrder.reason,
          });
        }
      }
      pendingOrder = null;
    }

    // 2) 记录当日收盘总权益（仅使用 [0..t] 数据）
    const totalShares = lots.reduce((s, l) => s + l.shares, 0);
    const totalCost = lots.reduce((s, l) => s + l.shares * l.costNav, 0);
    const marketVal = totalShares * nav;
    const equity = cash + marketVal;
    equityCurve.push(equity);

    // 3) 若还有下一交易日，严格只用 [0..t] 收盘数据生成明日 T+1 信号
    if (t >= n - 1) continue;

    if (nav > rollingPeakNav) rollingPeakNav = nav;
    const prevNav = t > 0 ? series[t - 1].nav : nav;
    const dailyRetPct = prevNav > 0 ? ((nav - prevNav) / prevNav) * 100 : 0;

    let maVal = nav;
    if (t + 1 >= buyRules.maPeriod) {
      let sum = 0;
      for (let k = t - buyRules.maPeriod + 1; k <= t; k++) sum += series[k].nav;
      maVal = sum / buyRules.maPeriod;
    }
    const maDevPct = maVal > 0 ? ((nav - maVal) / maVal) * 100 : 0;
    const peakDdPct = rollingPeakNav > 0 ? ((nav - rollingPeakNav) / rollingPeakNav) * 100 : 0;
    const holdingRetPct = totalCost > 0 ? ((marketVal - totalCost) / totalCost) * 100 : 0;
    if (totalShares > 1e-6 && holdingRetPct > holdingPeakReturn) {
      holdingPeakReturn = holdingRetPct;
    }

    // 先检查卖出/止盈/止损信号
    if (totalShares > 1e-6 && t - lastSellIdx >= sellRules.cooldownDays) {
      let sellReason = '';
      if (sellRules.takeProfitPct > 0 && holdingRetPct >= sellRules.takeProfitPct) {
        sellReason = `收益率 ${holdingRetPct.toFixed(1)}% 达止盈线 +${sellRules.takeProfitPct}%`;
      } else if (
        sellRules.trailingDrawdownPct > 0 &&
        holdingPeakReturn > 4 &&
        holdingPeakReturn - holdingRetPct >= sellRules.trailingDrawdownPct
      ) {
        sellReason = `收益自高点回撤 ${(holdingPeakReturn - holdingRetPct).toFixed(1)}% 触发移动止盈`;
      } else if (sellRules.stopLossPct < 0 && holdingRetPct <= sellRules.stopLossPct) {
        sellReason = `收益率 ${holdingRetPct.toFixed(1)}% 触发止损线 ${sellRules.stopLossPct}%`;
      }

      if (sellReason) {
        pendingOrder = { type: 'sell', signalDate: bar.date, reason: sellReason };
        continue;
      }
    }

    // 再检查买入信号
    if (cash >= Math.min(100, buyRules.buyAmount) && t - lastBuyIdx >= buyRules.cooldownDays) {
      const checks = [];
      const reasons = [];

      if (buyRules.maBelowPct < 0 && t + 1 >= buyRules.maPeriod) {
        const hit = maDevPct <= buyRules.maBelowPct;
        checks.push(hit);
        if (hit) reasons.push(`偏离 MA${buyRules.maPeriod} ${maDevPct.toFixed(1)}%`);
      }
      if (buyRules.dailyDropTriggerPct < 0 && t > 0) {
        const hit = dailyRetPct <= buyRules.dailyDropTriggerPct;
        checks.push(hit);
        if (hit) reasons.push(`单日跌幅 ${dailyRetPct.toFixed(2)}%`);
      }
      if (buyRules.drawdownFromPeakPct < 0) {
        const hit = peakDdPct <= buyRules.drawdownFromPeakPct;
        checks.push(hit);
        if (hit) reasons.push(`自高点回撤 ${peakDdPct.toFixed(1)}%`);
      }

      const buyTriggered =
        checks.length > 0 && (buyRules.mode === 'all' ? checks.every(Boolean) : checks.some(Boolean));

      if (buyTriggered) {
        pendingOrder = {
          type: 'buy',
          signalDate: bar.date,
          amount: buyRules.buyAmount,
          reason: reasons.join(' + '),
        };
      }
    }
  }

  const winRatePct = sellCount > 0 ? Number(((winSellCount / sellCount) * 100).toFixed(1)) : 0;
  const stats = computeCurveStats(equityCurve, initialCash, {
    tradeCount: buyCount + sellCount,
    buyCount,
    sellCount,
    winRatePct,
    totalFees: Number(totalFees.toFixed(2)),
    sevenDayBlockedCount,
    finalEquity: Number((equityCurve[n - 1] || initialCash).toFixed(2)),
  });

  const pctCurve = equityCurve.map((eq) =>
    Number((((eq - initialCash) / initialCash) * 100).toFixed(2))
  );

  return { stats, equityCurve, pctCurve, trades };
}

/**
 * 硬基准 1：期初一次性买入持有（Buy & Hold）
 */
function simulateBuyAndHold(series, initialCash, buyFeeRate) {
  if (!series.length || series[0].nav <= 0) return { stats: computeCurveStats([], initialCash, {}), pctCurve: [] };
  const fee = (initialCash / (1 + buyFeeRate)) * buyFeeRate;
  const shares = (initialCash - fee) / series[0].nav;
  const eq = series.map((b) => shares * b.nav);
  return {
    stats: computeCurveStats(eq, initialCash, { totalFees: Number(fee.toFixed(2)) }),
    pctCurve: eq.map((v) => Number((((v - initialCash) / initialCash) * 100).toFixed(2))),
  };
}

/**
 * 硬基准 2：等额固定周定投（每 5 个交易日投入等额资金，资金用完后持有）
 */
function simulateWeeklyDca(series, initialCash, buyFeeRate) {
  const n = series.length;
  if (n < 2) return { stats: computeCurveStats([], initialCash, {}), pctCurve: [] };
  const periods = Math.max(1, Math.ceil(n / 5));
  const perInstallment = initialCash / periods;
  let cash = initialCash;
  let shares = 0;
  let totalFees = 0;
  const eq = [];

  for (let i = 0; i < n; i++) {
    if (i % 5 === 0 && cash > 1 && series[i].nav > 0) {
      const amt = Math.min(cash, perInstallment);
      const fee = (amt / (1 + buyFeeRate)) * buyFeeRate;
      shares += (amt - fee) / series[i].nav;
      cash -= amt;
      totalFees += fee;
    }
    eq.push(cash + shares * series[i].nav);
  }
  return {
    stats: computeCurveStats(eq, initialCash, { totalFees: Number(totalFees.toFixed(2)) }),
    pctCurve: eq.map((v) => Number((((v - initialCash) / initialCash) * 100).toFixed(2))),
  };
}

function downsampleTriplet(dates, a, b, c, maxPts = 72) {
  const n = dates.length;
  if (n <= maxPts) return { labels: dates, strategyPct: a, buyHoldPct: b, weeklyDcaPct: c };
  const step = (n - 1) / (maxPts - 1);
  const labels = [];
  const strategyPct = [];
  const buyHoldPct = [];
  const weeklyDcaPct = [];
  for (let i = 0; i < maxPts; i++) {
    const idx = Math.min(n - 1, Math.round(i * step));
    labels.push(dates[idx]);
    strategyPct.push(a[idx]);
    buyHoldPct.push(b[idx]);
    weeklyDcaPct.push(c[idx]);
  }
  return { labels, strategyPct, buyHoldPct, weeklyDcaPct };
}

/**
 * 执行完整公募基金量化回测（全区间 + 70%/30% 样本内外盲测 + 双基准对照）
 * @param {Array<{date: string, nav: number}>} rawHistory - 严格按日期升序的复权净值序列
 * @param {Object} rawDsl - QuantStrategyDSL
 */
export function runQuantBacktest(rawHistory = [], rawDsl = {}) {
  const validation = validateStrategyDSL(rawDsl);
  if (!validation.valid) {
    return { ok: false, error: validation.errors.join('；'), dsl: validation.dsl };
  }
  const dsl = validation.dsl;

  // 清洗并按日期严格升序去重
  const dedupMap = new Map();
  for (const pt of rawHistory) {
    if (!pt || !pt.date || !(Number(pt.nav) > 0)) continue;
    dedupMap.set(String(pt.date).slice(0, 10), Number(pt.nav));
  }
  const fullSorted = Array.from(dedupMap.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, nav]) => ({ date, nav }));

  if (fullSorted.length < 30) {
    return {
      ok: false,
      error: `历史复权净值点数不足（当前仅 ${fullSorted.length} 个交易日，至少需 30 个交易日）`,
      dsl,
    };
  }

  // 按 lookbackDays 截取回测窗口（1年约 242 交易日）
  const maxBars = Math.max(30, Math.round((dsl.lookbackDays / 365) * 245));
  const series = fullSorted.slice(-maxBars);

  const mainRes = simulateWindow(series, dsl);
  const bhRes = simulateBuyAndHold(series, dsl.initialCash, dsl.fees.buyFeeRate);
  const dcaRes = simulateWeeklyDca(series, dsl.initialCash, dsl.fees.buyFeeRate);

  // 样本内前 70% / 样本外后 30% 独立盲测（防过拟合）
  const splitIdx = Math.max(20, Math.floor(series.length * 0.7));
  const inSampleSeries = series.slice(0, splitIdx);
  const outSampleSeries = series.slice(splitIdx);
  const inSample =
    inSampleSeries.length >= 20 ? simulateWindow(inSampleSeries, dsl).stats : null;
  const outSample =
    outSampleSeries.length >= 15 ? simulateWindow(outSampleSeries, dsl).stats : null;

  const dates = series.map((s) => s.date);
  const curve = downsampleTriplet(dates, mainRes.pctCurve, bhRes.pctCurve, dcaRes.pctCurve, 72);

  const excessVsBuyHoldPct = Number(
    (mainRes.stats.totalReturnPct - bhRes.stats.totalReturnPct).toFixed(2)
  );
  const excessVsDcaPct = Number(
    (mainRes.stats.totalReturnPct - dcaRes.stats.totalReturnPct).toFixed(2)
  );

  return {
    ok: true,
    dsl,
    dateRange: {
      start: series[0].date,
      end: series[series.length - 1].date,
      tradingDays: series.length,
    },
    metrics: {
      ...mainRes.stats,
      excessVsBuyHoldPct,
      excessVsDcaPct,
    },
    benchmarks: {
      buyHold: bhRes.stats,
      weeklyDca: dcaRes.stats,
    },
    splitValidation: {
      inSample: inSample
        ? {
            range: `${inSampleSeries[0].date} ~ ${inSampleSeries[inSampleSeries.length - 1].date}`,
            totalReturnPct: inSample.totalReturnPct,
            maxDrawdownPct: inSample.maxDrawdownPct,
            sharpeRatio: inSample.sharpeRatio,
          }
        : null,
      outSample: outSample
        ? {
            range: `${outSampleSeries[0].date} ~ ${outSampleSeries[outSampleSeries.length - 1].date}`,
            totalReturnPct: outSample.totalReturnPct,
            maxDrawdownPct: outSample.maxDrawdownPct,
            sharpeRatio: outSample.sharpeRatio,
          }
        : null,
    },
    curve,
    recentTrades: mainRes.trades.slice(-10),
    allTrades: mainRes.trades,
  };
}

/**
 * 对比两次回测结果的关键指标变化（支持智囊多轮对话调参 Diff）
 */
export function diffBacktestResults(prevResult, nextResult) {
  if (!prevResult?.ok || !nextResult?.ok) return null;
  const p = prevResult.metrics;
  const n = nextResult.metrics;
  return {
    returnDeltaPct: Number((n.totalReturnPct - p.totalReturnPct).toFixed(2)),
    drawdownDeltaPct: Number((n.maxDrawdownPct - p.maxDrawdownPct).toFixed(2)), // 正值表示回撤变浅（更好）
    sharpeDelta: Number((n.sharpeRatio - p.sharpeRatio).toFixed(2)),
    feeDelta: Number((n.totalFees - p.totalFees).toFixed(2)),
  };
}

/**
 * 实盘每日信号评估（策略反哺软件：用同一套确定性 DSL 实时算出今日信号状态）
 */
export function evaluateStrategyDailySignal({
  dsl: rawDsl,
  history = [],
  liveNav = null,
  liveChangePct = null,
  position = null,
  avgHoldingDays = 999,
}) {
  const dsl = normalizeStrategyDSL(rawDsl);
  const { buyRules, sellRules } = dsl;
  const cleanHist = (history || []).filter((h) => Number(h?.nav) > 0);
  const lastNav = Number(liveNav) > 0 ? Number(liveNav) : cleanHist[cleanHist.length - 1]?.nav || 0;
  if (lastNav <= 0) {
    return { signal: 'hold', label: '等待净值', reason: '缺少有效净值数据', suggestedAmount: 0 };
  }

  const prevNav = cleanHist.length >= 2 ? cleanHist[cleanHist.length - 1].nav : lastNav;
  const todayChangePct =
    typeof liveChangePct === 'number' && Number.isFinite(liveChangePct)
      ? liveChangePct
      : prevNav > 0
        ? ((lastNav - prevNav) / prevNav) * 100
        : 0;

  const maSlice = cleanHist.slice(-Math.max(1, buyRules.maPeriod - 1)).map((x) => x.nav);
  maSlice.push(lastNav);
  const maVal = maSlice.reduce((a, b) => a + b, 0) / maSlice.length;
  const maDevPct = maVal > 0 ? ((lastNav - maVal) / maVal) * 100 : 0;

  const peakNav = Math.max(lastNav, ...cleanHist.slice(-120).map((x) => x.nav));
  const ddPct = peakNav > 0 ? ((lastNav - peakNav) / peakNav) * 100 : 0;

  const holdingRetPct = Number(position?.holdingProfitRate) || 0;
  const hasShares = (Number(position?.totalShares) || 0) > 0;

  // 1) 优先检查卖出/止盈/止损信号
  if (hasShares) {
    let sellReason = '';
    if (sellRules.takeProfitPct > 0 && holdingRetPct >= sellRules.takeProfitPct) {
      sellReason = `持有收益 +${holdingRetPct.toFixed(2)}% 已触及止盈线 +${sellRules.takeProfitPct}%`;
    } else if (sellRules.stopLossPct < 0 && holdingRetPct <= sellRules.stopLossPct) {
      sellReason = `持有收益 ${holdingRetPct.toFixed(2)}% 已触及止损线 ${sellRules.stopLossPct}%`;
    }
    if (sellReason) {
      if (avgHoldingDays < 7 && sellRules.respectSevenDayRule) {
        return {
          signal: 'blocked_7d',
          label: '7天锁定拦截',
          reason: `${sellReason}，但当前仅持有 ${avgHoldingDays} 天（未满 7 天将扣 1.5% 惩罚费），策略已自动拦截`,
          suggestedAmount: 0,
        };
      }
      const estSellAmt = Math.round(((position.currentValue || 0) * sellRules.sellSharePct) / 100);
      return {
        signal: 'sell',
        label: '触发止盈/减仓',
        reason: `${sellReason}，建议 15:00 前分批减仓 ${sellRules.sellSharePct}%（约 ¥${estSellAmt}）`,
        suggestedAmount: estSellAmt,
      };
    }
  }

  // 2) 检查买入信号
  const checks = [];
  const reasons = [];
  if (buyRules.maBelowPct < 0 && maSlice.length >= Math.min(5, buyRules.maPeriod)) {
    const hit = maDevPct <= buyRules.maBelowPct;
    checks.push(hit);
    if (hit) reasons.push(`低于 MA${buyRules.maPeriod} ${Math.abs(maDevPct).toFixed(2)}%`);
  }
  if (buyRules.dailyDropTriggerPct < 0) {
    const hit = todayChangePct <= buyRules.dailyDropTriggerPct;
    checks.push(hit);
    if (hit) reasons.push(`今日跌幅 ${todayChangePct.toFixed(2)}%`);
  }
  if (buyRules.drawdownFromPeakPct < 0) {
    const hit = ddPct <= buyRules.drawdownFromPeakPct;
    checks.push(hit);
    if (hit) reasons.push(`自阶段高点回撤 ${Math.abs(ddPct).toFixed(1)}%`);
  }

  const buyHit =
    checks.length > 0 && (buyRules.mode === 'all' ? checks.every(Boolean) : checks.some(Boolean));
  if (buyHit) {
    return {
      signal: 'buy',
      label: '触发加仓信号',
      reason: `满足${reasons.join(' 且 ')}，建议 15:00 前加仓 ¥${buyRules.buyAmount}`,
      suggestedAmount: buyRules.buyAmount,
    };
  }

  return {
    signal: 'hold',
    label: '今日观望',
    reason: `当前偏离 MA${buyRules.maPeriod} ${maDevPct >= 0 ? '+' : ''}${maDevPct.toFixed(2)}%，今日 ${todayChangePct >= 0 ? '+' : ''}${todayChangePct.toFixed(2)}%，未触及加减仓阈值`,
    suggestedAmount: 0,
  };
}
