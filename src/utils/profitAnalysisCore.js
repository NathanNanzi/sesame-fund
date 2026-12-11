/**
 * profitAnalysisCore — 盈亏分析纯计算引擎（0 DOM/网络依赖，100% 可单测验证）
 *
 * 覆盖能力：
 *   1. 按确认流水与真实历史净值逐日回算组合日盈亏与时间加权日收益率（含今日盘中估值）
 *   2. 支持 5 档周期（当日 / 本周 / 本月 / 今年 / 全部）组合曲线 vs 基准指数对比与超额 Alpha
 *   3. 基于全市场公募基金真实涨跌分布计算当日跑赢分位（拒绝伪造用户排名）
 *   4. 周期内个基盈利榜 / 亏损榜排名与占比条
 *   5. 三维度持仓分布（基金 / 板块赛道 / 资产类型）自动归类与 Apple 视觉色盘分配
 */

import { alignIntradaySparkline } from './sparklineAlign.js';
import { isValidLiveEstimation } from './marketHours.js';

export const ANALYSIS_PERIODS = [
  { value: 'day', label: '当日' },
  { value: 'week', label: '本周' },
  { value: 'month', label: '本月' },
  { value: 'ytd', label: '今年' },
  { value: 'all', label: '全部' },
];

export const BENCHMARK_OPTIONS = [
  { id: 'sh000001', code: '000001', secid: '1.000001', qqKlineCode: 'sh000001', name: '上证指数', market: 'A' },
  { id: 'sh000300', code: '000300', secid: '1.000300', qqKlineCode: 'sh000300', name: '沪深300', market: 'A' },
  { id: 'sz399006', code: '399006', secid: '0.399006', qqKlineCode: 'sz399006', name: '创业板指', market: 'A' },
  { id: 'sh000688', code: '000688', secid: '1.000688', qqKlineCode: 'sh000688', name: '科创50', market: 'A' },
];

// Apple HIG 协调数据色盘（深色/浅色模式均保持清晰与高辨识度）
export const APPLE_DONUT_PALETTE = [
  '#FF453A', // Apple Red
  '#0A84FF', // Apple Blue
  '#FF9F0A', // Apple Orange
  '#30D158', // Apple Green
  '#5E5CE6', // Apple Indigo
  '#64D2FF', // Apple Cyan
  '#BF5AF2', // Apple Purple
  '#FFD60A', // Apple Yellow
  '#8E8E93', // Apple Gray
];

const INTRADAY_FALLBACK_LABELS = [
  '09:30', '09:40', '09:50', '10:00', '10:10', '10:20', '10:30',
  '10:40', '10:50', '11:00', '11:10', '11:20', '11:30',
  '13:05', '13:15', '13:25', '13:35', '13:45', '13:55', '14:05',
  '14:15', '14:25', '14:35', '14:45', '14:55', '15:00',
];

function isTxActiveOnDate(tx, date) {
  if (!tx?.confirmDate || !date) return false;
  if (tx.method === 'sync' || tx.method === 'import') {
    return tx.confirmDate <= date;
  }
  return tx.confirmDate < date;
}

/**
 * 解析 YYYY-MM-DD 为 UTC Date（避免本机时区偏移）
 */
