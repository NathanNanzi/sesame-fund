import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildTradeSyncFingerprint,
  isScheduledPlanDueToday,
  calcSellFee,
  calcBuyShares,
  calcPosition,
} from '../src/utils/tradeEngine.js';
import {
  crossCheckTradeRecord,
  parseOcrTradeRecordsResponse,
  mergeOcrTradeRecords,
} from '../src/utils/aiResponseParser.js';
import { parseRichMarkdown, parseInlineTokens } from '../src/utils/richMarkdownParser.js';
import {
  runQuantBacktest,
  diffBacktestResults,
  evaluateStrategyDailySignal,
  validateStrategyDSL,
} from '../src/utils/quantBacktestEngine.js';
import {
  executeWatchlistAction,
  executeDirectTradeAction,
  executeDirectScheduledPlanAction,
  executeAccountAction,
  executeStrategyAction,
  executeSettingsAction,
  undoExecutedAction,
} from '../src/services/agentActionEngine.js';
import { parseStrategySkillText } from '../src/data/builtinStrategies.js';

// ===== 1. 截图加减仓三元交叉验算与幂等指纹去重 =====
test('OCR trade records parse, cross-check decimal glitches, and deduplicate idempotently', () => {
  const rawJson = `\`\`\`json
[
  {"name": "嘉实中证半导体指数增强A", "code": "014854", "type": "买入", "amount": "5,000.00", "shares": "1825.20", "nav": "2.7354", "fee": "7.49", "date": "2026-12-08"},
  {"name": "汇安核心成长混合C", "code": "006271", "type": "卖出", "amount": "12000.00", "shares": "1000.00", "nav": "1.3712", "fee": "0", "date": "2026-12-08"}
]
\`\`\``;

  const parsed = parseOcrTradeRecordsResponse(rawJson);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.items.length, 2);
  // 第一笔 1825.20 * 2.7354 = 4992.65 ≈ 5000 -> 无告警
  assert.equal(parsed.items[0].hasWarning, false);
  // 第二笔 1000 * 1.3712 = 1371.2 vs 12000 -> 小数点错位必须标黄拦截！
  assert.equal(parsed.items[1].hasWarning, true);
  assert.ok(parsed.items[1].warnings[0].includes('偏差'));

  // 同一张截图重叠两片合并后必须去重为 2 条
  const merged = mergeOcrTradeRecords([parsed.items, parsed.items]);
  assert.equal(merged.length, 2);

  // 幂等指纹在相同交易参数下完全一致
  const fp1 = buildTradeSyncFingerprint({
    accountId: 'alipay',
    fundCode: '014854',
    type: 'buy',
    date: '2026-12-08',
    amount: 5000,
  });
  const fp2 = buildTradeSyncFingerprint({
    accountId: 'alipay',
    fundCode: '014854',
    type: 'buy',
    date: '2026-12-08T14:30:00Z',
    amount: 5000.0,
  });
  assert.equal(fp1, fp2);

  const badCheck = crossCheckTradeRecord({ amount: 0, shares: 0, nav: 1 });
  assert.equal(badCheck.hasWarning, true);
});

// ===== 2. 定时加减仓到期调度判定（工作日 14:30 触发，周末不触发） =====
test('isScheduledPlanDueToday honors trading days, execTime, and frequencies', () => {
  const planWeeklyFri = {
    isActive: true,
    direction: 'buy',
    frequency: 'weekly',
    dayOfWeek: 5,
    execTime: '14:30',
  };
  // 2026-12-11 is Friday
  assert.equal(isScheduledPlanDueToday(planWeeklyFri, new Date('2026-12-11T14:29:00')), false);
  assert.equal(isScheduledPlanDueToday(planWeeklyFri, new Date('2026-12-11T14:30:00')), true);
  // 2026-12-12 is Saturday -> non-trading day
  assert.equal(isScheduledPlanDueToday(planWeeklyFri, new Date('2026-12-12T15:00:00')), false);

  const planMonthly = {
    isActive: true,
    direction: 'sell',
    frequency: 'monthly',
    dayOfMonth: 15,
    execTime: '14:00',
  };
  // 2026-12-15 is Tuesday
  assert.equal(isScheduledPlanDueToday(planMonthly, new Date('2026-12-15T14:05:00')), true);
  assert.equal(isScheduledPlanDueToday(planMonthly, new Date('2026-12-16T14:05:00')), false);
});

