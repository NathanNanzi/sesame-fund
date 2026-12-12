/**
 * useTradeStore — 多账户交易记录、快捷持仓同步与定投计划状态管理
 * 向后兼容 v1.0 无 accountId 字段的旧数据（默认归属 'alipay'）
 */

import { create } from 'zustand';
import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
import {
  calcBuyShares,
  calcSellAmount,
  calcConfirmDate,
  calcPosition,
  calcAvgHoldingDays,
  buildTradeSyncFingerprint,
  isScheduledPlanDueToday,
  generateId,
  formatDate,
} from '../utils/tradeEngine.js';

function matchAccount(item, accountId = 'all') {
  if (!accountId || accountId === 'all') return true;
  return (item.accountId || 'alipay') === accountId;
}

function loadTrades() {
  try {
    const parsed = loadWithMigration('fund-trades');
    return (
      parsed || { transactions: [], dcaPlans: [], pendingOrders: [], historicalPnl: [] }
    );
  } catch {
    return { transactions: [], dcaPlans: [], pendingOrders: [], historicalPnl: [] };
  }
}

function persistTradesRaw(state) {
  try {
    localStorage.setItem(
      'fund-trades',
      JSON.stringify(
        withSchemaVersion({
          transactions: state.transactions || [],
          dcaPlans: state.dcaPlans || [],
          pendingOrders: state.pendingOrders || [],
          historicalPnl: state.historicalPnl || [],
        })
      )
    );
  } catch (e) {
    console.warn('[useTradeStore] 保存失败:', e);
  }
}

export function normalizeHistoricalPeriodKey(rawKey, rawGranularity = '') {
  const s = String(rawKey || '').trim().replace(/[/.年]/g, '-').replace(/[月日号]/g, '');
  const cleaned = s.replace(/-+/g, '-').replace(/^-|-$/g, '');
  const parts = cleaned.split('-').filter(Boolean);

  if (parts.length >= 3 && /^\d{4}$/.test(parts[0])) {
    const m = String(parseInt(parts[1], 10)).padStart(2, '0');
    const d = String(parseInt(parts[2], 10)).padStart(2, '0');
    return { granularity: 'day', periodKey: `${parts[0]}-${m}-${d}` };
  }
  if (parts.length === 2 && /^\d{4}$/.test(parts[0])) {
    const m = String(parseInt(parts[1], 10)).padStart(2, '0');
    return { granularity: 'month', periodKey: `${parts[0]}-${m}` };
  }
  if (parts.length === 1 && /^\d{4}$/.test(parts[0])) {
    return { granularity: 'year', periodKey: parts[0] };
  }
  const g = ['day', 'month', 'year'].includes(rawGranularity) ? rawGranularity : null;
  if (g && cleaned) return { granularity: g, periodKey: cleaned };
  return null;
}