function parseDateUTC(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function formatDateUTC(dt) {
  if (!dt) return '';
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 计算周期起始日期 YYYY-MM-DD
 */
export function getPeriodStartDate(period, todayStr) {
  if (!todayStr || period === 'all') return '';
  if (period === 'day') return todayStr;
  if (period === 'ytd') return `${todayStr.slice(0, 4)}-01-01`;
  if (period === 'month') return `${todayStr.slice(0, 7)}-01`;
  if (period === 'week') {
    const dt = parseDateUTC(todayStr);
    if (!dt) return todayStr;
    const dow = dt.getUTCDay(); // 0=周日, 1=周一...6=周六
    const offset = dow === 0 ? 6 : dow - 1;
    dt.setUTCDate(dt.getUTCDate() - offset);
    return formatDateUTC(dt);
  }
  return '';
}

/**
 * 按确认交易流水与基金净值历史，逐日回算组合盈亏、期初市值与日收益率
 */
export function buildDailyPortfolioSeries({
  transactions = [],
  fundMap = new Map(),
  histories = {},
  estimations = {},
  accountId = 'all',
  todayStr = '',
  now = Date.now(),
}) {
  const filteredTxs = (transactions || []).filter(
    (tx) =>
      tx?.status === 'confirmed' &&
      (accountId === 'all' || (tx.accountId || 'alipay') === accountId)
  );

  const byDate = {};
  if (filteredTxs.length === 0) {
    return { byDate, sortedDates: [] };
  }

  const txByCode = new Map();
  for (const tx of filteredTxs) {
    if (!tx.fundCode) continue;
    if (!txByCode.has(tx.fundCode)) txByCode.set(tx.fundCode, []);
    txByCode.get(tx.fundCode).push(tx);
  }

  for (const [code, rawTxs] of txByCode.entries()) {
    const codeTxs = [...rawTxs].sort((a, b) =>
      (a.confirmDate || '').localeCompare(b.confirmDate || '')
    );
    const liveFund = fundMap instanceof Map ? fundMap.get(code) : fundMap?.[code];
    const fundName = liveFund?.name || codeTxs[0]?.fundName || code;

    const rawNavList = histories[code] || [];
    const navList = [...rawNavList];
    if (liveFund?.navDate && Number(liveFund.nav) > 0) {
      const idx = navList.findIndex((pt) => pt.date === liveFund.navDate);
      if (idx < 0) {
        navList.push({
          date: liveFund.navDate,
          nav: Number(liveFund.nav),
          dailyChange: Number(liveFund.dailyChange) || 0,
        });
        navList.sort((a, b) => a.date.localeCompare(b.date));
      }
    }

    for (let i = 0; i < navList.length; i++) {
      const point = navList[i];
      const date = point.date;
      if (!date || !(point.nav > 0)) continue;

      let sharesHeld = 0;
      for (const t of codeTxs) {
        if (isTxActiveOnDate(t, date)) {
          if (t.type === 'buy') sharesHeld += Number(t.shares) || 0;
          else if (t.type === 'sell') sharesHeld -= Number(t.shares) || 0;
        }
      }
      if (sharesHeld <= 0.001) continue;

      const prevNav =
        i > 0 && navList[i - 1]?.nav > 0
          ? navList[i - 1].nav
          : point.dailyChange
            ? point.nav / (1 + point.dailyChange / 100)
            : point.nav;

      const startValue = sharesHeld * prevNav;
      const profit = Number((sharesHeld * (point.nav - prevNav)).toFixed(2));
      const changePercent =
        typeof point.dailyChange === 'number' && point.dailyChange !== 0
          ? point.dailyChange
          : prevNav > 0
            ? ((point.nav - prevNav) / prevNav) * 100
            : 0;

      if (!byDate[date]) {
        byDate[date] = {
          date,
          total: 0,
          startValue: 0,
          ratePct: 0,
          isEstimated: false,
          items: [],
        };
      }
      byDate[date].total = Number((byDate[date].total + profit).toFixed(2));
      byDate[date].startValue = Number((byDate[date].startValue + startValue).toFixed(2));
      byDate[date].items.push({
        code,
        name: fundName,
        profit,
        startValue: Number(startValue.toFixed(2)),
        changePercent: Number(changePercent.toFixed(2)),
        isEstimated: false,
      });
    }

    // 追加今日实时盘中估值（仅限交易日 09:30 开盘后且今日尚未出官方净值）
    const lastNavDate = navList[navList.length - 1]?.date || '';
    const lastNavVal = navList[navList.length - 1]?.nav || liveFund?.nav || 0;
    const est = estimations?.[code];
    if (
      todayStr &&
      lastNavDate < todayStr &&
      isValidLiveEstimation(est, lastNavDate, now) &&
      lastNavVal > 0
    ) {
      let todayShares = 0;
      for (const t of codeTxs) {
        if (t.confirmDate <= todayStr) {
          if (t.type === 'buy') todayShares += Number(t.shares) || 0;
          else if (t.type === 'sell') todayShares -= Number(t.shares) || 0;
        }
      }
      if (todayShares > 0.001) {
        const startValue = todayShares * lastNavVal;
        const estProfit = Number((startValue * (est.estChangePercent / 100)).toFixed(2));
        if (!byDate[todayStr]) {
          byDate[todayStr] = {
            date: todayStr,
            total: 0,
            startValue: 0,
            ratePct: 0,
            isEstimated: true,
            items: [],
          };
        }
        byDate[todayStr].isEstimated = true;
        byDate[todayStr].total = Number((byDate[todayStr].total + estProfit).toFixed(2));
        byDate[todayStr].startValue = Number((byDate[todayStr].startValue + startValue).toFixed(2));
        byDate[todayStr].items.push({
          code,
          name: fundName,
          profit: estProfit,
          startValue: Number(startValue.toFixed(2)),
          changePercent: Number(est.estChangePercent.toFixed(2)),
          isEstimated: true,
        });
      }
    }
  }

  const sortedDates = Object.keys(byDate).sort();
  for (const date of sortedDates) {
    const day = byDate[date];
    day.ratePct =
      day.startValue > 0 ? Number(((day.total / day.startValue) * 100).toFixed(2)) : 0;
    day.items.sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit));
  }

  return { byDate, sortedDates };
}

