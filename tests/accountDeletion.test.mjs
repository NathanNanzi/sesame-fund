/**
 * 账户删除数据隔离回归测试（复现：支付宝 87万 + 另一账户 300万，删掉 300万账户后支付宝被错并成 387万）
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeAccountAction,
  undoExecutedAction,
  resolveAccountTarget,
} from '../src/services/agentActionEngine.js';
import { computePortfolioSummaryData } from '../src/utils/fundAnalyticsCore.js';
import { calcPosition } from '../src/utils/tradeEngine.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function buildStoresWith87wAnd300w() {
  const funds = [
    { code: '006271', name: '汇安核心成长混合C', nav: 2.0, gsz: 2.0, dailyChange: 0, navDate: '2026-12-08' },
    { code: '014854', name: '嘉实中证半导体指数增强发起式A', nav: 3.0, gsz: 3.0, dailyChange: 0, navDate: '2026-12-08' },
  ];

  let accState = {
    accounts: [
      { id: 'alipay', name: '支付宝', color: '#007aff', badge: '支', role: 'real' },
      { id: 'acc_sim_300w', name: '模拟300万', color: '#ff9500', badge: '模', role: 'sim' },
    ],
    selectedAccountId: 'all',
  };

  let tradeState = {
    transactions: [
      {
        id: 'tx_alipay_87w',
        accountId: 'alipay',
        fundCode: '006271',
        fundName: '汇安核心成长混合C',
        type: 'buy',
        status: 'confirmed',
        amount: 870000,
        shares: 435000,
        nav: 2.0,
        fee: 0,
        confirmDate: '2026-11-01',
      },
      {
        id: 'tx_sim_300w',
        accountId: 'acc_sim_300w',
        fundCode: '014854',
        fundName: '嘉实中证半导体指数增强发起式A',
        type: 'buy',
        status: 'confirmed',
        amount: 3000000,
        shares: 1000000,
        nav: 3.0,
        fee: 0,
        confirmDate: '2026-11-01',
      },
    ],
    dcaPlans: [
      { id: 'dca_alipay', accountId: 'alipay', fundCode: '006271', amount: 1000, isActive: true },
      { id: 'dca_sim', accountId: 'acc_sim_300w', fundCode: '014854', amount: 5000, isActive: true },
    ],
    pendingOrders: [
      { id: 'po_alipay', accountId: 'alipay', fundCode: '006271', status: 'pending', amount: 1000 },
      { id: 'po_sim', accountId: 'acc_sim_300w', fundCode: '014854', status: 'pending', amount: 5000 },
    ],
    historicalPnl: [
      { id: 'hp_alipay', accountId: 'alipay', granularity: 'month', periodKey: '2026-11', amount: 12000 },
      { id: 'hp_sim', accountId: 'acc_sim_300w', granularity: 'month', periodKey: '2026-11', amount: 88000 },
    ],
  };

  const accountStore = {
    get accounts() { return accState.accounts; },
    get selectedAccountId() { return accState.selectedAccountId; },
    selectAccount: (id) => { accState.selectedAccountId = id || 'all'; },
    removeAccount: (id) => {
      if (accState.accounts.length <= 1) return { ok: false, fallbackId: null };
      const remaining = accState.accounts.filter((a) => a.id !== id);
      if (remaining.length === accState.accounts.length) return { ok: false, fallbackId: null };
      const fallbackId = remaining[0]?.id || null;
      accState = {
        accounts: remaining,
        selectedAccountId: accState.selectedAccountId === id ? 'all' : accState.selectedAccountId,
      };
      return { ok: true, fallbackId };
    },
    replaceAll: (next) => {
      accState = {
        accounts: next.accounts.map((a) => ({ ...a })),
        selectedAccountId: next.selectedAccountId || 'all',
      };
    },
  };

  const tradeStore = {
    get transactions() { return tradeState.transactions; },
    get dcaPlans() { return tradeState.dcaPlans; },
    get pendingOrders() { return tradeState.pendingOrders; },
    get historicalPnl() { return tradeState.historicalPnl; },
    createUndoSnapshot: () => JSON.parse(JSON.stringify(tradeState)),
    restoreUndoSnapshot: (snap) => {
      tradeState = JSON.parse(JSON.stringify(snap));
      return true;
    },
    getPosition: (code, nav, yNav = 0, navDate = null, accountId = 'all') =>
      calcPosition(
        tradeState.transactions.filter(
          (tx) => tx.fundCode === code && (accountId === 'all' || (tx.accountId || 'alipay') === accountId)
        ),
        nav,
        yNav,
        navDate
      ),
    reassignAccount: (fromAccountId, toAccountId = 'alipay') => {
      tradeState = {
        transactions: tradeState.transactions.map((tx) =>
          (tx.accountId || 'alipay') === fromAccountId ? { ...tx, accountId: toAccountId } : tx
        ),
        dcaPlans: tradeState.dcaPlans.map((p) =>
          (p.accountId || 'alipay') === fromAccountId ? { ...p, accountId: toAccountId } : p
        ),
        pendingOrders: tradeState.pendingOrders.map((o) =>
          (o.accountId || 'alipay') === fromAccountId ? { ...o, accountId: toAccountId } : o
        ),
        historicalPnl: tradeState.historicalPnl.map((h) =>
          (h.accountId || 'alipay') === fromAccountId ? { ...h, accountId: toAccountId } : h
        ),
      };
    },
    removeAccountData: (accountId) => {
      if (!accountId || accountId === 'all') {
        return { removedTransactions: 0, removedDcaPlans: 0, removedPendingOrders: 0, removedHistoricalPnl: 0, totalRemoved: 0 };
      }
      const next = {
        transactions: tradeState.transactions.filter((tx) => (tx.accountId || 'alipay') !== accountId),
        dcaPlans: tradeState.dcaPlans.filter((p) => (p.accountId || 'alipay') !== accountId),
        pendingOrders: tradeState.pendingOrders.filter((o) => (o.accountId || 'alipay') !== accountId),
        historicalPnl: tradeState.historicalPnl.filter((h) => (h.accountId || 'alipay') !== accountId),
      };
      const removedTransactions = tradeState.transactions.length - next.transactions.length;
      const removedDcaPlans = tradeState.dcaPlans.length - next.dcaPlans.length;
      const removedPendingOrders = tradeState.pendingOrders.length - next.pendingOrders.length;
      const removedHistoricalPnl = tradeState.historicalPnl.length - next.historicalPnl.length;
      tradeState = next;
      return {
        removedTransactions,
        removedDcaPlans,
        removedPendingOrders,
        removedHistoricalPnl,
        totalRemoved: removedTransactions + removedDcaPlans + removedPendingOrders + removedHistoricalPnl,
      };
    },
  };

  return { funds, accountStore, tradeStore };
}

test('删除 300万账户时：支付宝保持 87万不变，总资产从 387万降至 87万，且支持一键撤销恢复', () => {
  const { funds, accountStore, tradeStore } = buildStoresWith87wAnd300w();

  // 删除前校验：全部 387万，支付宝 87万
  const beforeAll = computePortfolioSummaryData({
    funds,
    transactions: tradeStore.transactions,
    dcaPlans: tradeStore.dcaPlans,
    accounts: accountStore.accounts,
    accountId: 'all',
    getPosition: tradeStore.getPosition,
  });
  const beforeAlipay = computePortfolioSummaryData({
    funds,
    transactions: tradeStore.transactions,
    dcaPlans: tradeStore.dcaPlans,
    accounts: accountStore.accounts,
    accountId: 'alipay',
    getPosition: tradeStore.getPosition,
  });
  assert.equal(beforeAll.totalAsset, 3870000);
  assert.equal(beforeAlipay.totalAsset, 870000);

  // 删除 300万模拟账户（默认删除，不得把钱并入支付宝！）
  const res = executeAccountAction(
    { action: 'remove', accountName: '模拟300万' },
    { accountStore, tradeStore }
  );
  assert.equal(res.ok, true);
  assert.equal(accountStore.accounts.length, 1);
  assert.equal(accountStore.accounts[0].id, 'alipay');

  // 删除后核心断言：支付宝仍为 87万，总资产也降至 87万，被删账户的流水/定投/待执行单/历史收益全部清空
  const afterAll = computePortfolioSummaryData({
    funds,
    transactions: tradeStore.transactions,
    dcaPlans: tradeStore.dcaPlans,
    accounts: accountStore.accounts,
    accountId: 'all',
    getPosition: tradeStore.getPosition,
  });
  const afterAlipay = computePortfolioSummaryData({
    funds,
    transactions: tradeStore.transactions,
    dcaPlans: tradeStore.dcaPlans,
    accounts: accountStore.accounts,
    accountId: 'alipay',
    getPosition: tradeStore.getPosition,
  });
  assert.equal(afterAlipay.totalAsset, 870000, '删除 300万账户后，支付宝必须保持 87万，不能变成 387万');
  assert.equal(afterAll.totalAsset, 870000, '删除 300万账户后，全部账户总资产必须降至 87万');
  assert.equal(tradeStore.transactions.length, 1);
  assert.equal(tradeStore.dcaPlans.length, 1);
  assert.equal(tradeStore.pendingOrders.length, 1);
  assert.equal(tradeStore.historicalPnl.length, 1);

  // 一键撤销后必须完整恢复 387万与原账户
  const undone = undoExecutedAction(res.receipt.undoKind, res.receipt.undoSnapshot, {
    accountStore,
    tradeStore,
  });
  assert.equal(undone, true);
  assert.equal(accountStore.accounts.length, 2);
  const restoredAll = computePortfolioSummaryData({
    funds,
    transactions: tradeStore.transactions,
    dcaPlans: tradeStore.dcaPlans,
    accounts: accountStore.accounts,
    accountId: 'all',
    getPosition: tradeStore.getPosition,
  });
  assert.equal(restoredAll.totalAsset, 3870000);
});

test('删除不存在的账户名时不得误删支付宝，严格拒绝并返回错误', () => {
  const { accountStore, tradeStore } = buildStoresWith87wAnd300w();
  assert.equal(resolveAccountTarget('拼写错误的账户', accountStore.accounts, null), null);

  const res = executeAccountAction(
    { action: 'remove', accountName: '拼写错误的账户' },
    { accountStore, tradeStore }
  );
  assert.equal(res.ok, false);
  assert.equal(accountStore.accounts.length, 2);
  assert.equal(tradeStore.transactions.length, 2);
});

test('真实 useTradeStore.removeAccountData 与 useAccountStore.removeAccount 联动清除数据不污染其他账户', async () => {
  globalThis.localStorage = createMemoryStorage();
  const [{ default: useAccountStore }, { default: useTradeStore }] = await Promise.all([
    import('../src/store/useAccountStore.js'),
    import('../src/store/useTradeStore.js'),
  ]);

  useAccountStore.getState().replaceAll({
    accounts: [
      { id: 'alipay', name: '支付宝', color: '#007aff', badge: '支', role: 'real' },
      { id: 'acc_300w', name: '模拟300万', color: '#ff9500', badge: '模', role: 'sim' },
    ],
    selectedAccountId: 'all',
  });
  useTradeStore.getState().replaceAll({
    transactions: [
      { id: 't1', accountId: 'alipay', fundCode: '006271', type: 'buy', status: 'confirmed', amount: 870000, shares: 435000, nav: 2.0, fee: 0, confirmDate: '2026-11-01' },
      { id: 't2', accountId: 'acc_300w', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 3000000, shares: 1000000, nav: 3.0, fee: 0, confirmDate: '2026-11-01' },
    ],
    dcaPlans: [
      { id: 'p1', accountId: 'alipay', fundCode: '006271', amount: 1000, isActive: true },
      { id: 'p2', accountId: 'acc_300w', fundCode: '014854', amount: 5000, isActive: true },
    ],
    pendingOrders: [
      { id: 'o1', accountId: 'alipay', fundCode: '006271', status: 'pending', amount: 1000 },
      { id: 'o2', accountId: 'acc_300w', fundCode: '014854', status: 'pending', amount: 5000 },
    ],
    historicalPnl: [
      { id: 'h1', accountId: 'alipay', granularity: 'month', periodKey: '2026-11', amount: 12000 },
      { id: 'h2', accountId: 'acc_300w', granularity: 'month', periodKey: '2026-11', amount: 88000 },
    ],
  });

  // 安全守卫：传入 'all' 不得误清空全部账户
  const guardRes = useTradeStore.getState().removeAccountData('all');
  assert.equal(guardRes.totalRemoved, 0);
  assert.equal(useTradeStore.getState().transactions.length, 2);

  // 正常删除 300万账户
  const removed = useTradeStore.getState().removeAccountData('acc_300w');
  const accRes = useAccountStore.getState().removeAccount('acc_300w');
  assert.equal(accRes.ok, true);
  assert.equal(removed.removedTransactions, 1);
  assert.equal(removed.removedDcaPlans, 1);
  assert.equal(removed.removedPendingOrders, 1);
  assert.equal(removed.removedHistoricalPnl, 1);
  assert.equal(removed.totalRemoved, 4);

  const state = useTradeStore.getState();
  assert.equal(state.transactions.length, 1);
  assert.equal(state.transactions[0].accountId, 'alipay');
  assert.equal(state.transactions[0].amount, 870000);
  assert.equal(state.dcaPlans.length, 1);
  assert.equal(state.pendingOrders.length, 1);
  assert.equal(state.historicalPnl.length, 1);
});

test('仅当显式指定合法 mergeIntoAccountName 时才合并流水，目标无效时直接拒绝', () => {
  const { accountStore, tradeStore } = buildStoresWith87wAnd300w();

  // 无效合并目标必须拒绝且不删账户
  const badRes = executeAccountAction(
    { action: 'remove', accountName: '模拟300万', mergeIntoAccountName: '不存在的账户' },
    { accountStore, tradeStore }
  );
  assert.equal(badRes.ok, false);
  assert.equal(accountStore.accounts.length, 2);
  assert.equal(tradeStore.transactions.length, 2);

  // 显式要求合并至支付宝才允许合并
  const okRes = executeAccountAction(
    { action: 'remove', accountName: '模拟300万', mergeIntoAccountName: '支付宝' },
    { accountStore, tradeStore }
  );
  assert.equal(okRes.ok, true);
  assert.equal(accountStore.accounts.length, 1);
  assert.equal(tradeStore.transactions.length, 2);
  assert.ok(tradeStore.transactions.every((t) => t.accountId === 'alipay'));
});
