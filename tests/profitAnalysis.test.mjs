import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPeriodStartDate,
  buildDailyPortfolioSeries,
  computePeriodPerformance,
  computeMarketPercentile,
  classifyFundAssetType,
  classifyFundSector,
  computeAllocationDistributions,
} from '../src/utils/profitAnalysisCore.js';

test('getPeriodStartDate computes week/month/ytd/all boundaries accurately', () => {
  // 2026-12-09 is a Wednesday -> Monday is 2026-12-07
  assert.equal(getPeriodStartDate('day', '2026-12-09'), '2026-12-09');
  assert.equal(getPeriodStartDate('week', '2026-12-09'), '2026-12-07');
  assert.equal(getPeriodStartDate('month', '2026-12-09'), '2026-12-01');
  assert.equal(getPeriodStartDate('ytd', '2026-12-09'), '2026-01-01');
  assert.equal(getPeriodStartDate('all', '2026-12-09'), '');
  // Sunday boundary: 2026-12-13 is Sunday -> Monday is 2026-12-07
  assert.equal(getPeriodStartDate('week', '2026-12-13'), '2026-12-07');
});

test('buildDailyPortfolioSeries & computePeriodPerformance compute real multi-day curves and benchmark alpha', () => {
  const transactions = [
    {
      id: 't1',
      fundCode: '000001',
      fundName: '汇安核心成长混合C',
      type: 'buy',
      shares: 10000,
      confirmDate: '2026-12-01',
      method: 'sync',
      status: 'confirmed',
      accountId: 'alipay',
    },
    {
      id: 't2',
      fundCode: '014854',
      fundName: '嘉实中证半导体指数增强C',
      type: 'buy',
      shares: 5000,
      confirmDate: '2026-12-01',
      method: 'sync',
      status: 'confirmed',
      accountId: 'alipay',
    },
  ];

  const fundMap = new Map([
    ['000001', { code: '000001', name: '汇安核心成长混合C', nav: 1.05, dailyChange: 2.94, navDate: '2026-12-08' }],
    ['014854', { code: '014854', name: '嘉实中证半导体指数增强C', nav: 2.04, dailyChange: 2.0, navDate: '2026-12-08' }],
  ]);

  const histories = {
    '000001': [
      { date: '2026-12-04', nav: 1.0, dailyChange: 0 },
      { date: '2026-12-07', nav: 1.02, dailyChange: 2.0 },
      { date: '2026-12-08', nav: 1.05, dailyChange: 2.94 },
    ],
    '014854': [
      { date: '2026-12-04', nav: 2.0, dailyChange: 0 },
      { date: '2026-12-07', nav: 2.0, dailyChange: 0 },
      { date: '2026-12-08', nav: 2.04, dailyChange: 2.0 },
    ],
  };

  const dailySeries = buildDailyPortfolioSeries({
    transactions,
    fundMap,
    histories,
    estimations: {},
    accountId: 'all',
    todayStr: '2026-12-08',
  });

  assert.deepEqual(dailySeries.sortedDates, ['2026-12-04', '2026-12-07', '2026-12-08']);
  // On 12-07: fund1 +200, fund2 0 -> +200 on 20000 startValue = +1.00%
  assert.equal(dailySeries.byDate['2026-12-07'].total, 200);
  assert.equal(dailySeries.byDate['2026-12-07'].ratePct, 1);
  // On 12-08: fund1 +300, fund2 +200 -> +500
  assert.equal(dailySeries.byDate['2026-12-08'].total, 500);

  const benchmarkKline = [
    { date: '2026-12-04', open: 3000, close: 3000 },
    { date: '2026-12-07', open: 3000, close: 3030 }, // +1.00%
    { date: '2026-12-08', open: 3030, close: 3060 }, // +2.00%
  ];

  const weekPerf = computePeriodPerformance({
    period: 'week',
    todayStr: '2026-12-08',
    dailySeries,
    holdingRows: [
      { code: '000001', name: '汇安核心成长混合C', currentValue: 10500, weightPct: 50.72, todayProfit: 300, displayChangePercent: 2.94, holdingProfit: 500, holdingProfitRate: 5 },
      { code: '014854', name: '嘉实中证半导体指数增强C', currentValue: 10200, weightPct: 49.28, todayProfit: 200, displayChangePercent: 2.0, holdingProfit: 200, holdingProfitRate: 2 },
    ],
    summary: { totalValue: 20700, totalInvested: 20000, todayProfit: 500, todayRate: 2.48, holdingProfit: 700, holdingRate: 3.5 },
    benchmarkKline,
  });

  assert.equal(weekPerf.periodProfit, 700);
  assert.equal(weekPerf.benchmarkReturnPct, 2);
  assert.ok(weekPerf.periodRatePct > 3.4 && weekPerf.periodRatePct < 3.6);
  assert.ok(weekPerf.excessReturnPct > 1.4);
  assert.equal(weekPerf.gainers.length, 2);
  assert.equal(weekPerf.gainers[0].code, '000001');
  assert.equal(weekPerf.losers.length, 0);
});