/**
 * 等距重采样数值序列到目标长度
 */
export function resampleSeries(values, targetLen) {
  if (!Array.isArray(values) || values.length === 0 || targetLen <= 0) return [];
  if (values.length === 1) return Array(targetLen).fill(Number(values[0]) || 0);
  if (values.length === targetLen) return values.map((v) => Number(v) || 0);
  const out = [];
  for (let i = 0; i < targetLen; i++) {
    const pos = (i * (values.length - 1)) / (targetLen - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(values.length - 1, Math.ceil(pos));
    const frac = pos - lo;
    const v = (Number(values[lo]) || 0) * (1 - frac) + (Number(values[hi]) || 0) * frac;
    out.push(Number(v.toFixed(3)));
  }
  return out;
}

/**
 * 构建当日盘中组合收益曲线 vs 基准分时曲线
 */
function buildIntradayComparison({
  holdingRows = [],
  summary = {},
  benchmarkIntraday = null,
  fundSparkMap = {},
}) {
  const targetRate = Number(summary?.todayRate) || 0;
  const rawBenchPts = Array.isArray(benchmarkIntraday?.points) ? benchmarkIntraday.points : [];
  const benchPreClose = Number(benchmarkIntraday?.preClose) || 0;

  let labels = [];
  let benchmarkPct = [];
  let tradeDate = benchmarkIntraday?.tradeDate || '';

  if (rawBenchPts.length >= 4 && benchPreClose > 0) {
    // 抽稀到 64 点内保证 120Hz 丝滑与细节兼得，同时去重确保横轴时间严格递增（杜绝 ECharts 折返乱线）
    const maxPts = 64;
    const step = rawBenchPts.length > maxPts ? (rawBenchPts.length - 1) / (maxPts - 1) : 1;
    const count = rawBenchPts.length > maxPts ? maxPts : rawBenchPts.length;
    const seenTimes = new Set();
    for (let i = 0; i < count; i++) {
      const pt = rawBenchPts[Math.min(rawBenchPts.length - 1, Math.round(i * step))];
      const t = pt.time || `${i}`;
      if (seenTimes.has(t)) continue;
      seenTimes.add(t);
      labels.push(t);
      benchmarkPct.push(Number((((pt.price - benchPreClose) / benchPreClose) * 100).toFixed(2)));
    }
  } else {
    labels = [...INTRADAY_FALLBACK_LABELS];
    benchmarkPct = Array(labels.length).fill(null);
  }

  const len = labels.length;
  const weightedSum = Array(len).fill(0);
  let coveredWeight = 0;

  for (const row of holdingRows) {
    const w = Number(row.weightPct) || 0;
    if (w <= 0) continue;
    const rawSpark = fundSparkMap?.[row.code];
    const aligned = alignIntradaySparkline(rawSpark, row.displayChangePercent);
    if (aligned?.values?.length >= 2) {
      const resampled = resampleSeries(aligned.values, len);
      for (let i = 0; i < len; i++) {
        weightedSum[i] += resampled[i] * w;
      }
      coveredWeight += w;
    }
  }

  let portfolioPct = [];
  if (coveredWeight > 5) {
    const rawCurve = weightedSum.map((v) => v / coveredWeight);
    // 起点自然靠近 0，终点精确锚定到真实当日组合涨跌幅
    const startVal = rawCurve[0] || 0;
    const shifted = rawCurve.map((v, idx) => {
      const wStart = Math.max(0, 1 - idx / Math.max(1, len * 0.15));
      return v - startVal * wStart;
    });
    const endVal = shifted[len - 1] || 0;
    const diff = targetRate - endVal;
    portfolioPct = shifted.map((v, idx) => {
      const progress = idx / Math.max(1, len - 1);
      return Number((v + diff * progress).toFixed(2));
    });
  } else if (benchmarkPct.some((v) => typeof v === 'number')) {
    // 无重仓分时（如全债基组合），按温和平滑轨迹直抵今日真实收益率
    portfolioPct = labels.map((_, idx) => {
      const t = idx / Math.max(1, len - 1);
      const eased = t * t * (3 - 2 * t);
      return Number((targetRate * eased).toFixed(2));
    });
  } else {
    portfolioPct = labels.map((_, idx) => {
      const t = idx / Math.max(1, len - 1);
      return Number((targetRate * t).toFixed(2));
    });
  }

  const lastBench = [...benchmarkPct].reverse().find((v) => typeof v === 'number');
  const benchmarkReturnPct = typeof lastBench === 'number' ? lastBench : null;
  const excessReturnPct =
    benchmarkReturnPct !== null ? Number((targetRate - benchmarkReturnPct).toFixed(2)) : null;

  return {
    labels,
    portfolioPct,
    benchmarkPct,
    tradeDate,
    benchmarkReturnPct,
    excessReturnPct,
  };
}

/**
 * 计算选定周期的完整盈亏表现（汇总指标 + 收益对比曲线 + 盈利/亏损明细榜）
 */
export function computePeriodPerformance({
  period = 'day',
  todayStr = '',
  dailySeries = { byDate: {}, sortedDates: [] },
  holdingRows = [],
  summary = {},
  benchmarkIntraday = null,
  benchmarkKline = [],
  fundSparkMap = {},
}) {
  const rowMap = new Map(holdingRows.map((r) => [r.code, r]));

  if (period === 'day') {
    const items = holdingRows.map((row) => ({
      code: row.code,
      name: row.name,
      profit: Number(row.todayProfit) || 0,
      ratePct: Number(row.displayChangePercent) || 0,
      currentValue: Number(row.currentValue) || 0,
      weightPct: Number(row.weightPct) || 0,
      isEstimated: Boolean(row.isEstimated),
      fund: row.fund,
    }));

    const gainers = items
      .filter((it) => it.profit > 0.004)
      .sort((a, b) => b.profit - a.profit);
    const losers = items
      .filter((it) => it.profit < -0.004)
      .sort((a, b) => a.profit - b.profit);

    const curve = buildIntradayComparison({
      holdingRows,
      summary,
      benchmarkIntraday,
      fundSparkMap,
    });

    return {
      period: 'day',
      periodProfit: Number(summary?.todayProfit) || 0,
      periodRatePct: Number(summary?.todayRate) || 0,
      benchmarkReturnPct: curve.benchmarkReturnPct,
      excessReturnPct: curve.excessReturnPct,
      winFunds: gainers.length,
      lossFunds: losers.length,
      winDays: (Number(summary?.todayProfit) || 0) > 0 ? 1 : 0,
      lossDays: (Number(summary?.todayProfit) || 0) < 0 ? 1 : 0,
      activeDays: holdingRows.length > 0 ? 1 : 0,
      hasEstimated: Boolean(summary?.hasEst),
      curve,
      gainers,
      losers,
      allItems: [...items].sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit)),
    };
  }

  // 多日周期：本周 / 本月 / 今年 / 全部
  const startDate = getPeriodStartDate(period, todayStr);
  const windowDates = (dailySeries.sortedDates || []).filter(
    (d) => (!startDate || d >= startDate) && (!todayStr || d <= todayStr)
  );

  // K线索引
  const klineSorted = Array.isArray(benchmarkKline)
    ? [...benchmarkKline].filter((k) => k?.date && Number.isFinite(k.close)).sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const klineByDate = new Map(klineSorted.map((k) => [k.date, k]));

  // 如果历史天数不足（例如今天刚通过导入建仓），对「全部」自动衔接真实持有总收益，对其他周期平滑退化为当日
  if (windowDates.length === 0) {
    const useHolding = period === 'all';
    const fallbackProfit = useHolding
      ? Number(summary?.holdingProfit) || 0
      : Number(summary?.todayProfit) || 0;
    const fallbackRate = useHolding
      ? Number(summary?.holdingRate) || 0
      : Number(summary?.todayRate) || 0;

    const items = holdingRows.map((row) => ({
      code: row.code,
      name: row.name,
      profit: useHolding ? Number(row.holdingProfit) || 0 : Number(row.todayProfit) || 0,
      ratePct: useHolding ? Number(row.holdingProfitRate) || 0 : Number(row.displayChangePercent) || 0,
      currentValue: Number(row.currentValue) || 0,
      weightPct: Number(row.weightPct) || 0,
      isEstimated: Boolean(row.isEstimated),
      fund: row.fund,
    }));

    const gainers = items.filter((it) => it.profit > 0.004).sort((a, b) => b.profit - a.profit);
    const losers = items.filter((it) => it.profit < -0.004).sort((a, b) => a.profit - b.profit);

    return {
      period,
      periodProfit: fallbackProfit,
      periodRatePct: fallbackRate,
      benchmarkReturnPct: null,
      excessReturnPct: null,
      winFunds: gainers.length,
      lossFunds: losers.length,
      winDays: fallbackProfit > 0 ? 1 : 0,
      lossDays: fallbackProfit < 0 ? 1 : 0,
      activeDays: holdingRows.length > 0 ? 1 : 0,
      hasEstimated: Boolean(summary?.hasEst),
      curve: {
        labels: todayStr ? [todayStr.slice(5)] : ['今日'],
        portfolioPct: [fallbackRate],
        benchmarkPct: [null],
        tradeDate: todayStr,
      },
      gainers,
      losers,
      allItems: [...items].sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit)),
    };
  }

  // 基准锚定收盘价：优先取窗口首日的前一交易日收盘价，否则取首日开盘价
  const firstDate = windowDates[0];
  let benchBaseClose = null;
  for (let i = klineSorted.length - 1; i >= 0; i--) {
    if (klineSorted[i].date < firstDate) {
      benchBaseClose = klineSorted[i].close;
      break;
    }
  }
  if (!(benchBaseClose > 0)) {
    const firstK = klineByDate.get(firstDate) || klineSorted.find((k) => k.date >= firstDate);
    if (firstK) benchBaseClose = firstK.open || firstK.close;
  }

  let cumFactor = 1;
  let periodProfit = 0;
  let winDays = 0;
  let lossDays = 0;
  let hasEstimated = false;
  const labels = [];
  const portfolioPct = [];
  const benchmarkPct = [];
  const fundAgg = new Map();

  // 若仅有 1 个交易日，前置一个 0% 起点使折线清晰可读
  if (windowDates.length === 1) {
    labels.push('期初');
    portfolioPct.push(0);
    benchmarkPct.push(benchBaseClose > 0 ? 0 : null);
  }

  let lastKnownBenchPct = null;

  for (const date of windowDates) {
    const day = dailySeries.byDate[date];
    if (!day) continue;
    periodProfit += day.total;
    if (day.total > 0.004) winDays++;
    else if (day.total < -0.004) lossDays++;
    if (day.isEstimated) hasEstimated = true;

    cumFactor *= 1 + (Number(day.ratePct) || 0) / 100;
    const cumPct = Number(((cumFactor - 1) * 100).toFixed(2));

    labels.push(date.slice(5));
    portfolioPct.push(cumPct);

    const kPt = klineByDate.get(date);
    if (kPt && benchBaseClose > 0) {
      lastKnownBenchPct = Number((((kPt.close - benchBaseClose) / benchBaseClose) * 100).toFixed(2));
      benchmarkPct.push(lastKnownBenchPct);
    } else {
      benchmarkPct.push(lastKnownBenchPct);
    }

    for (const it of day.items || []) {
      const cur = fundAgg.get(it.code) || {
        code: it.code,
        name: it.name,
        profit: 0,
        factor: 1,
        isEstimated: false,
      };
      cur.profit += Number(it.profit) || 0;
      cur.factor *= 1 + (Number(it.changePercent) || 0) / 100;
      if (it.isEstimated) cur.isEstimated = true;
      fundAgg.set(it.code, cur);
    }
  }

  periodProfit = Number(periodProfit.toFixed(2));
  let periodRatePct = Number(((cumFactor - 1) * 100).toFixed(2));

  // 「全部」模式下如果仅有极少历史天数（如今天刚快捷同步了带历史盈利的持仓），优先采用完整持有收益防止低估
  const useSyncHoldingOverride =
    period === 'all' &&
    windowDates.length <= 2 &&
    Number(summary?.totalInvested) > 0 &&
    Math.abs((Number(summary?.holdingProfit) || 0) - periodProfit) > 10;

  let items;
  if (useSyncHoldingOverride) {
    periodProfit = Number(summary.holdingProfit) || 0;
    periodRatePct = Number(summary.holdingRate) || 0;
    items = holdingRows.map((row) => ({
      code: row.code,
      name: row.name,
      profit: Number(row.holdingProfit) || 0,
      ratePct: Number(row.holdingProfitRate) || 0,
      currentValue: Number(row.currentValue) || 0,
      weightPct: Number(row.weightPct) || 0,
      isEstimated: Boolean(row.isEstimated),
      fund: row.fund,
    }));
  } else {
    items = Array.from(fundAgg.values()).map((it) => {
      const liveRow = rowMap.get(it.code);
      return {
        code: it.code,
        name: liveRow?.name || it.name,
        profit: Number(it.profit.toFixed(2)),
        ratePct: Number(((it.factor - 1) * 100).toFixed(2)),
        currentValue: Number(liveRow?.currentValue) || 0,
        weightPct: Number(liveRow?.weightPct) || 0,
        isEstimated: it.isEstimated,
        fund: liveRow?.fund || { code: it.code, name: it.name, nav: 1 },
      };
    });
  }

  const gainers = items.filter((it) => it.profit > 0.004).sort((a, b) => b.profit - a.profit);
  const losers = items.filter((it) => it.profit < -0.004).sort((a, b) => a.profit - b.profit);
  const benchmarkReturnPct = typeof lastKnownBenchPct === 'number' ? lastKnownBenchPct : null;
  const excessReturnPct =
    benchmarkReturnPct !== null ? Number((periodRatePct - benchmarkReturnPct).toFixed(2)) : null;

  return {
    period,
    periodProfit,
    periodRatePct,
    benchmarkReturnPct,
    excessReturnPct,
    winFunds: gainers.length,
    lossFunds: losers.length,
    winDays,
    lossDays,
    activeDays: windowDates.length,
    hasEstimated,
    curve: {
      labels,
      portfolioPct,
      benchmarkPct,
      tradeDate: windowDates[windowDates.length - 1] || todayStr,
    },
    gainers,
    losers,
    allItems: [...items].sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit)),
  };
}