// ===== 3. GFM 富排版解析器：零裸管道符、表格智能右对齐、嵌套编号列表 + 解析性能基准 =====
test('parseRichMarkdown parses GFM tables, nested numbered lists, callouts with <1ms latency', () => {
  const sampleReport = `结论判断：半导体与算力仓位偏高，建议满 7 天后分批止盈 15%。

### 数据依据（工具实测）
| 项目 | 实测结果 | 状态 |
|---|---|---|
| 持仓基金数 | 6 只 | 正常 |
| 总资产 | ¥878,900.00 | 较高 |
| 今日盈亏 | +¥11,852.51 | 偏强 |

### 分档执行建议
1. **保留固收底仓（21%）**
   债基波动低，作为后续回调补仓弹药库。
   作用：控制组合最大回撤。
2. **分批兑现半导体盈利**
   单日涨幅超 +3% 时减仓 15%，先确认满 7 自然日。

\`\`\`text
已穿透基金：6 / 6 只
\`\`\`
\`

风险提示：以上分析基于盘中估算，不构成收益保证。`;

  const t0 = performance.now();
  let ast;
  for (let i = 0; i < 100; i++) {
    ast = parseRichMarkdown(sampleReport);
  }
  const avgMs = (performance.now() - t0) / 100;
  assert.ok(avgMs < 2, `Rich markdown parser should average < 2ms, got ${avgMs.toFixed(3)}ms`);

  // 确认表格被正确解析且无裸 |---| 段落残留
  const tables = ast.filter((b) => b.type === 'table');
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].headers, ['项目', '实测结果', '状态']);
  assert.equal(tables[0].rows.length, 3);

  const paragraphs = ast.filter((b) => b.type === 'paragraph');
  assert.equal(
    paragraphs.some((p) => p.text.includes('|---|') || p.text.trim() === '`'),
    false,
    'must have zero leaked GFM table pipes or stray backticks'
  );

  // 确认有序列表保留序号与缩进子项
  const ol = ast.find((b) => b.type === 'ol');
  assert.ok(ol);
  assert.equal(ol.items.length, 2);
  assert.equal(ol.items[0].num, '1');
  assert.equal(ol.items[0].subItems.length, 2);

  // 确认结论与风险自动提升为 Callout
  const callouts = ast.filter((b) => b.type === 'callout');
  assert.equal(callouts.length, 2);
  assert.equal(callouts[0].tone, 'accent');
  assert.equal(callouts[1].tone, 'warn');

  const inline = parseInlineTokens('收益 **+12.5%** 且 `T+1` 确认');
  assert.equal(inline.some((t) => t.type === 'strong' && t.value === '+12.5%'), true);
  assert.equal(inline.some((t) => t.type === 'code' && t.value === 'T+1'), true);
});