const useTradeStore = create((set, get) => {
  const initial = loadTrades();
  const saveTrades = (state) => {
    const cur = get() || {};
    persistTradesRaw({
      transactions: state.transactions ?? cur.transactions ?? [],
      dcaPlans: state.dcaPlans ?? cur.dcaPlans ?? [],
      pendingOrders: state.pendingOrders ?? cur.pendingOrders ?? [],
      historicalPnl: state.historicalPnl ?? cur.historicalPnl ?? [],
    });
  };

  return {
    transactions: Array.isArray(initial.transactions) ? initial.transactions : [],
    dcaPlans: Array.isArray(initial.dcaPlans) ? initial.dcaPlans : [],
    pendingOrders: Array.isArray(initial.pendingOrders) ? initial.pendingOrders : [],
    historicalPnl: Array.isArray(initial.historicalPnl) ? initial.historicalPnl : [],

    createUndoSnapshot: () => {
      const s = get();
      return {
        transactions: s.transactions.map((t) => ({ ...t })),
        dcaPlans: s.dcaPlans.map((p) => ({ ...p })),
        pendingOrders: (s.pendingOrders || []).map((o) => ({ ...o })),
        historicalPnl: (s.historicalPnl || []).map((h) => ({ ...h })),
      };
    },

    restoreUndoSnapshot: (snapshot) => {
      if (!snapshot || !Array.isArray(snapshot.transactions)) return false;
      const next = {
        transactions: snapshot.transactions.map((t) => ({ ...t })),
        dcaPlans: Array.isArray(snapshot.dcaPlans) ? snapshot.dcaPlans.map((p) => ({ ...p })) : get().dcaPlans,
        pendingOrders: Array.isArray(snapshot.pendingOrders)
          ? snapshot.pendingOrders.map((o) => ({ ...o }))
          : get().pendingOrders,
        historicalPnl: Array.isArray(snapshot.historicalPnl)
          ? snapshot.historicalPnl.map((h) => ({ ...h }))
          : get().historicalPnl,
      };
      saveTrades(next);
      set(next);
      return true;
    },

    // ===== 买入 =====

    executeBuy: ({
      fundCode,
      fundName,
      amount,
      nav,
      method = 'manual',
      orderTime,
      confirmDate: explicitConfirmDate,
      fee: explicitFee,
      shares: explicitShares,
      syncFingerprint,
      convertGroupId,
      note,
      accountId = 'alipay',
    }) => {
      const now = orderTime || new Date().toISOString();
      const confirmDate = explicitConfirmDate || calcConfirmDate(now);
      const calc = calcBuyShares(amount, nav);
      const fee = typeof explicitFee === 'number' && Number.isFinite(explicitFee) ? explicitFee : calc.fee;
      const netAmount = parseFloat(Math.max(0, amount - fee).toFixed(2));
      const shares =
        typeof explicitShares === 'number' && explicitShares > 0
          ? parseFloat(explicitShares.toFixed(4))
          : parseFloat((netAmount / nav).toFixed(4));

      const tx = {
        id: generateId(),
        fundCode,
        fundName,
        accountId: accountId || 'alipay',
        type: 'buy',
        method,
        amount: parseFloat(Number(amount).toFixed(2)),
        shares,
        nav: parseFloat(Number(nav).toFixed(4)),
        fee: parseFloat(Number(fee).toFixed(2)),
        netAmount,
        orderTime: now,
        confirmDate,
        status: 'confirmed',
        ...(syncFingerprint ? { syncFingerprint } : {}),
        ...(convertGroupId ? { convertGroupId } : {}),
        ...(note ? { note } : {}),
        createdAt: new Date().toISOString(),
      };

      set((s) => {
        const newState = {
          transactions: [...s.transactions, tx],
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });

      return tx;
    },

    // ===== 卖出 =====

    executeSell: ({
      fundCode,
      fundName,
      shares,
      nav,
      method = 'manual',
      orderTime,
      confirmDate: explicitConfirmDate,
      fee: explicitFee,
      syncFingerprint,
      convertGroupId,
      note,
      accountId = 'alipay',
    }) => {
      const state = get();
      const now = orderTime || new Date().toISOString();
      const confirmDate = explicitConfirmDate || calcConfirmDate(now);

      const buyTxs = state.transactions.filter(
        (tx) =>
          tx.fundCode === fundCode &&
          matchAccount(tx, accountId) &&
          tx.type === 'buy' &&
          tx.status === 'confirmed'
      );
      const holdingDays = calcAvgHoldingDays(buyTxs, now);
      const calc = calcSellAmount(shares, nav, holdingDays);
      const fee = typeof explicitFee === 'number' && Number.isFinite(explicitFee) ? explicitFee : calc.fee;
      const grossAmount = calc.grossAmount;
      const netAmount = parseFloat(Math.max(0, grossAmount - fee).toFixed(2));
      const feeRate = grossAmount > 0 ? parseFloat((fee / grossAmount).toFixed(4)) : calc.feeRate;

      const tx = {
        id: generateId(),
        fundCode,
        fundName,
        accountId: accountId || 'alipay',
        type: 'sell',
        method,
        amount: grossAmount,
        shares: parseFloat(Number(shares).toFixed(4)),
        nav: parseFloat(Number(nav).toFixed(4)),
        fee: parseFloat(Number(fee).toFixed(2)),
        netAmount,
        feeRate,
        holdingDays,
        orderTime: now,
        confirmDate,
        status: 'confirmed',
        ...(syncFingerprint ? { syncFingerprint } : {}),
        ...(convertGroupId ? { convertGroupId } : {}),
        ...(note ? { note } : {}),
        createdAt: new Date().toISOString(),
      };

      set((s) => {
        const newState = {
          transactions: [...s.transactions, tx],
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });

      return tx;
    },

    // ===== 原子基金转换（转出旧基 + 净到账转入新基，支持一键回滚） =====

    executeConvert: ({
      fromFundCode,
      fromFundName,
      toFundCode,
      toFundName,
      shares,
      fromNav,
      toNav,
      orderTime,
      accountId = 'alipay',
    }) => {
      const targetAccount = accountId === 'all' ? 'alipay' : accountId || 'alipay';
      const safeShares = parseFloat(Number(shares).toFixed(4));
      if (!fromFundCode || !toFundCode || fromFundCode === toFundCode || safeShares <= 0 || fromNav <= 0 || toNav <= 0) {
        return null;
      }

      const undoSnapshot = get().createUndoSnapshot();
      const now = orderTime || new Date().toISOString();
      const confirmDate = calcConfirmDate(now);
      const convertGroupId = `conv-${generateId()}`;

      const buyTxs = get().transactions.filter(
        (tx) =>
          tx.fundCode === fromFundCode &&
          matchAccount(tx, targetAccount) &&
          tx.type === 'buy' &&
          tx.status === 'confirmed'
      );
      const holdingDays = calcAvgHoldingDays(buyTxs, now);
      const sellCalc = calcSellAmount(safeShares, fromNav, holdingDays);
      const buyCalc = calcBuyShares(sellCalc.netAmount, toNav);

      const sellTx = {
        id: generateId(),
        fundCode: fromFundCode,
        fundName: fromFundName,
        accountId: targetAccount,
        type: 'sell',
        method: 'convert',
        convertGroupId,
        amount: sellCalc.grossAmount,
        shares: safeShares,
        nav: parseFloat(Number(fromNav).toFixed(4)),
        fee: sellCalc.fee,
        netAmount: sellCalc.netAmount,
        feeRate: sellCalc.feeRate,
        holdingDays,
        orderTime: now,
        confirmDate,
        status: 'confirmed',
        note: `转换为 ${toFundName || toFundCode}`,
        createdAt: new Date().toISOString(),
      };

      const buyTx = {
        id: generateId(),
        fundCode: toFundCode,
        fundName: toFundName,
        accountId: targetAccount,
        type: 'buy',
        method: 'convert',
        convertGroupId,
        amount: sellCalc.netAmount,
        shares: buyCalc.shares,
        nav: parseFloat(Number(toNav).toFixed(4)),
        fee: buyCalc.fee,
        netAmount: buyCalc.netAmount,
        orderTime: now,
        confirmDate,
        status: 'confirmed',
        note: `由 ${fromFundName || fromFundCode} 转入`,
        createdAt: new Date().toISOString(),
      };

      set((s) => {
        const next = {
          transactions: [...s.transactions, sellTx, buyTx],
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(next);
        return next;
      });

      return { sellTx, buyTx, convertGroupId, holdingDays, undoSnapshot };
    },

    // ===== 修改持仓校准（保留持有天数锚点，精确守护 7 天赎回费红线） =====

    calibratePosition: ({
      fundCode,
      fundName,
      accountId = 'alipay',
      shares,
      costPrice,
      amount,
      holdingDays,
    }) => {
      const targetAccount = accountId === 'all' ? 'alipay' : accountId || 'alipay';
      const safeShares = parseFloat(Number(shares).toFixed(4));
      const safeAmount = parseFloat(Number(amount).toFixed(2));
      const safeCost =
        Number(costPrice) > 0
          ? parseFloat(Number(costPrice).toFixed(4))
          : safeShares > 0
            ? parseFloat((safeAmount / safeShares).toFixed(4))
            : 0;

      if (!fundCode || !Number.isFinite(safeShares) || safeShares <= 0 || !Number.isFinite(safeAmount) || safeAmount < 0) {
        return null;
      }

      const undoSnapshot = get().createUndoSnapshot();
      const daysNum = Math.max(0, Math.round(Number(holdingDays) || 0));
      const anchor = new Date();
      anchor.setDate(anchor.getDate() - daysNum);
      const anchorDate = formatDate(anchor);

      const tx = {
        id: generateId(),
        fundCode,
        fundName,
        accountId: targetAccount,
        type: 'buy',
        method: 'sync',
        amount: safeAmount,
        shares: safeShares,
        nav: safeCost,
        fee: 0,
        netAmount: safeAmount,
        orderTime: `${anchorDate}T10:00:00.000Z`,
        confirmDate: anchorDate,
        status: 'confirmed',
        note: `持仓校准（持有 ${daysNum} 天）`,
        createdAt: new Date().toISOString(),
      };

      set((s) => {
        const filtered = s.transactions.filter(
          (item) => !(item.fundCode === fundCode && matchAccount(item, targetAccount))
        );
        const next = {
          transactions: [...filtered, tx],
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(next);
        return next;
      });

      return { tx, holdingDays: daysNum, undoSnapshot };
    },

    // ===== 截图流水批量幂等入账（自动按指纹跳过已导入记录） =====

    batchSyncTradeRecords: (records = [], accountId = 'alipay') => {
      const targetAccount = accountId === 'all' ? 'alipay' : accountId || 'alipay';
      const undoSnapshot = get().createUndoSnapshot();
      const existingFingerprints = new Set();

      for (const tx of get().transactions) {
        if (tx.syncFingerprint) existingFingerprints.add(tx.syncFingerprint);
        existingFingerprints.add(
          buildTradeSyncFingerprint({
            accountId: tx.accountId || 'alipay',
            fundCode: tx.fundCode,
            type: tx.type,
            date: tx.confirmDate || tx.orderTime,
            amount: tx.amount,
            shares: tx.shares,
          })
        );
      }

      let addedCount = 0;
      let skippedCount = 0;
      const addedTxs = [];

      for (const rec of records) {
        if (!rec || !rec.fundCode) continue;
        const dir = rec.type === 'sell' ? 'sell' : 'buy';
        const recDate = String(rec.date || formatDate(new Date())).slice(0, 10);
        const nav = Number(rec.nav) > 0 ? Number(rec.nav) : 1;
        const amount = Number(rec.amount) > 0 ? Number(rec.amount) : Number(rec.shares || 0) * nav;
        const shares = Number(rec.shares) > 0 ? Number(rec.shares) : amount / nav;
        if (amount <= 0 && shares <= 0) continue;

        const fp = buildTradeSyncFingerprint({
          accountId: targetAccount,
          fundCode: rec.fundCode,
          type: dir,
          date: recDate,
          amount,
          shares,
        });

        if (existingFingerprints.has(fp)) {
          skippedCount++;
          continue;
        }
        existingFingerprints.add(fp);

        if (dir === 'buy') {
          const tx = get().executeBuy({
            fundCode: rec.fundCode,
            fundName: rec.fundName || rec.fundCode,
            amount,
            nav,
            shares: Number(rec.shares) > 0 ? Number(rec.shares) : undefined,
            fee: typeof rec.fee === 'number' && Number.isFinite(rec.fee) ? rec.fee : undefined,
            method: rec.isDca ? 'dca' : 'ocr_sync',
            orderTime: `${recDate}T10:00:00.000Z`,
            confirmDate: recDate,
            syncFingerprint: fp,
            note: rec.note || '截图流水同步',
            accountId: targetAccount,
          });
          addedTxs.push(tx);
          addedCount++;
        } else {
          const tx = get().executeSell({
            fundCode: rec.fundCode,
            fundName: rec.fundName || rec.fundCode,
            shares,
            nav,
            fee: typeof rec.fee === 'number' && Number.isFinite(rec.fee) ? rec.fee : undefined,
            method: 'ocr_sync',
            orderTime: `${recDate}T10:00:00.000Z`,
            confirmDate: recDate,
            syncFingerprint: fp,
            note: rec.note || '截图流水同步',
            accountId: targetAccount,
          });
          addedTxs.push(tx);
          addedCount++;
        }
      }

      return { addedCount, skippedCount, addedTxs, undoSnapshot };
    },

    // ===== 快捷持仓快照同步 =====

    syncPositionSnapshot: ({
      fundCode,
      fundName,
      accountId = 'alipay',
      shares,
      costPrice,
      amount,
      syncDate,
      replaceExisting = true,
    }) => {
      const targetAccount = accountId || 'alipay';
      const safeDate = syncDate || formatDate(new Date());
      const safeShares = parseFloat(Number(shares).toFixed(4));
      const safeCost = parseFloat(Number(costPrice).toFixed(4));
      const safeAmount = parseFloat(Number(amount).toFixed(2));

      if (!fundCode || !Number.isFinite(safeShares) || safeShares <= 0 || !Number.isFinite(safeAmount)) {
        return null;
      }

      const tx = {
        id: generateId(),
        fundCode,
        fundName,
        accountId: targetAccount,
        type: 'buy',
        method: 'sync',
        amount: safeAmount,
        shares: safeShares,
        nav: safeCost > 0 ? safeCost : parseFloat((safeAmount / safeShares).toFixed(4)),
        fee: 0,
        netAmount: safeAmount,
        orderTime: `${safeDate}T10:00:00.000Z`,
        confirmDate: safeDate,
        status: 'confirmed',
        createdAt: new Date().toISOString(),
      };

      set((s) => {
        const filtered = replaceExisting
          ? s.transactions.filter(
              (item) => !(item.fundCode === fundCode && matchAccount(item, targetAccount))
            )
          : s.transactions;
        const newState = {
          transactions: [...filtered, tx],
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });

      return tx;
    },

    // ===== 查询 =====

    getTransactionsForFund: (fundCode, accountId = 'all') => {
      return get()
        .transactions.filter((tx) => tx.fundCode === fundCode && matchAccount(tx, accountId))
        .sort((a, b) => new Date(b.orderTime) - new Date(a.orderTime));
    },

    getPosition: (fundCode, currentNav, yesterdayNav = 0, navDate = null, accountId = 'all') => {
      const txs = get().transactions.filter(
        (tx) =>
          tx.fundCode === fundCode &&
          matchAccount(tx, accountId) &&
          tx.status === 'confirmed' &&
          (!navDate || tx.confirmDate <= navDate)
      );
      return calcPosition(txs, currentNav, yesterdayNav);
    },

    getAvailableShares: (fundCode, navDate = null, accountId = 'all') => {
      const txs = get().transactions.filter(
        (tx) =>
          tx.fundCode === fundCode &&
          matchAccount(tx, accountId) &&
          tx.status === 'confirmed' &&
          (!navDate || tx.confirmDate <= navDate)
      );
      let shares = 0;
      for (const tx of txs) {
        if (tx.type === 'buy') shares += tx.shares;
        else if (tx.type === 'sell') shares -= tx.shares;
      }
      return Math.max(0, parseFloat(shares.toFixed(2)));
    },

    /**
     * 获取当前在指定账户下实际持有（份额 > 0）的基金代码列表与主归属账户
     */
    getHeldFundsMeta: (accountId = 'all') => {
      const txs = get().transactions.filter(
        (tx) => tx.status === 'confirmed' && matchAccount(tx, accountId)
      );
      const map = new Map();
      for (const tx of txs) {
        const acc = tx.accountId || 'alipay';
        if (!map.has(tx.fundCode)) {
          map.set(tx.fundCode, { shares: 0, accounts: new Set(), fundName: tx.fundName });
        }
        const entry = map.get(tx.fundCode);
        if (tx.type === 'buy') {
          entry.shares += tx.shares;
          entry.accounts.add(acc);
        } else if (tx.type === 'sell') {
          entry.shares -= tx.shares;
        }
        if (tx.fundName) entry.fundName = tx.fundName;
      }

      const list = [];
      for (const [code, entry] of map.entries()) {
        if (entry.shares > 0.001) {
          list.push({
            fundCode: code,
            fundName: entry.fundName,
            shares: parseFloat(entry.shares.toFixed(4)),
            accounts: Array.from(entry.accounts),
          });
        }
      }
      return list;
    },

    getHeldFundCodes: (accountId = 'all') => {
      return get()
        .getHeldFundsMeta(accountId)
        .map((item) => item.fundCode);
    },

    // ===== 定时加减仓计划（支持 buy 定投加仓 + sell 定时减仓） =====

    saveDCAPlan: (plan) => {
      const acc = plan.accountId === 'all' ? 'alipay' : plan.accountId || 'alipay';
      const direction = plan.direction === 'sell' ? 'sell' : 'buy';
      const normalized = {
        ...plan,
        accountId: acc,
        direction,
        execTime: plan.execTime || '14:30',
        isActive: plan.isActive !== false,
      };
      let savedPlan = null;
      set((s) => {
        const existing = s.dcaPlans.findIndex(
          (p) =>
            p.fundCode === normalized.fundCode &&
            (p.accountId || 'alipay') === acc &&
            (p.direction || 'buy') === direction
        );
        let newPlans;
        if (existing >= 0) {
          savedPlan = { ...s.dcaPlans[existing], ...normalized };
          newPlans = s.dcaPlans.map((p, i) => (i === existing ? savedPlan : p));
        } else {
          savedPlan = { id: generateId(), ...normalized };
          newPlans = [...s.dcaPlans, savedPlan];
        }
        const newState = {
          transactions: s.transactions,
          dcaPlans: newPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });
      return savedPlan;
    },

    getDCAPlan: (fundCode, accountId = 'all', direction = null) => {
      return (
        get().dcaPlans.find(
          (p) =>
            p.fundCode === fundCode &&
            matchAccount(p, accountId) &&
            (!direction || (p.direction || 'buy') === direction)
        ) || null
      );
    },

    removeDCAPlan: (fundCode, accountId = 'all', direction = null) => {
      set((s) => {
        const newState = {
          transactions: s.transactions,
          dcaPlans: s.dcaPlans.filter(
            (p) =>
              !(
                p.fundCode === fundCode &&
                matchAccount(p, accountId) &&
                (!direction || (p.direction || 'buy') === direction)
              )
          ),
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });
    },

    /**
     * 到点自动生成「待确认模拟账单」（方案二）：
     * 检查所有启用的定时加仓/定时减仓计划，在交易日到达设定时间后自动写入待复核队列
     */
    materializeDueScheduledOrders: (fundsMap = {}, nowInput = new Date()) => {
      const state = get();
      const todayStr = formatDate(nowInput);
      const newlyCreated = [];

      for (const plan of state.dcaPlans) {
        if (!isScheduledPlanDueToday(plan, nowInput)) continue;
        const planId = plan.id || `${plan.fundCode}-${plan.accountId || 'alipay'}-${plan.direction || 'buy'}`;
        const acc = plan.accountId || 'alipay';
        const direction = plan.direction === 'sell' ? 'sell' : 'buy';

        const alreadyQueued = (state.pendingOrders || []).some(
          (o) => o.planId === planId && o.scheduledDate === todayStr
        );
        const alreadyExecuted = state.transactions.some(
          (tx) =>
            tx.fundCode === plan.fundCode &&
            matchAccount(tx, acc) &&
            tx.type === direction &&
            tx.method === 'dca' &&
            String(tx.orderTime || '').slice(0, 10) === todayStr
        );
        if (alreadyQueued || alreadyExecuted) continue;

        const fundInfo = fundsMap?.[plan.fundCode];
        const nav = Number(fundInfo?.nav) > 0 ? Number(fundInfo.nav) : 1;
        newlyCreated.push({
          id: `po-${generateId()}`,
          planId,
          accountId: acc,
          fundCode: plan.fundCode,
          fundName: plan.fundName || fundInfo?.name || plan.fundCode,
          direction,
          amount: Number(plan.amount) || 0,
          nav,
          scheduledDate: todayStr,
          scheduledTime: plan.execTime || '14:30',
          status: 'pending',
          createdAt: new Date(nowInput).toISOString(),
        });
      }

      if (newlyCreated.length > 0) {
        set((s) => {
          const next = {
            transactions: s.transactions,
            dcaPlans: s.dcaPlans,
            pendingOrders: [...newlyCreated, ...(s.pendingOrders || [])].slice(0, 60),
          };
          saveTrades(next);
          return next;
        });
      }

      return newlyCreated;
    },

    getActivePendingOrders: (accountId = 'all') => {
      return (get().pendingOrders || []).filter(
        (o) => o.status === 'pending' && matchAccount(o, accountId)
      );
    },

    confirmPendingOrder: (orderId, navOverride = null, amountOverride = null) => {
      const order = (get().pendingOrders || []).find((o) => o.id === orderId && o.status === 'pending');
      if (!order) return null;

      const undoSnapshot = get().createUndoSnapshot();
      const nav = Number(navOverride) > 0 ? Number(navOverride) : Number(order.nav) || 1;
      const amount = Number(amountOverride) > 0 ? Number(amountOverride) : Number(order.amount) || 0;
      if (amount <= 0) return null;

      let tx = null;
      if (order.direction === 'sell') {
        const avail = get().getAvailableShares(order.fundCode, null, order.accountId);
        const shares = Math.min(avail, parseFloat((amount / nav).toFixed(4)));
        if (shares <= 0) return null;
        tx = get().executeSell({
          fundCode: order.fundCode,
          fundName: order.fundName,
          shares,
          nav,
          method: 'dca',
          note: `定时减仓复核确认（${order.scheduledDate}）`,
          accountId: order.accountId,
        });
      } else {
        tx = get().executeBuy({
          fundCode: order.fundCode,
          fundName: order.fundName,
          amount,
          nav,
          method: 'dca',
          note: `定时加仓复核确认（${order.scheduledDate}）`,
          accountId: order.accountId,
        });
      }

      set((s) => {
        const next = {
          transactions: s.transactions,
          dcaPlans: s.dcaPlans,
          pendingOrders: (s.pendingOrders || []).map((o) =>
            o.id === orderId ? { ...o, status: 'confirmed', confirmedTxId: tx?.id } : o
          ),
        };
        saveTrades(next);
        return next;
      });

      return { tx, order, undoSnapshot };
    },

    dismissPendingOrder: (orderId) => {
      set((s) => {
        const next = {
          transactions: s.transactions,
          dcaPlans: s.dcaPlans,
          pendingOrders: (s.pendingOrders || []).map((o) =>
            o.id === orderId ? { ...o, status: 'dismissed' } : o
          ),
        };
        saveTrades(next);
        return next;
      });
    },

    checkPendingDCA: () => {
      const state = get();
      const today = formatDate(new Date());
      const pending = [];

      for (const plan of state.dcaPlans) {
        if (!plan.isActive) continue;
        const alreadyDone = state.transactions.some(
          (tx) =>
            tx.fundCode === plan.fundCode &&
            matchAccount(tx, plan.accountId || 'alipay') &&
            tx.method === 'dca' &&
            tx.confirmDate === today
        );
        if (!alreadyDone) pending.push(plan);
      }

      return pending;
    },

    removeTransaction: (txId) => {
      set((s) => {
        const newState = {
          transactions: s.transactions.filter((tx) => tx.id !== txId),
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });
    },

    clearTransactions: (fundCode, accountId = 'all') => {
      set((s) => {
        const newState = {
          transactions: s.transactions.filter(
            (tx) => !(tx.fundCode === fundCode && matchAccount(tx, accountId))
          ),
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
        };
        saveTrades(newState);
        return newState;
      });
    },

    removeHolding: (fundCode, accountId = 'all') => {
      if (!fundCode) {
        return {
          undoSnapshot: null,
          removedTransactions: 0,
          removedDcaPlans: 0,
          removedPendingOrders: 0,
          totalRemoved: 0,
        };
      }
      const undoSnapshot = get().createUndoSnapshot();
      const prev = get();
      const transactions = prev.transactions.filter(
        (tx) => !(tx.fundCode === fundCode && matchAccount(tx, accountId))
      );
      const dcaPlans = prev.dcaPlans.filter(
        (p) => !(p.fundCode === fundCode && matchAccount(p, accountId))
      );
      const pendingOrders = (prev.pendingOrders || []).filter(
        (o) => !(o.fundCode === fundCode && matchAccount(o, accountId))
      );
      const removedTransactions = prev.transactions.length - transactions.length;
      const removedDcaPlans = prev.dcaPlans.length - dcaPlans.length;
      const removedPendingOrders = (prev.pendingOrders || []).length - pendingOrders.length;
      const newState = {
        transactions,
        dcaPlans,
        pendingOrders,
        historicalPnl: prev.historicalPnl || [],
      };
      saveTrades(newState);
      set(newState);
      return {
        undoSnapshot,
        removedTransactions,
        removedDcaPlans,
        removedPendingOrders,
        totalRemoved: removedTransactions + removedDcaPlans + removedPendingOrders,
      };
    },

    // ===== 历史日/月/年收益补录（与收益日历、盈亏分析无缝融合）=====

    upsertHistoricalPnl: (inputItems, defaultAccountId = 'alipay', defaultSource = 'manual') => {
      const list = Array.isArray(inputItems) ? inputItems : inputItems ? [inputItems] : [];
      if (list.length === 0) return [];

      const nowIso = new Date().toISOString();
      const normalized = [];
      for (const raw of list) {
        const parsed = normalizeHistoricalPeriodKey(
          raw?.periodKey || raw?.date || raw?.period,
          raw?.granularity
        );
        const amount = Number(raw?.amount ?? raw?.profit ?? raw?.pnl);
        if (!parsed || !Number.isFinite(amount)) continue;
        const rateNum =
          raw?.returnRate !== undefined && raw?.returnRate !== null && raw?.returnRate !== ''
            ? Number(raw.returnRate)
            : null;
        normalized.push({
          id: raw?.id || `hpnl-${generateId()}`,
          accountId: raw?.accountId || defaultAccountId || 'alipay',
          granularity: parsed.granularity,
          periodKey: parsed.periodKey,
          amount: parseFloat(amount.toFixed(2)),
          returnRate: Number.isFinite(rateNum) ? parseFloat(rateNum.toFixed(2)) : null,
          note: String(raw?.note || '').trim().slice(0, 80),
          source: raw?.source || defaultSource,
          updatedAt: nowIso,
        });
      }
      if (normalized.length === 0) return [];

      set((s) => {
        const map = new Map();
        for (const existing of s.historicalPnl || []) {
          const k = `${existing.accountId || 'alipay'}|${existing.granularity}|${existing.periodKey}`;
          map.set(k, existing);
        }
        for (const item of normalized) {
          const k = `${item.accountId}|${item.granularity}|${item.periodKey}`;
          const prev = map.get(k);
          map.set(k, prev ? { ...prev, ...item, id: prev.id } : item);
        }
        const nextList = Array.from(map.values()).sort((a, b) =>
          b.periodKey.localeCompare(a.periodKey)
        );
        const newState = {
          transactions: s.transactions,
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
          historicalPnl: nextList,
        };
        saveTrades(newState);
        return { historicalPnl: nextList };
      });
      return normalized;
    },

    removeHistoricalPnl: ({ id, accountId, granularity, periodKey } = {}) => {
      set((s) => {
        const nextList = (s.historicalPnl || []).filter((item) => {
          if (id && item.id === id) return false;
          if (
            periodKey &&
            item.periodKey === periodKey &&
            (!granularity || item.granularity === granularity) &&
            (!accountId || accountId === 'all' || (item.accountId || 'alipay') === accountId)
          ) {
            return false;
          }
          return true;
        });
        const newState = {
          transactions: s.transactions,
          dcaPlans: s.dcaPlans,
          pendingOrders: s.pendingOrders,
          historicalPnl: nextList,
        };
        saveTrades(newState);
        return { historicalPnl: nextList };
      });
    },

    removeAccountData: (accountId) => {
      if (!accountId || accountId === 'all') {
        return {
          removedTransactions: 0,
          removedDcaPlans: 0,
          removedPendingOrders: 0,
          removedHistoricalPnl: 0,
          totalRemoved: 0,
        };
      }
      const prev = get();
      const transactions = prev.transactions.filter(
        (tx) => (tx.accountId || 'alipay') !== accountId
      );
      const dcaPlans = prev.dcaPlans.filter(
        (p) => (p.accountId || 'alipay') !== accountId
      );
      const pendingOrders = (prev.pendingOrders || []).filter(
        (o) => (o.accountId || 'alipay') !== accountId
      );
      const historicalPnl = (prev.historicalPnl || []).filter(
        (h) => (h.accountId || 'alipay') !== accountId
      );
      const removedTransactions = prev.transactions.length - transactions.length;
      const removedDcaPlans = prev.dcaPlans.length - dcaPlans.length;
      const removedPendingOrders = (prev.pendingOrders || []).length - pendingOrders.length;
      const removedHistoricalPnl = (prev.historicalPnl || []).length - historicalPnl.length;
      const newState = {
        transactions,
        dcaPlans,
        pendingOrders,
        historicalPnl,
      };
      saveTrades(newState);
      set(newState);
      return {
        removedTransactions,
        removedDcaPlans,
        removedPendingOrders,
        removedHistoricalPnl,
        totalRemoved:
          removedTransactions +
          removedDcaPlans +
          removedPendingOrders +
          removedHistoricalPnl,
      };
    },

    reassignAccount: (fromAccountId, toAccountId = 'alipay') => {
      if (!fromAccountId || fromAccountId === toAccountId) return;
      set((s) => {
        const newState = {
          transactions: s.transactions.map((tx) =>
            (tx.accountId || 'alipay') === fromAccountId
              ? { ...tx, accountId: toAccountId }
              : tx
          ),
          dcaPlans: s.dcaPlans.map((p) =>
            (p.accountId || 'alipay') === fromAccountId
              ? { ...p, accountId: toAccountId }
              : p
          ),
          pendingOrders: (s.pendingOrders || []).map((o) =>
            (o.accountId || 'alipay') === fromAccountId
              ? { ...o, accountId: toAccountId }
              : o
          ),
          historicalPnl: (s.historicalPnl || []).map((h) =>
            (h.accountId || 'alipay') === fromAccountId
              ? { ...h, accountId: toAccountId }
              : h
          ),
        };
        saveTrades(newState);
        return newState;
      });
    },

    replaceAll: ({ transactions = [], dcaPlans = [], pendingOrders = [], historicalPnl } = {}) => {
      const newState = {
        transactions: Array.isArray(transactions) ? transactions : [],
        dcaPlans: Array.isArray(dcaPlans) ? dcaPlans : [],
        pendingOrders: Array.isArray(pendingOrders) ? pendingOrders : [],
        historicalPnl: Array.isArray(historicalPnl) ? historicalPnl : get().historicalPnl || [],
      };
      saveTrades(newState);
      set(newState);
    },
  };
});

export default useTradeStore;