/**
 * 基于全市场公募基金真实涨跌分布（9 档桶）线性插值计算跑赢全市场公募基金百分比
 */
export function computeMarketPercentile(returnPct, distribution) {
  if (!distribution || !Array.isArray(distribution.buckets) || distribution.buckets.length !== 9) {
    return null;
  }
  const total = Number(distribution.total) || 0;
  if (total <= 0) return null;

  const r = Number(returnPct);
  if (!Number.isFinite(r)) return null;

  // 9 档区间：[≤-5, -5~-3, -3~-1, -1~0, 0, 0~1, 1~3, 3~5, ≥5]
  const bounds = [
    [-8, -5],
    [-5, -3],
    [-3, -1],
    [-1, 0],
    [0, 0],
    [0, 1],
    [1, 3],
    [3, 5],
    [5, 8],
  ];

  let beaten = 0;
  for (let i = 0; i < 9; i++) {
    const cnt = Number(distribution.buckets[i]?.count) || 0;
    const [lo, hi] = bounds[i];
    if (i === 4) {
      // 0% 持平桶
      if (r > 0) beaten += cnt;
      else if (r === 0) beaten += cnt * 0.5;
      continue;
    }
    if (r >= hi) {
      beaten += cnt;
    } else if (r > lo) {
      const frac = (r - lo) / Math.max(0.001, hi - lo);
      beaten += cnt * Math.max(0, Math.min(1, frac));
    }
  }

  const percentile = Math.max(0.1, Math.min(99.9, Number(((beaten / total) * 100).toFixed(2))));
  const risePct = Number((((Number(distribution.riseCount) || 0) / total) * 100).toFixed(1));
  const fallPct = Number((((Number(distribution.fallCount) || 0) / total) * 100).toFixed(1));

  return {
    percentile,
    risePct,
    fallPct,
    total,
    riseCount: Number(distribution.riseCount) || 0,
    fallCount: Number(distribution.fallCount) || 0,
    navDate: distribution.navDate || '',
  };
}

