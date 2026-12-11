/**
 * portfolioMetrics — 纯函数持仓财务核算引擎（可独立单元测试）
 * 处理：盘中估算 vs 官方净值状态切换、多账户不重算汇总、多维指标排序、缺失值 -- 安全格式化
 */

import { isValidLiveEstimation } from './marketHours.js';

export function computeHoldingRow({
  meta,
  fund,
  estimation,
  position,
  periodReturns,
  accountLabels = [],
  now = Date.now(),
}) {
  if (!position || position.totalShares <= 0) return null;

  const latestNav = Number(fund?.nav) || 0;
  const hasEst = Boolean(
    latestNav > 0 && isValidLiveEstimation(estimation, fund?.navDate || '', now)
  );

  const displayChangePercent = hasEst
    ? estimation.estChangePercent
    : Number.isFinite(fund?.dailyChange)
      ? fund.dailyChange
      : null;

  const estTodayProfit = hasEst
    ? Number((position.currentValue * (estimation.estChangePercent / 100)).toFixed(2))
    : Number.isFinite(position.todayProfit)
      ? Number(position.todayProfit.toFixed(2))
      : 0;

  const displayValue =
    hasEst && Number.isFinite(estimation.estNav) && estimation.estNav > 0
      ? Number((position.totalShares * estimation.estNav).toFixed(2))
      : Number(position.currentValue.toFixed(2));

  const displayHoldingProfit =
    hasEst && Number.isFinite(estimation.estNav) && estimation.estNav > 0
      ? Number((displayValue - position.totalInvested).toFixed(2))
      : Number(position.holdingProfit.toFixed(2));

  const displayHoldingProfitRate =
    position.totalInvested > 0
      ? Number(((displayHoldingProfit / position.totalInvested) * 100).toFixed(2))
      : 0;

  return {
    fund,
    code: meta.fundCode,
    name: fund?.name || meta.fundName || `基金(${meta.fundCode})`,
    shares: position.totalShares,
    costPrice: position.costPrice,
    totalInvested: position.totalInvested,
    currentValue: displayValue,
    todayProfit: estTodayProfit,
    holdingProfit: displayHoldingProfit,
    holdingProfitRate: displayHoldingProfitRate,
    displayChangePercent,
    isEstimated: hasEst,
    isOfficialUpdated: Boolean(estimation?.isOfficialUpdated),
    navDate: fund?.navDate || '',
    accountLabels,
    periods: periodReturns || null,
    w1: periodReturns?.w1 ?? null,
    m1: periodReturns?.m1 ?? null,
    ytd: periodReturns?.ytd ?? null,
    y1: periodReturns?.y1 ?? null,
    y3: periodReturns?.y3 ?? null,
  };
}

export function summarizePortfolio(rows = []) {
  let totalValue = 0;
  let totalInvested = 0;
  let todayProfit = 0;
  let holdingProfit = 0;
  let estCount = 0;

  for (const row of rows) {
    totalValue += Number(row.currentValue) || 0;
    totalInvested += Number(row.totalInvested) || 0;
    todayProfit += Number(row.todayProfit) || 0;
    holdingProfit += Number(row.holdingProfit) || 0;
    if (row.isEstimated) estCount++;
  }

  const baseYesterdayValue = totalValue - todayProfit;
  const todayRate =
    baseYesterdayValue > 0 ? Number(((todayProfit / baseYesterdayValue) * 100).toFixed(2)) : 0;
  const holdingRate =
    totalInvested > 0 ? Number(((holdingProfit / totalInvested) * 100).toFixed(2)) : 0;

  return {
    totalValue: Number(totalValue.toFixed(2)),
    totalInvested: Number(totalInvested.toFixed(2)),
    todayProfit: Number(todayProfit.toFixed(2)),
    todayRate,
    holdingProfit: Number(holdingProfit.toFixed(2)),
    holdingRate,
    hasEst: estCount > 0,
    estCount,
    count: rows.length,
  };
}

export function sortHoldingRows(rows = [], sortKey = 'value', sortDir = 'desc') {
  const dir = sortDir === 'asc' ? 1 : -1;
  const getVal = (row) => {
    switch (sortKey) {
      case 'estChange':
        return row.displayChangePercent;
      case 'todayProfit':
        return row.todayProfit;
      case 'profit':
        return row.holdingProfit;
      case 'profitRate':
        return row.holdingProfitRate;
      case 'y1':
        return row.y1;
      case 'w1':
        return row.w1;
      case 'm1':
        return row.m1;
      case 'ytd':
        return row.ytd;
      case 'y3':
        return row.y3;
      case 'weightPct':
        return typeof row.weightPct === 'number' ? row.weightPct : row.currentValue;
      case 'value':
      default:
        return row.currentValue;
    }
  };

  return [...rows].sort((a, b) => {
    const va = getVal(a);
    const vb = getVal(b);
    const aValid = typeof va === 'number' && Number.isFinite(va);
    const bValid = typeof vb === 'number' && Number.isFinite(vb);
    if (!aValid && !bValid) return 0;
    if (!aValid) return 1;
    if (!bValid) return -1;
    return (va - vb) * dir;
  });
}

export function formatSignedPct(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export function formatSignedMoney(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${Math.abs(val).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatMoney(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  return val.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
