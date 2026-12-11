import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateProactiveInsights } from '../src/services/proactiveAgentEngine.js';
import {
  executeAccountAction,
  executeHistoricalPnlAction,
  undoExecutedAction,
} from '../src/services/agentActionEngine.js';

function createMockAccountStore() {
  let accounts = [
    { id: 'alipay', name: '支付宝', color: '#007aff', badge: '支', role: 'unset' },
    { id: 'tiantian', name: '天天基金', color: '#ff9500', badge: '天', role: 'unset' },
  ];
  let selectedAccountId = 'all';
  return {
    get accounts() { return accounts; },
    get selectedAccountId() { return selectedAccountId; },
    selectAccount(id) { selectedAccountId = id; },
    setAccountRole(id, role) {
      accounts = accounts.map((a) => (a.id === id ? { ...a, role } : a));
      return { ok: true, role };
    },
    addAccount(name, color, role = 'unset') {
      const acc = { id: `acc_${accounts.length}`, name, color: color || '#007aff', badge: name[0], role };
      accounts = [...accounts, acc];
      return acc;
    },
    replaceAll({ accounts: nextA, selectedAccountId: nextS }) {
      accounts = nextA;
      selectedAccountId = nextS;
    },
  };
}

function createMockTradeStore() {
  let transactions = [];
  let dcaPlans = [];
  let pendingOrders = [];
  let historicalPnl = [];

  return {
    get transactions() { return transactions; },
    get dcaPlans() { return dcaPlans; },
    get pendingOrders() { return pendingOrders; },
    get historicalPnl() { return historicalPnl; },
    createUndoSnapshot() {
      return {
        transactions: transactions.map((x) => ({ ...x })),
        dcaPlans: dcaPlans.map((x) => ({ ...x })),
        pendingOrders: pendingOrders.map((x) => ({ ...x })),
        historicalPnl: historicalPnl.map((x) => ({ ...x })),
      };
    },
    restoreUndoSnapshot(snap) {
      transactions = snap.transactions;
      dcaPlans = snap.dcaPlans;
      pendingOrders = snap.pendingOrders;
      historicalPnl = snap.historicalPnl;
      return true;
    },
    upsertHistoricalPnl(items, defaultAcc = 'alipay', source = 'agent') {
      const out = [];
      for (const item of items) {
        const key = String(item.periodKey || '').trim().replace(/[年/.]/g, '-').replace(/[月日]/g, '').replace(/-+$/g, '');
        const parts = key.split('-').filter(Boolean);
        const granularity = parts.length >= 3 ? 'day' : parts.length === 2 ? 'month' : 'year';
        const normKey =
          granularity === 'day'
            ? `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
            : granularity === 'month'
              ? `${parts[0]}-${parts[1].padStart(2, '0')}`
              : parts[0];
        const rec = {
          id: `hp-${normKey}`,
          accountId: item.accountId || defaultAcc,
          granularity,
          periodKey: normKey,
          amount: Number(item.amount),
          returnRate: item.returnRate ?? null,
          note: item.note || '',
          source,
        };
        const idx = historicalPnl.findIndex(
          (x) => x.accountId === rec.accountId && x.granularity === rec.granularity && x.periodKey === rec.periodKey
        );
        if (idx >= 0) historicalPnl[idx] = rec;
        else historicalPnl.push(rec);
        out.push(rec);
      }
      return out;
    },
    removeHistoricalPnl({ accountId, periodKey }) {
      historicalPnl = historicalPnl.filter(
        (x) => !(x.periodKey === periodKey && (!accountId || x.accountId === accountId))
      );
    },
  };
}

test('Proactive engine handles cold-start, account role, historical PnL, quant signals, 7-day brake & cooldowns', () => {
  const now = new Date('2026-12-08T06:35:00Z'); // 14:35 China time (Tuesday)

  // 1) Empty portfolio -> cold-start onboarding
  const cold = evaluateProactiveInsights({
    funds: [],
    transactions: [],
    accounts: [{ id: 'alipay', name: '支付宝', role: 'unset' }],
    now,
  });
  assert.equal(cold[0]?.category, 'onboarding');

  // 2) Held fund in unset account with no historical PnL -> surfaces account_role & historical_pnl
  const funds = [{ code: '014854', name: '嘉实半导体', nav: 2.8, dailyChange: 2.3 }];
  const txs = [
    {
      id: 't1',
      fundCode: '014854',
      fundName: '嘉实半导体',
      type: 'buy',
      amount: 10000,
      shares: 4000, // cost 2.5, current value 11200 -> +12% profit!
      nav: 2.5,
      status: 'confirmed',
      confirmDate: '2026-12-06', // 2 days ago (< 7 days)
      accountId: 'alipay',
    },
  ];
  const accounts = [{ id: 'alipay', name: '支付宝', role: 'unset' }];

  const active = evaluateProactiveInsights({
    funds,
    transactions: txs,
    historicalPnl: [],
    accounts,
    settings: { takeProfit: 10, stopLoss: -5 },
    now,
  });
  // Hit +12% takeProfit while < 7d -> 7-day fee brake fires first (notifiable=false!)
  assert.equal(active[0]?.category, 'quant_signal');
  assert.equal(active[0]?.notifiable, false);
  assert.match(active[0]?.eyebrow, /7天费率刹车/);
  assert.ok(active.some((i) => i.category === 'account_role' && i.inlineRolePicker));
  assert.ok(active.some((i) => i.category === 'historical_pnl'));

  // 3) Once real role tagged & holding >= 7d & quant buy signal hits -> notifiable high-priority quant signal!
  const txsOld = [{ ...txs[0], confirmDate: '2026-11-20' }];
  const withQuant = evaluateProactiveInsights({
    funds,
    transactions: txsOld,
    historicalPnl: [{ accountId: 'alipay', granularity: 'month', periodKey: '2026-10', amount: 1200 }],
    accounts: [{ id: 'alipay', name: '支付宝', role: 'real' }],
    quantSignalsByFund: {
      '014854': [
        {
          skillId: 'q1',
          skillName: 'MA20低吸网格',
          signal: 'buy',
          label: '触发加仓信号',
          reason: '低于 MA20 2.5%，建议 15:00 前加仓 ¥2000',
          suggestedAmount: 2000,
        },
      ],
    },
    now,
  });
  assert.equal(withQuant[0]?.category, 'quant_signal');
  assert.equal(withQuant[0]?.notifiable, true);
  assert.match(withQuant[0]?.eyebrow, /实盘/);
  assert.ok(!withQuant.some((i) => i.category === 'account_role'));
  assert.ok(!withQuant.some((i) => i.category === 'historical_pnl'));

  // 4) Muted category + snoozed trigger strictly suppressed
  const suppressed = evaluateProactiveInsights({
    funds,
    transactions: txsOld,
    accounts: [{ id: 'alipay', name: '支付宝', role: 'real' }],
    quantSignalsByFund: {
      '014854': [{ skillId: 'q1', skillName: 'MA20', signal: 'buy', label: '买', reason: 'test' }],
    },
    proactivePrefs: {
      enabled: true,
      mutedCategories: ['quant_signal'],
    },
    now,
  });
  assert.ok(!suppressed.some((i) => i.category === 'quant_signal'));
});

test('Agent direct tools manage account roles and historical PnL with 100% Undo rollback', () => {
  const accountStore = createMockAccountStore();
  const tradeStore = createMockTradeStore();

  // 1) Set account role -> real, then undo
  const roleRes = executeAccountAction(
    { action: 'set_role', accountName: '支付宝', role: 'real' },
    { accountStore, tradeStore }
  );
  assert.equal(roleRes.ok, true);
  assert.equal(accountStore.accounts.find((a) => a.id === 'alipay').role, 'real');

  const undoneRole = undoExecutedAction(roleRes.receipt.undoKind, roleRes.receipt.undoSnapshot, {
    accountStore,
    tradeStore,
  });
  assert.equal(undoneRole, true);
  assert.equal(accountStore.accounts.find((a) => a.id === 'alipay').role, 'unset');

  // 2) Batch upsert historical PnL (month + year + day), query, and undo
  const hpRes = executeHistoricalPnlAction(
    {
      action: 'upsert',
      accountName: '支付宝',
      records: [
        { granularity: 'month', periodKey: '2026年10月', amount: 3420.5, note: '支付宝10月账单' },
        { granularity: 'year', periodKey: '2025年', amount: 18900, note: '2025年度收益' },
        { granularity: 'day', periodKey: '2026/11/18', amount: -420.3 },
      ],
    },
    { tradeStore, accounts: accountStore.accounts, selectedAccountId: 'alipay' }
  );
  assert.equal(hpRes.ok, true);
  assert.equal(hpRes.savedCount, 3);
  assert.equal(tradeStore.historicalPnl.length, 3);

  const qRes = executeHistoricalPnlAction(
    { action: 'query', accountName: '支付宝' },
    { tradeStore, accounts: accountStore.accounts }
  );
  assert.equal(qRes.ok, true);
  assert.equal(qRes.queryResult.totalRecords, 3);

  const undoneHp = undoExecutedAction(hpRes.receipt.undoKind, hpRes.receipt.undoSnapshot, {
    tradeStore,
  });
  assert.equal(undoneHp, true);
  assert.equal(tradeStore.historicalPnl.length, 0);
});