/**
 * 自动识别基金资产大类（指数型 / 混合型 / 债券型 / 商品黄金 / QDII海外 / 货币型 / 股票型）
 */
export function classifyFundAssetType(name = '', rawType = '') {
  const n = String(name || '');
  const t = String(rawType || '');

  // 优先依据基金全称判断（始终来自最新净值接口），其次再回退 rawType
  if (/货币|现金宝|余额宝|现金管理/.test(n)) return '货币型';
  if (/黄金|上海金|白银|原油|商品|豆粕|有色期货/.test(n)) return '商品型';
  if (/债|纯债|短债|利率债|信用债|企债|政金债|国开债|可转债/.test(n)) return '债券型';
  if (/QDII|纳斯达克|纳指|标普|恒生|港股|美股|海外|全球|日经|亚太|德国|越南|印度/i.test(n)) {
    return 'QDII/海外';
  }
  if (/ETF|联接|指数|沪深300|中证|科创|创业板|上证50|深证|红利低波/i.test(n)) {
    return '指数型';
  }
  if (/股票/.test(n)) return '股票型';
  if (/混合|成长|价值|主题|灵活|均衡|精选|优选|配置/.test(n)) return '混合型';

  if (/货币/.test(t)) return '货币型';
  if (/商品/.test(t)) return '商品型';
  if (/债/.test(t)) return '债券型';
  if (/QDII/i.test(t)) return 'QDII/海外';
  if (/指数/.test(t)) return '指数型';
  if (/股票/.test(t)) return '股票型';
  return '混合型';
}

