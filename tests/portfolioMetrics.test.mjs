import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHoldingRow,
  summarizePortfolio,
  sortHoldingRows,
  formatSignedPct,
  formatSignedMoney,
  formatMoney,
} from '../src/utils/portfolioMetrics.js';

test('盘中重仓估算优先于旧官方净值，官方更新后自动切回官方口径', () => {
  const meta = { fundCode: '161725', fundName: '招商中证白酒指数(LOF)A', accounts: ['alipay'] };
  const fund = { code: '161725', name: '招商中证白酒指数(LOF)A', nav: 1.0, dailyChange: -1.0, navDate: '2026-12-07' };
  const position = {
    totalShares: 10000,
    costPrice: 0.9,
    totalInvested: 9000,
    currentValue: 10000,
    todayProfit: -101.01,
    holdingProfit: 1000,
  };

  // 1) 盘中估算未出官方净值（显式传入交易日盘中时间 10:30，确保任意时刻运行结果确定）
  const intradayNow = new Date('2026-12-08T10:30:00+08:00').getTime();
  const estRow = computeHoldingRow({
    meta,
    fund,
    estimation: { isOfficialUpdated: false, estChangePercent: 2.5, estNav: 1.025, forDate: '2026-12-08' },
    position,
    periodReturns: { w1: 3.2, m1: -4.1, ytd: 12.5, y1: 18.4, y3: -15.2 },
    now: intradayNow,
  });
  assert.equal(estRow.isEstimated, true);
  assert.equal(estRow.displayChangePercent, 2.5);
  assert.equal(estRow.todayProfit, 250);
  assert.equal(estRow.currentValue, 10250);
  assert.equal(estRow.holdingProfit, 1250);
  assert.equal(estRow.y1, 18.4);

  // 2) 当日官方净值已更新 -> 不再叠加盘中估算
  const officialRow = computeHoldingRow({
    meta,
    fund: { ...fund, nav: 1.03, dailyChange: 3.0, navDate: '2026-12-08' },
    estimation: { isOfficialUpdated: true, estChangePercent: 2.5, estNav: 1.025 },
    position: { ...position, currentValue: 10300, todayProfit: 300, holdingProfit: 1300 },
    periodReturns: null,
  });
  assert.equal(officialRow.isEstimated, false);
  assert.equal(officialRow.isOfficialUpdated, true);
  assert.equal(officialRow.displayChangePercent, 3.0);
  assert.equal(officialRow.currentValue, 10300);
  assert.equal(officialRow.y1, null);
});

test('多只基金汇总计算精确（大额 7 位数 + 负收益混合）', () => {
  const rows = [
    { currentValue: 318156.85, totalInvested: 325711.2, todayProfit: 5210.45, holdingProfit: -7554.35, isEstimated: true },
    { currentValue: 170504.78, totalInvested: 127180.0, todayProfit: 4120.11, holdingProfit: 43324.78, isEstimated: true },
    { currentValue: 378261.98, totalInvested: 350000.0, todayProfit: 4657.0, holdingProfit: 28261.98, isEstimated: false },
  ];
  const sum = summarizePortfolio(rows);
  assert.equal(sum.totalValue, 866923.61);
  assert.equal(sum.todayProfit, 13987.56);
  assert.equal(sum.holdingProfit, 64032.41);
  assert.equal(sum.estCount, 2);
  assert.equal(sum.hasEst, true);
  assert.equal(sum.count, 3);
});

test('多维指标排序始终将缺失值 null 排到末尾', () => {
  const rows = [
    { code: 'A', y1: null, currentValue: 100 },
    { code: 'B', y1: -23.84, currentValue: 200 },
    { code: 'C', y1: 34.06, currentValue: 300 },
  ];
  const desc = sortHoldingRows(rows, 'y1', 'desc');
  assert.deepEqual(desc.map((r) => r.code), ['C', 'B', 'A']);

  const asc = sortHoldingRows(rows, 'y1', 'asc');
  assert.deepEqual(asc.map((r) => r.code), ['B', 'C', 'A']);
});

test('趋势视图支持按持仓比例（weightPct）与当日收益（todayProfit）升降序排列', () => {
  const rows = [
    { code: 'A', currentValue: 1000, weightPct: 10, todayProfit: 120.5 },
    { code: 'B', currentValue: 6000, weightPct: 60, todayProfit: -45.2 },
    { code: 'C', currentValue: 3000, weightPct: 30, todayProfit: 310.0 },
  ];
  assert.deepEqual(
    sortHoldingRows(rows, 'weightPct', 'desc').map((r) => r.code),
    ['B', 'C', 'A']
  );
  assert.deepEqual(
    sortHoldingRows(rows, 'todayProfit', 'desc').map((r) => r.code),
    ['C', 'A', 'B']
  );
  assert.deepEqual(
    sortHoldingRows(rows, 'todayProfit', 'asc').map((r) => r.code),
    ['B', 'A', 'C']
  );
});

test('空值与极端数值格式化安全', () => {
  assert.equal(formatSignedPct(null), '--');
  assert.equal(formatSignedPct(undefined), '--');
  assert.equal(formatSignedPct(34.06), '+34.06%');
  assert.equal(formatSignedPct(-23.84), '-23.84%');
  assert.equal(formatSignedMoney(13987.56), '+13,987.56');
  assert.equal(formatSignedMoney(-120.5), '-120.50');
  assert.equal(formatMoney(866923.61), '866,923.61');
  assert.equal(formatMoney(NaN), '--');
});
