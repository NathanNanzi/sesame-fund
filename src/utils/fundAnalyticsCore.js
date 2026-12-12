/**
 * fundAnalyticsCore — 纯函数本地持仓分析与类 SQL 只读流水查询内核（无浏览器/Capacitor 依赖，可直接单测）
 */

import { computeHoldingRow, summarizePortfolio } from './portfolioMetrics.js';
import { calcAvgHoldingDays } from './tradeEngine.js';

export const RISK_TAG_HIGH = '偏高集中';
export function classifyAssetBucket(fund) {
  const txt = `${fund?.type || ''} ${fund?.name || ''}`;
  if (/债|短债|纯债|利率债|信用债|政金债|存单|货币/.test(txt)) return '固收债基';
  if (/黄金|金ETF|白银|商品|豆粕|能源/.test(txt)) return '黄金商品';
  if (/QDII|纳斯达克|标普|恒生|港股|日经|越南|印度|海外/.test(txt)) return '海外QDII';
  if (/红利|低波|央企|价值/.test(txt)) return '红利稳健';
  return 'A股权益';
}

export function calcSevenDayWarnings(transactions = [], fundMap = new Map(), nowDate = new Date()) {
  const warnings = [];
  const msPerDay = 24 * 60 * 60 * 1000;

  for (const tx of transactions) {
    if (tx.type !== 'buy' || tx.status !== 'confirmed') continue;
    const confirmDt = new Date(tx.confirmDate || tx.orderTime);
    if (Number.isNaN(confirmDt.getTime())) continue;
    const days = Math.floor((nowDate.getTime() - confirmDt.getTime()) / msPerDay);
    if (days >= 0 && days < 7) {
      const unlockDate = new Date(confirmDt.getTime() + 7 * msPerDay);
      const unlockStr = unlockDate.toISOString().slice(0, 10);
      warnings.push({
        fundCode: tx.fundCode,
        fundName: fundMap.get(tx.fundCode)?.name || tx.fundName || tx.fundCode,
        amount: Number((tx.amount || 0).toFixed(2)),
        confirmDate: String(tx.confirmDate || '').slice(0, 10),
        holdingDays: days,
        daysLeft: 7 - days,
        unlockDate: unlockStr,
        feeRatePct: 1.5,
      });
    }
  }
  return warnings.sort((a, b) => a.holdingDays - b.holdingDays);
}

export function resolveAccountIdOrAll(rawAccount, accounts = []) {
  const q = String(rawAccount || '').trim();
  if (!q) return 'all';
  const lower = q.toLowerCase();
  if (lower === 'all' || lower === '全部' || lower === '全部账户' || lower === '总账户') {
    return 'all';
  }
  const exactId = (accounts || []).find((a) => String(a.id || '').toLowerCase() === lower);
  if (exactId) return exactId.id;
  const exactName = (accounts || []).find((a) => String(a.name || '').trim().toLowerCase() === lower);
  if (exactName) return exactName.id;
  const partialName = (accounts || []).find((a) => {
    const nm = String(a.name || '').trim().toLowerCase();
    return nm && (nm.includes(lower) || lower.includes(nm));
  });
  if (partialName) return partialName.id;
  return q;
}