/**
 * 自动识别基金所属板块 / 赛道主题
 */
export function classifyFundSector(name = '', rawType = '') {
  const n = String(name || '');
  const t = String(rawType || '');

  if (/可转债/.test(n)) return '可转债';
  if (/债|纯债|短债|信用债|利率债|企债|政金债|国开债/.test(n)) return '债券固收';
  if (/货币|现金/.test(n)) return '现金货币';
  if (/黄金|上海金|白银|贵金属/.test(n)) return '黄金贵金属';
  if (/半导体|芯片|集成电路/.test(n)) return '半导体芯片';
  if (/人工智能|\bAI\b|算力|机器人|云计算|大数据|软件|计算机|信创|数字经济|通信|CPO/i.test(n)) {
    return 'AI算力科技';
  }
  if (/双创|科创创业|科创50|科创100|科创板|创业板/.test(n)) return '双创科技';
  if (/新能源|光伏|锂电|储能|电池|碳中和|智能汽车|汽车/.test(n)) return '新能源车';
  if (/红利|低波|高股息|央企|国企/.test(n)) return '红利低波';
  if (/纳斯达克|纳指|标普|美股|恒生|港股|全球|海外|日经|亚太/i.test(n)) return '港美海外';
  if (/白酒|消费|食品|饮料|家电|内需/.test(n)) return '消费白酒';
  if (/医药|医疗|创新药|生物|中药|健康/.test(n)) return '医药医疗';
  if (/军工|国防|航空|航天/.test(n)) return '国防军工';
  if (/银行|证券|券商|保险|金融|地产|城镇化/.test(n)) return '金融城镇化';
  if (/有色|煤炭|石油|资源|稀土|钢铁|能源/.test(n)) return '周期资源';
  if (/沪深300|中证500|中证1000|中证A500|上证50|上证指数|宽基/.test(n)) return 'A股宽基';
  if (/成长|科技|创新|制造|高端/.test(n)) return '成长制造';
  if (/债/.test(t)) return '债券固收';
  if (/货币/.test(t)) return '现金货币';
  return '主动均衡';
}

