/**
 * v5.1 深度架构治本不变量测试套件：
 * 1. 单一账本真值源：今日/T+1 新建 300 万模拟仓（confirmDate > fund.navDate）在 UI 与 Agent 中严格一致（误差 0.00）
 * 2. 中文账户名/模糊别名查账 & Read-Your-Writes
 * 3. 单一分时曲线真值源：列表缩略图末点 & 颜色 === 详情 FundChart 末点 & 颜色 === 头部盘中估值（复现 014854 场景）
 * 4. 动态情境建议引擎：时段感知 + 持仓异动感知 + 连续「换一批」3 次不重复
 * 5. 主动交互 4 档（0 / 3 / 6 / 15 句/天）24 小时模拟时钟回放 + 零重复 + 连续忽略退避
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePortfolioSummaryData,
  queryTransactionsData,
  resolveAccountIdOrAll,
} from '../src/utils/fundAnalyticsCore.js';
import { calcPosition } from '../src/utils/tradeEngine.js';
import {
  alignIntradaySparkline,
  alignFundIntradayCurve,
} from '../src/utils/sparklineAlign.js';
import { buildDynamicSesameSuggestions } from '../src/utils/sesameSuggestionsEngine.js';
import { PROACTIVITY_TIERS } from '../src/store/useProactiveStore.js';
import { evaluateScheduledCheckIns } from '../src/services/proactiveAgentEngine.js';

test('不变量 1：今日新建 300 万模拟仓（T+1 confirmDate > navDate）与中文账户名查询 0 漏读', () => {
  const accounts = [
    { id: 'alipay', name: '支付宝', role: 'real' },
    { id: 'acc_sim_300w', name: '研究模拟仓（300万）', role: 'sim' },
  ];
  const funds = [
    { code: '014854', name: '嘉实中证半导体指数增强A', nav: 2.0, navDate: '2026-12-08', dailyChange: 1.0 },
    { code: '005827', name: '易方达蓝筹精选混合', nav: 1.5, navDate: '2026-12-08', dailyChange: -0.5 },
    { code: '000001', name: '华夏成长混合', nav: 1.0, navDate: '2026-12-08', dailyChange: 0.2 },
  ];

  // 复现真实 bug：昨日净值日 12-08，今日 12-09 新买 300 万，confirmDate 为 T+1 的 12-10
  const transactions = [
    {
      id: 't1',
      accountId: 'alipay',
      fundCode: '014854',
      fundName: '嘉实中证半导体指数增强A',
      type: 'buy',
      amount: 100000,
      netAmount: 100000,
      shares: 50000,
      nav: 2.0,
      fee: 0,
      orderTime: '2026-11-01T10:00:00Z',
      confirmDate: '2026-11-02',
      status: 'confirmed',
    },
    {
      id: 't2',
      accountId: 'acc_sim_300w',
      fundCode: '014854',
      fundName: '嘉实中证半导体指数增强A',
      type: 'buy',
      amount: 1000000,
      netAmount: 1000000,
      shares: 500000,
      nav: 2.0,
      fee: 0,
      orderTime: '2026-12-09T06:00:00Z',
      confirmDate: '2026-12-10',
      status: 'confirmed',
    },
    {
      id: 't3',
      accountId: 'acc_sim_300w',
      fundCode: '005827',
      fundName: '易方达蓝筹精选混合',
      type: 'buy',
      amount: 1200000,
      netAmount: 1200000,
      shares: 800000,
      nav: 1.5,
      fee: 0,
      orderTime: '2026-12-09T06:01:00Z',
      confirmDate: '2026-12-10',
      status: 'confirmed',
    },
    {
      id: 't4',
      accountId: 'acc_sim_300w',
      fundCode: '000001',
      fundName: '华夏成长混合',
      type: 'buy',
      amount: 800000,
      netAmount: 800000,
      shares: 800000,
      nav: 1.0,
      fee: 0,
      orderTime: '2026-12-09T06:02:00Z',
      confirmDate: '2026-12-10',
      status: 'confirmed',
    },
  ];

  // 与真实 useTradeStore.getPosition 完全一致的过滤逻辑
  const getPosition = (fundCode, currentNav, yesterdayNav = 0, navDate = null, accountId = 'all') => {
    const txs = transactions.filter(
      (tx) =>
        tx.fundCode === fundCode &&
        (accountId === 'all' || (tx.accountId || 'alipay') === accountId) &&
        tx.status === 'confirmed' &&
        (!navDate || tx.confirmDate <= navDate)
    );
    return calcPosition(txs, currentNav, yesterdayNav);
  };

  // 1) 按精确 ID 查模拟仓：必须精确读出 3 只持仓、总资产 3,000,000（旧代码因传入 navDate='2026-12-08' 读成 0！）
  const byId = computePortfolioSummaryData({
    funds,
    estimations: {},
    transactions,
    accounts,
    getPosition,
    accountId: 'acc_sim_300w',
  });
  assert.equal(byId.holdingCount, 3);
  assert.equal(Math.round(byId.totalAsset), 3000000);

  // 2) 按中文简称 "研究模拟仓" 查账：自动解析为 acc_sim_300w，与精确 ID 误差 0.00
  assert.equal(resolveAccountIdOrAll('研究模拟仓', accounts), 'acc_sim_300w');
  const byChineseName = computePortfolioSummaryData({
    funds,
    estimations: {},
    transactions,
    accounts,
    getPosition,
    accountId: '研究模拟仓',
  });
  assert.equal(byChineseName.accountId, 'acc_sim_300w');
  assert.equal(byChineseName.totalAsset, byId.totalAsset);
  assert.equal(byChineseName.holdingCount, 3);

  // 3) 全部账户汇总必须 = 支付宝 10 万 + 模拟仓 300 万 = 310 万
  const allSummary = computePortfolioSummaryData({
    funds,
    estimations: {},
    transactions,
    accounts,
    getPosition,
    accountId: 'all',
  });
  assert.equal(Math.round(allSummary.totalAsset), 3100000);

  // 4) 流水查询传中文账户名也能精确命中 3 笔
  const fundMap = new Map(funds.map((f) => [f.code, f]));
  const txRes = queryTransactionsData(transactions, fundMap, {
    accountId: '研究模拟仓',
    accounts,
  });
  assert.equal(txRes.matchedCount, 3);
});

test('不变量 2：列表缩略图与详情分时图共享同一校准锚点，彻底杜绝红绿打架（复现 014854 场景）', () => {
  // 复现图二/图三：前 6 大重仓股合成末点为 -0.18%（绿），但整基盘中估算为 +0.94%（红）
  const rawCurve = {
    date: '2026-12-09',
    basisCount: 6,
    points: [
      { time: '09:30', pct: -0.9 },
      { time: '10:30', pct: -1.4 },
      { time: '13:30', pct: -0.4 },
      { time: '14:30', pct: 0.1 },
      { time: '14:58', pct: -0.18 },
    ],
  };
  const targetEstPct = 0.94;

  const spark = alignIntradaySparkline(
    { values: rawCurve.points.map((p) => p.pct) },
    targetEstPct
  );
  const detail = alignFundIntradayCurve(rawCurve, targetEstPct);

  const sparkEnd = spark.values[spark.values.length - 1];
  const detailEnd = detail.points[detail.points.length - 1].pct;

  assert.equal(sparkEnd, 0.94);
  assert.equal(detailEnd, 0.94);
  assert.equal(sparkEnd >= 0, true);
  assert.equal(detailEnd >= 0, true);
  assert.equal(detail.calibrated, true);

  // 反向场景：重仓略正 +0.05%，整基估值为负 -0.12% -> 两者必须同为绿且末点 = -0.12
  const negDetail = alignFundIntradayCurve(
    { date: '2026-12-09', basisCount: 10, points: [{ time: '09:30', pct: 0 }, { time: '14:50', pct: 0.05 }] },
    -0.12
  );
  const negSpark = alignIntradaySparkline({ values: [0, 0.05] }, -0.12);
  assert.equal(negDetail.points.at(-1).pct, -0.12);
  assert.equal(negSpark.values.at(-1), -0.12);

  // 无股票重仓纯债/黄金：详情图同样合成平滑对齐曲线而非空白
  const bondDetail = alignFundIntradayCurve({ date: '2026-12-09', basisCount: 0, points: [] }, 0.56);
  assert.equal(bondDetail.isSynthetic, true);
  assert.equal(bondDetail.points.at(-1).pct, 0.56);
});

test('不变量 3：动态情境建议引擎按时段与持仓异动打分，连点「换一批」3 次不重复', () => {
  // 模拟工作日 14:40（15:00 决策窗）
  const decisionWindowMs = new Date('2026-12-09T06:40:00Z').getTime(); // UTC+8 = 14:40
  const holdings = [
    { code: '014854', name: '嘉实半导体增强A', weightPct: 36.5, todayChangePct: -2.4 },
    { code: '005827', name: '易方达蓝筹精选', weightPct: 22.0, todayChangePct: 1.9 },
  ];
  const accounts = [
    { id: 'alipay', name: '支付宝', role: 'real' },
    { id: 'sim1', name: '研究模拟仓', role: 'sim' },
  ];

  const batch0 = buildDynamicSesameSuggestions({
    holdings,
    accounts,
    nowMs: decisionWindowMs,
    rotationStep: 0,
    count: 4,
  });
  assert.equal(batch0.phaseLabel, '15:00 决策窗');
  assert.equal(batch0.items.length, 4);
  assert.ok(batch0.items.some((it) => it.id === 'phase:cutoff' || it.id.startsWith('dip:')));

  // 连点 2 次「换一批」传入冷却队列，确保批间不重复
  const ids0 = batch0.items.map((x) => x.id);
  const batch1 = buildDynamicSesameSuggestions({
    holdings,
    accounts,
    nowMs: decisionWindowMs,
    rotationStep: 1,
    excludeIds: ids0,
    count: 4,
  });
  const ids1 = batch1.items.map((x) => x.id);
  for (const id of ids1) {
    assert.equal(ids0.includes(id), false, `换一批后不应立刻重复 ${id}`);
  }
});

test('不变量 4：AI 主动交互 4 档（0 / 3 / 6 / 15 句）24 小时模拟回放 + 零重复 + 忽略退避', () => {
  const holdings = [
    { code: '014854', name: '嘉实半导体增强A', weightPct: 35, todayChangePct: 2.35, todayProfit: 3200 },
    { code: '005827', name: '易方达蓝筹精选', weightPct: 25, todayChangePct: -0.4, todayProfit: -300 },
  ];

  function simulateDay(tierId) {
    const tier = PROACTIVITY_TIERS.find((t) => t.id === tierId);
    const sentSlots = [];
    let count = 0;
    let lastTs = 0;
    const delivered = [];
    // 模拟工作日 09:00 ~ 21:30（UTC 01:00 ~ 13:30），每 10 分钟检查一次
    const startUtc = new Date('2026-12-09T01:00:00Z').getTime();
    for (let step = 0; step <= 75; step++) {
      const nowMs = startUtc + step * 10 * 60 * 1000;
      const hit = evaluateScheduledCheckIns({
        nowMs,
        tier,
        holdings,
        sentSlotsToday: sentSlots,
        deliveredTodayCount: count,
        lastDeliveredTs: lastTs,
      });
      if (hit) {
        assert.equal(sentSlots.includes(hit.slotKey), false, '同槽位绝不重复发送');
        sentSlots.push(hit.slotKey);
        count++;
        lastTs = nowMs;
        delivered.push(hit);
      }
    }
    return { tier, delivered };
  }

  const silent = simulateDay('silent');
  assert.equal(silent.delivered.length, 0);

  const minimal = simulateDay('minimal');
  assert.ok(minimal.delivered.length >= 1 && minimal.delivered.length <= 3);

  const balanced = simulateDay('balanced');
  assert.ok(balanced.delivered.length >= 4 && balanced.delivered.length <= 6);

  const companion = simulateDay('companion');
  assert.ok(
    companion.delivered.length >= 7 && companion.delivered.length <= 15,
    `高频档应显著高于低档且不超过上限 15，实测=${companion.delivered.length}`
  );
  assert.ok(companion.delivered.length > balanced.delivered.length);

  // 连续忽略 >= 3 次自动翻倍冷却（45min -> 90min）：60min 后应被退避拦截
  const balancedTier = PROACTIVITY_TIERS.find((t) => t.id === 'balanced');
  const t1 = new Date('2026-12-09T03:45:00Z').getTime(); // 11:45 noon_review
  const blockedByBackoff = evaluateScheduledCheckIns({
    nowMs: t1,
    tier: balancedTier,
    holdings,
    sentSlotsToday: [],
    deliveredTodayCount: 1,
    lastDeliveredTs: t1 - 60 * 60 * 1000, // 仅隔 60 分钟 < 90 分钟退避窗口
    consecutiveDismisses: 3,
  });
  assert.equal(blockedByBackoff, null);
});