export function computePortfolioSummaryData({
  funds = [],
  estimations = {},
  transactions = [],
  dcaPlans = [],
  accounts = [],
  getPosition,
  accountId = 'all',
}) {
  const fundMap = new Map(funds.map((f) => [f.code, f]));
  const activeAccount = resolveAccountIdOrAll(accountId || 'all', accounts);
  const txNameByCode = new Map();
  const heldCodesSet = new Set();

  for (const tx of transactions) {
    if (tx.status !== 'confirmed') continue;
    if (activeAccount !== 'all' && (tx.accountId || 'alipay') !== activeAccount) continue;
    if (tx.fundCode) {
      heldCodesSet.add(tx.fundCode);
      if (tx.fundName && !txNameByCode.has(tx.fundCode)) {
        txNameByCode.set(tx.fundCode, tx.fundName);
      }
    }
  }
  const heldCodes = Array.from(heldCodesSet);

  const rows = heldCodes
    .map((code) => {
      const fund = fundMap.get(code) || {
        code,
        name: txNameByCode.get(code) || code,
        nav: 1,
        dailyChange: 0,
      };
      const yesterdayNav =
        fund.nav && typeof fund.dailyChange === 'number'
          ? fund.nav / (1 + fund.dailyChange / 100)
          : fund.nav || 1;
      // 单一真值口径：与 PortfolioHomeView.jsx 保持完全一致（navDate = null），
      // 严禁按昨日官方 navDate 过滤今日或 T+1 新建的实盘/模拟仓已确认持仓！
      const pos = getPosition
        ? getPosition(code, fund.nav || 1, yesterdayNav, null, activeAccount)
        : null;
      return computeHoldingRow({
        meta: { fundCode: code, fundName: fund.name },
        fund,
        estimation: estimations[code] || null,
        position: pos,
      });
    })
    .filter(Boolean);

  const summary = summarizePortfolio(rows);
  const items = rows
    .map((item) => {
      const weightPct =
        summary.totalValue > 0
          ? Number(((item.currentValue / summary.totalValue) * 100).toFixed(1))
          : 0;
      const bucket = classifyAssetBucket(item.fund);
      return {
        code: item.code,
        name: item.name || item.code,
        type: item.fund?.type || '',
        bucket,
        currentValue: Number(item.currentValue.toFixed(2)),
        weightPct,
        holdingProfit: Number(item.holdingProfit.toFixed(2)),
        holdingProfitRate: Number((item.holdingProfitRate || 0).toFixed(2)),
        todayProfit: Number(item.todayProfit.toFixed(2)),
        todayChangePct: Number((item.displayChangePercent ?? 0).toFixed(2)),
        costPrice: Number((item.costPrice || 0).toFixed(4)),
        nav: Number((item.fund?.nav || 0).toFixed(4)),
        isEstimated: Boolean(item.isEstimated),
      };
    })
    .sort((a, b) => b.currentValue - a.currentValue);

  const bucketTotals = {};
  for (const it of items) {
    bucketTotals[it.bucket] = (bucketTotals[it.bucket] || 0) + it.currentValue;
  }
  const assetAllocation = Object.entries(bucketTotals)
    .map(([bucket, value]) => ({
      bucket,
      value: Number(value.toFixed(2)),
      weightPct:
        summary.totalValue > 0 ? Number(((value / summary.totalValue) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.value - a.value);

  const top1WeightPct = items[0]?.weightPct || 0;
  const top3WeightPct = Number(
    items.slice(0, 3).reduce((acc, x) => acc + x.weightPct, 0).toFixed(1)
  );
  const hhi = Math.round(items.reduce((acc, x) => acc + x.weightPct * x.weightPct, 0));

  const activeDcas = (dcaPlans || []).filter(
    (p) => p.isActive && (activeAccount === 'all' || (p.accountId || 'alipay') === activeAccount)
  );
  const accName =
    activeAccount === 'all'
      ? '全部账户'
      : accounts.find((a) => a.id === activeAccount)?.name || activeAccount;

  return {
    accountId: activeAccount,
    accountName: accName,
    holdingCount: items.length,
    totalAsset: summary.totalValue,
    totalCost: summary.totalInvested,
    totalHoldingProfit: summary.holdingProfit,
    totalHoldingProfitRate: summary.holdingRate,
    totalTodayProfit: summary.todayProfit,
    totalTodayRate: summary.todayRate,
    concentration: {
      top1Name: items[0]?.name || '',
      top1WeightPct,
      top3WeightPct,
      hhi,
      riskTag:
        top1WeightPct >= 35 || hhi >= 2800
          ? RISK_TAG_HIGH
          : top1WeightPct >= 22
            ? '适度集中'
            : '相对均衡',
    },
    assetAllocation,
    holdings: items,
    activeDcaCount: activeDcas.length,
    activeDcaMonthlyEst: Math.round(
      activeDcas.reduce(
        (acc, p) =>
          acc +
          (p.amount || 0) *
            (p.frequency === 'weekly' ? 4.33 : p.frequency === 'biweekly' ? 2.17 : 1),
        0
      )
    ),
  };
}

export function queryTransactionsData(transactions = [], fundMap = new Map(), filters = {}) {
  const {
    fundCode = '',
    accountId = 'all',
    accounts = [],
    type = 'all',
    dateFrom = '',
    dateTo = '',
    minAmount = 0,
    limit = 15,
  } = filters || {};

  const resolvedAccountId = resolveAccountIdOrAll(accountId || 'all', accounts);

  const filtered = transactions
    .filter((tx) => {
      if (tx.status !== 'confirmed') return false;
      if (
        resolvedAccountId &&
        resolvedAccountId !== 'all' &&
        (tx.accountId || 'alipay') !== resolvedAccountId
      ) {
        return false;
      }
      if (fundCode && tx.fundCode !== fundCode) return false;
      if (type && type !== 'all' && tx.type !== type) return false;
      const dt = String(tx.confirmDate || tx.orderTime || '').slice(0, 10);
      if (dateFrom && dt < dateFrom) return false;
      if (dateTo && dt > dateTo) return false;
      const amt = tx.type === 'buy' ? Number(tx.amount) || 0 : Number(tx.netAmount) || 0;
      if (minAmount > 0 && amt < minAmount) return false;
      return true;
    })
    .sort((a, b) => new Date(b.orderTime || b.confirmDate) - new Date(a.orderTime || a.confirmDate));

  let buyCount = 0;
  let sellCount = 0;
  let totalBuyAmount = 0;
  let totalSellAmount = 0;
  let totalFees = 0;
  for (const tx of filtered) {
    if (tx.type === 'buy') {
      buyCount++;
      totalBuyAmount += Number(tx.amount) || 0;
    } else {
      sellCount++;
      totalSellAmount += Number(tx.netAmount) || 0;
    }
    totalFees += Number(tx.fee) || 0;
  }

  const buyTxs = filtered.filter((tx) => tx.type === 'buy');
  const avgHoldingDays = calcAvgHoldingDays(buyTxs);
  const sevenDayWarnings = calcSevenDayWarnings(filtered, fundMap);
  const capped = Math.min(30, Math.max(1, Number(limit) || 15));

  return {
    matchedCount: filtered.length,
    summary: {
      buyCount,
      sellCount,
      totalBuyAmount: Number(totalBuyAmount.toFixed(2)),
      totalSellAmount: Number(totalSellAmount.toFixed(2)),
      totalFees: Number(totalFees.toFixed(2)),
      avgHoldingDays,
      sevenDayPenaltyCount: sevenDayWarnings.length,
    },
    sevenDayWarnings: sevenDayWarnings.slice(0, 10),
    records: filtered.slice(0, capped).map((tx) => ({
      date: String(tx.confirmDate || tx.orderTime || '').slice(0, 10),
      fundCode: tx.fundCode,
      fundName: fundMap.get(tx.fundCode)?.name || tx.fundName || tx.fundCode,
      type: tx.type === 'buy' ? '买入' : '卖出',
      method: tx.method || 'manual',
      amount: Number((tx.type === 'buy' ? tx.amount : tx.netAmount || 0).toFixed(2)),
      shares: Number((tx.shares || 0).toFixed(2)),
      nav: Number((tx.nav || 0).toFixed(4)),
      fee: Number((tx.fee || 0).toFixed(2)),
    })),
  };
}