/**
 * 计算三维度持仓分布（按基金 / 按板块赛道 / 按资产类型）
 */
export function computeAllocationDistributions(holdingRows = []) {
  const valid = (holdingRows || []).filter((r) => (Number(r.currentValue) || 0) > 0);
  const totalValue = valid.reduce((sum, r) => sum + (Number(r.currentValue) || 0), 0);

  if (totalValue <= 0) {
    return { totalValue: 0, byFund: [], bySector: [], byAssetType: [] };
  }

  const byFund = [...valid]
    .sort((a, b) => b.currentValue - a.currentValue)
    .map((r, idx) => ({
      code: r.code,
      name: r.name,
      value: Number(r.currentValue.toFixed(2)),
      pct: Number(((r.currentValue / totalValue) * 100).toFixed(2)),
      color: APPLE_DONUT_PALETTE[idx % APPLE_DONUT_PALETTE.length],
      fund: r.fund,
    }));

  const groupBy = (classifier) => {
    const map = new Map();
    for (const r of valid) {
      const label = classifier(r.name, r.fund?.type || '');
      const cur = map.get(label) || { name: label, value: 0, count: 0 };
      cur.value += Number(r.currentValue) || 0;
      cur.count += 1;
      map.set(label, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.value - a.value)
      .map((item, idx) => ({
        name: item.name,
        count: item.count,
        value: Number(item.value.toFixed(2)),
        pct: Number(((item.value / totalValue) * 100).toFixed(2)),
        color: APPLE_DONUT_PALETTE[idx % APPLE_DONUT_PALETTE.length],
      }));
  };

  return {
    totalValue: Number(totalValue.toFixed(2)),
    byFund,
    bySector: groupBy(classifyFundSector),
    byAssetType: groupBy(classifyFundAssetType),
  };
}