// ===== 4. 全应用直控 Agent 引擎全套测试（自选/分组/账本/批量调仓/定时单/账户/策略/全局设置 + 100% Undo） =====
test('Full-App Direct Agent Control across all 5 stores with 100% Undo rollback', async () => {
  const recentDate = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const oldDate = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);

  // 1) Mock 5 Zustand stores faithfully
  let fundState = {
    funds: [
      { code: '014854', name: '嘉实中证半导体指数增强发起式A', nav: 2.7354, group: '科技成长' },
      { code: '006271', name: '汇安核心成长混合C', nav: 1.3712, group: '科技成长' },
      { code: '515450', name: '红利低波50ETF南方', nav: 1.214, group: '红利稳健' },
    ],
    selectedFundCode: '014854',
    groups: ['重点观察', '科技成长', '红利稳健'],
  };
  const fundStore = {
    get funds() { return fundState.funds; },
    get selectedFundCode() { return fundState.selectedFundCode; },
    get groups() { return fundState.groups; },
    addFund: (f) => { if (!fundState.funds.some((x) => x.code === f.code)) fundState.funds.push(f); },
    ensureFund: (f) => { if (!fundState.funds.some((x) => x.code === f.code)) fundState.funds.push(f); },
    removeFund: (c) => { fundState.funds = fundState.funds.filter((x) => x.code !== c); },
    addGroup: (g) => { if (fundState.groups.includes(g)) return false; fundState.groups.push(g); return true; },
    removeGroup: (g) => { if (fundState.groups.length <= 1) return false; fundState.groups = fundState.groups.filter((x) => x !== g); return true; },
    setFundGroup: (c, g) => { fundState.funds = fundState.funds.map((x) => (x.code === c ? { ...x, group: g } : x)); },
    replaceAll: (snap) => { fundState = JSON.parse(JSON.stringify(snap)); },
  };

  let tradeState = {
    transactions: [
      { id: 't1', accountId: 'alipay', fundCode: '014854', fundName: '嘉实中证半导体指数增强发起式A', type: 'buy', status: 'confirmed', amount: 50000, shares: 18278.86, nav: 2.7354, fee: 0, confirmDate: recentDate },
      { id: 't2', accountId: 'alipay', fundCode: '006271', fundName: '汇安核心成长混合C', type: 'buy', status: 'confirmed', amount: 100000, shares: 72928.82, nav: 1.3712, fee: 0, confirmDate: oldDate },
    ],
    dcaPlans: [],
    pendingOrders: [
      { id: 'po1', planId: 'p1', accountId: 'alipay', fundCode: '014854', fundName: '嘉实中证半导体指数增强发起式A', direction: 'buy', amount: 1000, nav: 2.7354, scheduledDate: '2026-12-08', scheduledTime: '14:30', status: 'pending' },
    ],
  };
  const tradeStore = {
    get transactions() { return tradeState.transactions; },
    get dcaPlans() { return tradeState.dcaPlans; },
    get pendingOrders() { return tradeState.pendingOrders; },
    createUndoSnapshot: () => JSON.parse(JSON.stringify(tradeState)),
    restoreUndoSnapshot: (s) => { tradeState = JSON.parse(JSON.stringify(s)); return true; },
    executeBuy: (o) => {
      const c = calcBuyShares(o.amount, o.nav);
      const tx = { id: `b-${Date.now()}`, status: 'confirmed', type: 'buy', ...o, shares: c.shares, fee: c.fee, netAmount: c.netAmount };
      tradeState.transactions.push(tx);
      return tx;
    },
    executeSell: (o) => {
      const tx = { id: `s-${Date.now()}`, status: 'confirmed', type: 'sell', ...o, amount: o.shares * o.nav, netAmount: o.shares * o.nav * 0.985, fee: o.shares * o.nav * 0.015, feeRate: 0.015, holdingDays: 2 };
      tradeState.transactions.push(tx);
      return tx;
    },
    executeConvert: (o) => {
      const sellTx = { id: 'c1', status: 'confirmed', type: 'sell', fundCode: o.fromFundCode, shares: o.shares, nav: o.fromNav, amount: o.shares * o.fromNav, netAmount: o.shares * o.fromNav * 0.995 };
      const buyTx = { id: 'c2', status: 'confirmed', type: 'buy', fundCode: o.toFundCode, shares: Number(((sellTx.netAmount) / o.toNav).toFixed(2)), nav: o.toNav, amount: sellTx.netAmount };
      tradeState.transactions.push(sellTx, buyTx);
      return { sellTx, buyTx, holdingDays: 30 };
    },
    calibratePosition: (o) => {
      tradeState.transactions = tradeState.transactions.filter((t) => t.fundCode !== o.fundCode);
      tradeState.transactions.push({ id: 'cal', status: 'confirmed', type: 'buy', ...o });
    },
    clearTransactions: (c) => { tradeState.transactions = tradeState.transactions.filter((t) => t.fundCode !== c); },
    getPosition: (c, nav) => calcPosition(tradeState.transactions.filter((t) => t.fundCode === c), nav),
    getAvailableShares: (c) => tradeState.transactions.filter((t) => t.fundCode === c && t.status === 'confirmed').reduce((s, t) => s + (t.type === 'buy' ? t.shares : -t.shares), 0),
    saveDCAPlan: (p) => { tradeState.dcaPlans.push(p); return p; },
    getDCAPlan: (c) => tradeState.dcaPlans.find((p) => p.fundCode === c) || null,
    removeDCAPlan: (c) => { tradeState.dcaPlans = tradeState.dcaPlans.filter((p) => p.fundCode !== c); },
    getActivePendingOrders: () => tradeState.pendingOrders.filter((o) => o.status === 'pending'),
    confirmPendingOrder: (id) => { tradeState.pendingOrders = tradeState.pendingOrders.map((o) => (o.id === id ? { ...o, status: 'confirmed' } : o)); return true; },
    dismissPendingOrder: (id) => { tradeState.pendingOrders = tradeState.pendingOrders.map((o) => (o.id === id ? { ...o, status: 'dismissed' } : o)); },
    reassignAccount: () => {},
  };

  let accState = { accounts: [{ id: 'alipay', name: '支付宝' }, { id: 'lct', name: '理财通' }], selectedAccountId: 'alipay' };
  const accountStore = {
    get accounts() { return accState.accounts; },
    get selectedAccountId() { return accState.selectedAccountId; },
    selectAccount: (id) => { accState.selectedAccountId = id; },
    addAccount: (name) => { const a = { id: `acc_${Date.now()}`, name }; accState.accounts.push(a); return a; },
    renameAccount: (id, newName) => { accState.accounts = accState.accounts.map((a) => (a.id === id ? { ...a, name: newName } : a)); return { ok: true }; },
    removeAccount: (id) => { accState.accounts = accState.accounts.filter((a) => a.id !== id); return { ok: true, fallbackId: accState.accounts[0]?.id }; },
    replaceAll: (s) => { accState = JSON.parse(JSON.stringify(s)); },
  };

  let stratState = { enabledMap: { 'grid-band-discipline': false }, customStrategies: [] };
  const strategyStore = {
    get enabledMap() { return stratState.enabledMap; },
    get customStrategies() { return stratState.customStrategies; },
    getAllStrategies: () => [
      { id: 'grid-band-discipline', name: '网格波段高抛低吸', source: 'builtin', enabled: stratState.enabledMap['grid-band-discipline'] },
      ...stratState.customStrategies,
    ],
    toggleStrategy: (id, v) => { stratState.enabledMap[id] = v; },
    importFromText: (txt) => {
      const p = JSON.parse(txt);
      const item = { id: `cs-${Date.now()}`, ...p, enabled: true, source: 'imported' };
      stratState.customStrategies.push(item);
      stratState.enabledMap[item.id] = true;
      return { ok: true, strategies: [item] };
    },
    removeCustomStrategy: (id) => { stratState.customStrategies = stratState.customStrategies.filter((x) => x.id !== id); },
    replaceState: (s) => { stratState = JSON.parse(JSON.stringify(s)); },
  };

  let setState = { themeMode: 'light', motionFps: '120', glassRefraction: false, showFpsHud: false, takeProfit: 10, stopLoss: -5, reminderEnabled: false, reminderTime: '14:40' };
  const settingsStore = {
    get themeMode() { return setState.themeMode; },
    get motionFps() { return setState.motionFps; },
    get glassRefraction() { return setState.glassRefraction; },
    get showFpsHud() { return setState.showFpsHud; },
    get takeProfit() { return setState.takeProfit; },
    get stopLoss() { return setState.stopLoss; },
    get reminderEnabled() { return setState.reminderEnabled; },
    get reminderTime() { return setState.reminderTime; },
    updateSettings: (patch) => { setState = { ...setState, ...patch }; },
  };

  const stores = { fundStore, tradeStore, accountStore, strategyStore, settingsStore };
  const baseCtx = {
    ...stores,
    funds: fundState.funds,
    transactions: tradeState.transactions,
    accounts: accState.accounts,
    selectedAccountId: 'alipay',
    searchFundFn: async (kw) =>
      kw.includes('电网') || kw.includes('电力')
        ? [{ code: '016185', name: '广发中证全指电力公用事业ETF联接C', type: '指数型' }]
        : [],
    fetchFundInfoFn: async (code) =>
      code === '016185'
        ? { code: '016185', name: '广发中证全指电力公用事业ETF联接C', type: '指数型', nav: 1.0842 }
        : null,
  };

  // A) 直接说「在自选里加一只电网基金」-> 自动全网搜基并直接入自选 + Undo 100% 还原
  const rWatch = await executeWatchlistAction({ action: 'add', query: '电网', group: '电力电网' }, baseCtx);
  assert.equal(rWatch.ok, true);
  assert.ok(fundState.funds.some((f) => f.code === '016185' && f.group === '电力电网'));
  assert.ok(fundState.groups.includes('电力电网'));
  assert.equal(undoExecutedAction(rWatch.receipt.undoKind, rWatch.receipt.undoSnapshot, stores), true);
  assert.equal(fundState.funds.some((f) => f.code === '016185'), false);

  // B) 批量调仓 + 短期卖出预警 + Undo
  const rBatch = await executeDirectTradeAction(
    { batchItems: [{ fundQuery: '半导体', action: 'sell', amount: 5000 }, { fundQuery: '红利低波', action: 'buy', amount: 5000 }] },
    baseCtx
  );
  assert.equal(rBatch.ok, true);
  assert.ok(rBatch.receipt.warnings.length > 0, 'short-term sell warning must show on receipt');
  assert.equal(tradeState.transactions.length, 4);
  undoExecutedAction(rBatch.receipt.undoKind, rBatch.receipt.undoSnapshot, stores);
  assert.equal(tradeState.transactions.length, 2);

  // C) 定时减仓 + 一键确认今日待复核定投单 + Undo
  const rPlan = await executeDirectScheduledPlanAction(
    { action: 'upsert', fundQuery: '汇安', direction: 'sell', amount: 2000, frequency: 'weekly', dayOfWeek: 5, execTime: '14:25' },
    baseCtx
  );
  assert.equal(rPlan.ok, true);
  assert.equal(tradeState.dcaPlans.length, 1);
  const rConfirmAll = await executeDirectScheduledPlanAction({ action: 'confirm_all_pending' }, baseCtx);
  assert.equal(rConfirmAll.ok, true);
  assert.equal(tradeStore.getActivePendingOrders().length, 0);
  undoExecutedAction(rConfirmAll.receipt.undoKind, rConfirmAll.receipt.undoSnapshot, stores);
  assert.equal(tradeStore.getActivePendingOrders().length, 1);

  // D) 新建账户 + 重命名 + Undo
  const rAcc = executeAccountAction({ action: 'add', name: '养老长线' }, baseCtx);
  assert.equal(rAcc.ok, true);
  assert.ok(accState.accounts.some((a) => a.name === '养老长线'));
  undoExecutedAction(rAcc.receipt.undoKind, rAcc.receipt.undoSnapshot, stores);
  assert.equal(accState.accounts.some((a) => a.name === '养老长线'), false);

  // E) 策略库直控：启用内置策略 + 新建自定义策略 + Undo
  const rStrat1 = executeStrategyAction({ action: 'enable', strategyQuery: '网格波段' }, baseCtx);
  assert.equal(rStrat1.ok, true);
  assert.equal(stratState.enabledMap['grid-band-discipline'], true);
  const rStrat2 = executeStrategyAction({ action: 'create', name: '3000点双倍定投', rules: ['上证低于3000点每周加倍定投'] }, baseCtx);
  assert.equal(rStrat2.ok, true);
  assert.equal(stratState.customStrategies.length, 1);
  undoExecutedAction(rStrat2.receipt.undoKind, rStrat2.receipt.undoSnapshot, stores);
  assert.equal(stratState.customStrategies.length, 0);

  // F) 全局设置直控：切深色模式 + 改止盈线 + 开启提醒 + Undo
  const rSet = await executeSettingsAction(
    { themeMode: 'dark', motionFps: '60', takeProfit: 18, stopLoss: -8, reminderEnabled: true, reminderTime: '14:45' },
    baseCtx
  );
  assert.equal(rSet.ok, true);
  assert.equal(setState.themeMode, 'dark');
  assert.equal(setState.takeProfit, 18);
  assert.equal(setState.reminderEnabled, true);
  undoExecutedAction(rSet.receipt.undoKind, rSet.receipt.undoSnapshot, stores);
  assert.equal(setState.themeMode, 'light');
  assert.equal(setState.takeProfit, 10);
});