test('computeMarketPercentile interpolates beaten percentage cleanly across real market buckets', () => {
  const dist = {
    total: 10000,
    riseCount: 7000,
    fallCount: 2500,
    flatCount: 500,
    navDate: '2026-12-08',
    buckets: [
      { label: '≤-5', count: 100 },
      { label: '-5~-3', count: 400 },
      { label: '-3~-1', count: 1000 },
      { label: '-1~0', count: 1000 },
      { label: '0', count: 500 },
      { label: '0~1', count: 3000 },
      { label: '1~3', count: 2500 },
      { label: '3~5', count: 1000 },
      { label: '≥5', count: 500 },
    ],
  };

  const res = computeMarketPercentile(2.0, dist);
  // Strictly below 1%: 100+400+1000+1000+500+3000 = 6000; half of 1~3 (2500) = 1250 -> 7250 / 10000 = 72.5%
  assert.equal(res.percentile, 72.5);
  assert.equal(res.risePct, 70);
  assert.equal(res.fallPct, 25);
});

test('classifyFundAssetType, classifyFundSector & computeAllocationDistributions categorize Chinese funds accurately', () => {
  assert.equal(classifyFundAssetType('嘉实中证半导体产业指数增强C'), '指数型');
  assert.equal(classifyFundAssetType('中银国有企业债券A'), '债券型');
  assert.equal(classifyFundAssetType('中银上海金ETF联接C'), '商品型');
  assert.equal(classifyFundAssetType('汇安核心成长混合C'), '混合型');
  assert.equal(classifyFundAssetType('广发纳斯达克100ETF联接C'), 'QDII/海外');

  assert.equal(classifyFundSector('嘉实中证半导体产业指数增强C'), '半导体芯片');
  assert.equal(classifyFundSector('南方红利低波50ETF联接C'), '红利低波');
  assert.equal(classifyFundSector('中银上海金ETF联接C'), '黄金贵金属');
  assert.equal(classifyFundSector('中银国有企业债券A'), '债券固收');

  const alloc = computeAllocationDistributions([
    { code: '001', name: '汇安核心成长混合C', currentValue: 300000, fund: { code: '001', type: '混合型' } },
    { code: '002', name: '嘉实中证半导体指数C', currentValue: 200000, fund: { code: '002', type: '指数型' } },
    { code: '003', name: '中银国有企业债A', currentValue: 500000, fund: { code: '003', type: '债券型' } },
  ]);

  assert.equal(alloc.totalValue, 1000000);
  assert.equal(alloc.byFund.length, 3);
  assert.equal(alloc.byFund[0].pct, 50);
  assert.equal(alloc.byAssetType.length, 3);
  assert.equal(alloc.byAssetType[0].name, '债券型');
  assert.equal(alloc.bySector.length, 3);
});

test('computePeriodPerformance intraday curve deduplicates timestamps and stays strictly monotonic', () => {
  const duplicateBench = {
    preClose: 3600,
    tradeDate: '2026-12-08',
    points: [
      { time: '09:30', price: 3600 },
      { time: '09:31', price: 3605 },
      { time: '09:31', price: 3606 },
      { time: '11:30', price: 3620 },
      { time: '13:00', price: 3620 },
      { time: '13:01', price: 3624 },
      { time: '14:59', price: 3638 },
      { time: '14:59', price: 3639 },
      { time: '15:00', price: 3640 },
    ],
  };

  const dayPerf = computePeriodPerformance({
    period: 'day',
    todayStr: '2026-12-08',
    holdingRows: [
      { code: '006271', name: '汇安核心成长混合C', currentValue: 300000, weightPct: 100, todayProfit: 4500, displayChangePercent: 1.5 },
    ],
    summary: { todayProfit: 4500, todayRate: 1.5, totalAsset: 300000 },
    benchmarkIntraday: duplicateBench,
    fundSparkMap: { '006271': { values: [0, 0.2, 0.6, 1.1, 1.5] } },
  });

  const { labels, portfolioPct, benchmarkPct } = dayPerf.curve;
  assert.equal(new Set(labels).size, labels.length, 'intraday x-axis labels must be unique');
  assert.equal(portfolioPct.length, labels.length);
  assert.equal(benchmarkPct.length, labels.length);
  for (let i = 1; i < labels.length; i++) {
    assert.ok(labels[i] > labels[i - 1], `label ${labels[i]} should be strictly after ${labels[i - 1]}`);
  }
});