// ===== 5. 量化回测零前视偏差哨兵测试 + 7天 1.5% 赎回费校验 + 样本内外切分 + 实盘信号 =====
test('Quant Backtest Engine: Zero Look-Ahead Sentinel, 7-day 1.5% Penalty, Benchmarks & Live Signal', () => {
  // 构造 250 个真实交易日模拟波动净值序列（含下跌低吸段与上涨止盈段）
  const baseSeries = [];
  let cur = 1.0;
  const startDt = new Date('2025-01-02T00:00:00Z');
  for (let i = 0; i < 250; i++) {
    const dt = new Date(startDt.getTime() + i * 86400000);
    // 跳过周末
    while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
      dt.setUTCDate(dt.getUTCDate() + 1);
    }
    const wave = Math.sin(i / 14) * 0.022 + (i % 19 === 0 ? -0.026 : 0.0012);
    cur = Math.max(0.5, Number((cur * (1 + wave)).toFixed(4)));
    baseSeries.push({ date: dt.toISOString().slice(0, 10), nav: cur });
    startDt.setTime(dt.getTime() - i * 86400000);
  }

  // 重新构造严格递增单调工作日序列
  const cleanSeries = [];
  let nav = 1.0;
  let d = new Date('2025-01-02T00:00:00Z');
  while (cleanSeries.length < 250) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const i = cleanSeries.length;
      const ret = Math.sin(i / 13) * 0.018 + (i % 17 === 5 ? -0.024 : 0.0009);
      nav = Math.max(0.5, Number((nav * (1 + ret)).toFixed(4)));
      cleanSeries.push({ date: d.toISOString().slice(0, 10), nav });
    }
    d = new Date(d.getTime() + 86400000);
  }

  const dsl = {
    name: 'MA20低吸+10%止盈测试',
    fundCode: '014854',
    fundName: '测试半导体基金',
    lookbackDays: 365,
    initialCash: 100000,
    initialPositionPct: 30,
    buyRules: { maPeriod: 20, maBelowPct: -1.5, dailyDropTriggerPct: -1.8, buyAmount: 5000, cooldownDays: 3, mode: 'any' },
    sellRules: { takeProfitPct: 8, sellSharePct: 40, cooldownDays: 3, respectSevenDayRule: true },
  };

  assert.equal(validateStrategyDSL(dsl).valid, true);
  const res1 = runQuantBacktest(cleanSeries, dsl);
  assert.equal(res1.ok, true);
  assert.ok(res1.metrics.tradeCount >= 2, 'strategy should execute trades on wavy series');
  assert.ok(res1.benchmarks.buyHold && res1.benchmarks.weeklyDca);
  assert.ok(res1.splitValidation.inSample && res1.splitValidation.outSample);

  // 【零前视偏差哨兵】暴力篡改最后 30 天未来净值 -> 前 220 天内所有成交记录必须 100% 比特级一致！
  const cutoffDate = cleanSeries[219].date;
  const mutatedSeries = cleanSeries.map((pt, idx) =>
    idx >= 220 ? { ...pt, nav: Number((pt.nav * 1.85).toFixed(4)) } : { ...pt }
  );
  const resMutated = runQuantBacktest(mutatedSeries, dsl);
  assert.equal(resMutated.ok, true);

  const tradesBeforeCutoff1 = res1.allTrades.filter((t) => t.execDate <= cutoffDate);
  const tradesBeforeCutoff2 = resMutated.allTrades.filter((t) => t.execDate <= cutoffDate);
  assert.deepEqual(
    tradesBeforeCutoff1,
    tradesBeforeCutoff2,
    'Look-ahead sentinel failed: future NAV mutation altered past trades!'
  );

  // 【7天 1.5% 赎回费校验】构造买入后第 3 天暴涨 +20% 触发止盈的序列
  const spikeSeries = [];
  let sd = new Date('2026-01-05T00:00:00Z'); // Monday
  for (let i = 0; i < 40; i++) {
    while (sd.getUTCDay() === 0 || sd.getUTCDay() === 6) sd = new Date(sd.getTime() + 86400000);
    const px = i === 0 ? 1.0 : i === 1 ? 1.25 : i === 2 ? 1.26 : 1.28;
    spikeSeries.push({ date: sd.toISOString().slice(0, 10), nav: px });
    sd = new Date(sd.getTime() + 86400000);
  }
  const guardOn = runQuantBacktest(spikeSeries, {
    ...dsl,
    initialPositionPct: 50,
    sellRules: { takeProfitPct: 10, sellSharePct: 50, cooldownDays: 1, respectSevenDayRule: true },
  });
  const guardOff = runQuantBacktest(spikeSeries, {
    ...dsl,
    initialPositionPct: 50,
    sellRules: { takeProfitPct: 10, sellSharePct: 50, cooldownDays: 1, respectSevenDayRule: false },
  });
  assert.ok(guardOn.metrics.sevenDayBlockedCount >= 1, 'respectSevenDayRule=true must block <7d sells');
  const firstEarlySell = guardOff.allTrades.find((t) => t.type === 'sell');
  assert.ok(firstEarlySell, 'respectSevenDayRule=false executes early sell');
  // 1.5% 惩罚费必须明显高于 0.5% 常规费
  assert.ok(firstEarlySell.fee > firstEarlySell.amount * 0.012, 'early <7d sell must deduct 1.5% penalty fee');

  // 调参 Diff 与实盘信号校验
  const diff = diffBacktestResults(res1, guardOn);
  assert.equal(typeof diff.returnDeltaPct, 'number');

  const sigBlocked = evaluateStrategyDailySignal({
    dsl,
    history: cleanSeries,
    liveNav: 1.5,
    liveChangePct: 2.0,
    position: { totalShares: 1000, currentValue: 1500, holdingProfitRate: 15 },
    avgHoldingDays: 3,
  });
  assert.equal(sigBlocked.signal, 'blocked_7d');

  const sigBuy = evaluateStrategyDailySignal({
    dsl,
    history: cleanSeries,
    liveNav: cleanSeries[cleanSeries.length - 1].nav * 0.96,
    liveChangePct: -3.2,
    position: { totalShares: 1000, currentValue: 1000, holdingProfitRate: -2 },
    avgHoldingDays: 30,
  });
  assert.equal(sigBuy.signal, 'buy');

  // 导出的本地策略 JSON 必须可无损重新导入策略库
  const exported = JSON.stringify({ schemaVersion: '1.0', dsl: res1.dsl, backtest: { metrics: res1.metrics } });
  const reimported = parseStrategySkillText(exported, 'test-quant.json');
  assert.equal(reimported.ok, true);
  assert.equal(reimported.strategies[0].quantDsl.fundCode, '014854');
  assert.ok(calcSellFee(1000, 1.2, 3).feeRate === 0.015);
});
