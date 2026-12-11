/**
 * agentActionEngine — 「智囊」全应用直控执行引擎（v4.1）
 *
 * 设计理念：
 * - 本软件为纯本机模拟基金盯盘与账本工具，无外部真实资金划转风险；
 * - 用户在「智囊」下达任何应用内操作指令（加自选、建分组、加减仓、转换、改持仓、定时加减仓、
 *   管理账户、开关/新建策略、切深色模式/高刷/提醒、打开任意页面或刷新数据）均**直接生效**；
 * - 每一次写操作均在落库前自动生成对应 Store 的完整 Undo 快照，在对话流展示「已执行回执卡 + 一键撤销」。
 */

import { calcAvgHoldingDays, generateId } from '../utils/tradeEngine.js';
import { syncDailyReminder, syncScheduledPlanNotification } from '../utils/notificationHelper.js';

const WEEKDAY_NAMES = { 1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五' };
const FREQ_NAMES = { daily: '每个交易日', weekly: '每周', biweekly: '每两周', monthly: '每月' };

/**
 * 解析账户名或 ID（支持中文口语“支付宝 / 天天基金 / 理财通 / 全部”）
 */
export function resolveAccountTarget(rawAccount, accounts = [], fallbackId = 'alipay') {
  const q = String(rawAccount || '').trim().toLowerCase();
  if (!q) {
    if (fallbackId === null) return null;
    return accounts.find((a) => a.id === fallbackId) || accounts[0] || { id: 'alipay', name: '支付宝' };
  }
  if (q === 'all' || q === '全部' || q === '全部账户') {
    return { id: 'all', name: '全部账户' };
  }
  const hit = accounts.find(
    (a) => a.id.toLowerCase() === q || (a.name || '').toLowerCase().includes(q)
  );
  if (hit) return hit;
  if (fallbackId === null) return null;
  return accounts.find((a) => a.id === fallbackId) || { id: 'alipay', name: '支付宝' };
}

/**
 * 模糊匹配本地基金池或交易流水中的基金
 */
export function resolveFundTarget(query, funds = [], transactions = []) {
  const q = String(query || '').trim();
  if (!q) return null;
  const lower = q.toLowerCase();

  const exactCode = funds.find((f) => f.code === q);
  if (exactCode) return exactCode;

  const byName = funds.find((f) => (f.name || '').toLowerCase().includes(lower));
  if (byName) return byName;

  const cleanKw = lower.replace(/基金|这只|那只|一只|一下|帮我|把/g, '').trim();
  if (cleanKw.length >= 2) {
    const partial = funds.find((f) => (f.name || '').toLowerCase().includes(cleanKw));
    if (partial) return partial;
  }

  const txHit = transactions.find(
    (t) =>
      t.fundCode === q ||
      (t.fundName &&
        (t.fundName.toLowerCase().includes(lower) ||
          (cleanKw.length >= 2 && t.fundName.toLowerCase().includes(cleanKw))))
  );
  if (txHit) {
    return { code: txHit.fundCode, name: txHit.fundName || txHit.fundCode, nav: txHit.nav || 1 };
  }

  return null;
}

/**
 * 全网智能解析基金：先查本地池，未命中时自动走东方财富 searchFund + fetchFundInfo 拿到真实代码与最新净值
 */
export async function resolveOrFetchFund(query, ctx = {}) {
  const { funds = [], transactions = [], searchFundFn, fetchFundInfoFn } = ctx;
  const q = String(query || '').trim();
  if (!q) return null;

  const local = resolveFundTarget(q, funds, transactions);
  if (local && local.nav > 0) return local;

  const codeMatch = q.match(/\b(\d{6})\b/);
  if (codeMatch && fetchFundInfoFn) {
    const fetched = await fetchFundInfoFn(codeMatch[1]).catch(() => null);
    if (fetched?.code) return fetched;
  }

  if (searchFundFn) {
    const cleanKw = q.replace(/基金|这只|那只|一只|一下|帮我|把|自选/g, '').trim() || q;
    const hits = await searchFundFn(cleanKw).catch(() => []);
    if (Array.isArray(hits) && hits.length > 0) {
      // 优先选择非货币/非债券的常规场外或 ETF 联接基金（若用户明确搜债基/货基则按原序）
      const preferDebt = /债|货|纯债|短债|利/.test(cleanKw);
      const best =
        hits.find((h) => {
          const nm = String(h.name || '');
          const tp = String(h.type || '');
          if (preferDebt) return true;
          return !/货币|理财/.test(tp + nm);
        }) || hits[0];
      if (best?.code) {
        if (fetchFundInfoFn) {
          const info = await fetchFundInfoFn(best.code).catch(() => null);
          if (info?.code) return info;
        }
        return {
          code: best.code,
          name: best.name || best.code,
          type: best.type || '',
          nav: Number(best.nav) || 1,
        };
      }
    }
  }

  return local || null;
}

function captureFundSnapshot(fundStore) {
  if (!fundStore) return null;
  return {
    funds: (fundStore.funds || []).map((f) => ({ ...f })),
    selectedFundCode: fundStore.selectedFundCode || null,
    groups: [...(fundStore.groups || [])],
  };
}

function captureAccountSnapshot(accountStore, tradeStore) {
  return {
    accounts: (accountStore?.accounts || []).map((a) => ({ ...a })),
    selectedAccountId: accountStore?.selectedAccountId || 'all',
    tradeSnapshot: tradeStore?.createUndoSnapshot ? tradeStore.createUndoSnapshot() : null,
  };
}

function captureStrategySnapshot(strategyStore) {
  if (!strategyStore) return null;
  return {
    enabledMap: { ...(strategyStore.enabledMap || {}) },
    customStrategies: (strategyStore.customStrategies || []).map((s) => ({ ...s })),
  };
}

function captureSettingsSnapshot(settingsStore) {
  if (!settingsStore) return null;
  return {
    themeMode: settingsStore.themeMode,
    motionFps: settingsStore.motionFps,
    glassRefraction: settingsStore.glassRefraction,
    showFpsHud: settingsStore.showFpsHud,
    takeProfit: settingsStore.takeProfit,
    stopLoss: settingsStore.stopLoss,
    reminderEnabled: settingsStore.reminderEnabled,
    reminderTime: settingsStore.reminderTime,
  };
}

/**
 * 1. 自选与分组直控：加自选（支持关键词实时搜全网真基金）、删自选、移分组、增删分组
 */
export async function executeWatchlistAction(args = {}, ctx = {}) {
  const { fundStore } = ctx;
  if (!fundStore) return { ok: false, message: '自选存储未就绪' };

  const action = String(args.action || 'add').toLowerCase();
  const undoSnapshot = captureFundSnapshot(fundStore);

  if (action === 'add_group') {
    const groupName = String(args.group || args.groupName || '').trim();
    if (!groupName) return { ok: false, message: '请提供要新建的自选分组名称' };
    const added = fundStore.addGroup(groupName);
    if (!added) return { ok: false, message: `分组「${groupName}」已存在或名称无效` };
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'watchlist',
        status: 'executed',
        title: `已新建自选分组 · ${groupName}`,
        summary: `分组「${groupName}」已添加到自选栏`,
        warnings: [],
        undoKind: 'fund',
        undoSnapshot,
      },
    };
  }

  if (action === 'remove_group') {
    const groupName = String(args.group || args.groupName || '').trim();
    if (!groupName) return { ok: false, message: '请提供要删除的分组名称' };
    const removed = fundStore.removeGroup(groupName);
    if (!removed) return { ok: false, message: `无法删除分组「${groupName}」（至少需保留 1 个分组）` };
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'watchlist',
        status: 'executed',
        title: `已删除自选分组 · ${groupName}`,
        summary: `原分组下的基金已安全归入默认分组`,
        warnings: [],
        undoKind: 'fund',
        undoSnapshot,
      },
    };
  }

  if (action === 'add') {
    const queries = Array.isArray(args.queries) && args.queries.length > 0
      ? args.queries
      : [args.fundCode || args.fundQuery || args.query].filter(Boolean);

    if (queries.length === 0) {
      return { ok: false, message: '请指定要加入自选的基金代码、名称或板块关键词（如 电网 / 黄金 / 016185）' };
    }

    const targetGroup = String(args.group || args.groupName || '').trim();
    if (targetGroup && !(fundStore.groups || []).includes(targetGroup)) {
      fundStore.addGroup(targetGroup);
    }

    const addedFunds = [];
    const alreadyExists = [];
    for (const q of queries.slice(0, 5)) {
      const resolved = await resolveOrFetchFund(q, ctx);
      if (!resolved?.code) continue;
      const existed = (fundStore.funds || []).some((f) => f.code === resolved.code);
      if (existed) {
        if (targetGroup) fundStore.setFundGroup(resolved.code, targetGroup);
        alreadyExists.push(resolved);
      } else {
        fundStore.addFund({
          ...resolved,
          ...(targetGroup ? { group: targetGroup } : {}),
        });
        addedFunds.push(resolved);
      }
    }

    if (addedFunds.length === 0 && alreadyExists.length === 0) {
      return { ok: false, message: `未能从全网基金库找到与「${queries.join('、')}」匹配的真实基金` };
    }

    const namesText = [...addedFunds, ...alreadyExists]
      .map((f) => `${f.name}（${f.code}）`)
      .join('、');
    const title =
      addedFunds.length > 0
        ? `已加入自选 · ${addedFunds.length === 1 ? addedFunds[0].name : `${addedFunds.length} 只基金`}`
        : `自选已更新 · ${alreadyExists[0].name}`;

    return {
      ok: true,
      addedFunds: [...addedFunds, ...alreadyExists].map((f) => ({
        code: f.code,
        name: f.name,
        nav: f.nav,
        group: targetGroup || (fundStore.groups || [])[0] || '重点观察',
      })),
      receipt: {
        id: `act-${generateId()}`,
        kind: 'watchlist',
        status: 'executed',
        title,
        summary: `${namesText}${targetGroup ? ` · 分组「${targetGroup}」` : ''}${
          addedFunds.length === 0 ? '（已在自选列表内）' : ''
        }`,
        warnings: [],
        undoKind: 'fund',
        undoSnapshot,
        fundAction: addedFunds[0] || alreadyExists[0],
      },
    };
  }

  if (action === 'remove') {
    const target = resolveFundTarget(args.fundCode || args.fundQuery || args.query, fundStore.funds || [], []);
    if (!target) {
      return { ok: false, message: `自选列表中未找到「${args.fundCode || args.fundQuery || args.query}」` };
    }
    fundStore.removeFund(target.code);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'watchlist',
        status: 'executed',
        title: `已移出自选 · ${target.name}`,
        summary: `${target.name}（${target.code}）已从自选列表移除（不影响已有持仓流水）`,
        warnings: [],
        undoKind: 'fund',
        undoSnapshot,
      },
    };
  }

  if (action === 'move_group') {
    const target = resolveFundTarget(args.fundCode || args.fundQuery || args.query, fundStore.funds || [], []);
    const groupName = String(args.group || args.groupName || '').trim();
    if (!target || !groupName) {
      return { ok: false, message: '请指明要移动的基金与目标分组名称' };
    }
    if (!(fundStore.groups || []).includes(groupName)) {
      fundStore.addGroup(groupName);
    }
    fundStore.setFundGroup(target.code, groupName);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'watchlist',
        status: 'executed',
        title: `已调整自选分组 · ${target.name}`,
        summary: `${target.name}（${target.code}）已移至「${groupName}」分组`,
        warnings: [],
        undoKind: 'fund',
        undoSnapshot,
      },
    };
  }

  return { ok: false, message: `不支持的自选操作：${action}` };
}

/**
 * 2. 账本交易直控：模拟加仓 / 减仓 / 原子基金转换 / 修改持仓校准 / 批量调仓 / 清空单基流水（全部附带 Undo 快照）
 */
export async function executeDirectTradeAction(args = {}, ctx = {}) {
  const { tradeStore, fundStore, accounts = [], selectedAccountId = 'alipay' } = ctx;
  if (!tradeStore) return { ok: false, message: '账本引擎未就绪' };

  const acc = resolveAccountTarget(
    args.accountId || args.accountName,
    accounts,
    selectedAccountId === 'all' ? 'alipay' : selectedAccountId
  );
  const safeAcc = acc.id === 'all' ? { id: 'alipay', name: '支付宝' } : acc;
  const undoSnapshot = tradeStore.createUndoSnapshot();
  const warnings = [];

  // 批量调仓直控（一次指令多只基金组合加减仓）
  if (Array.isArray(args.batchItems) && args.batchItems.length > 0) {
    const doneParts = [];
    for (const item of args.batchItems.slice(0, 8)) {
      const f = await resolveOrFetchFund(item.fundCode || item.fundQuery, ctx);
      if (!f?.code) continue;
      if (fundStore?.ensureFund) fundStore.ensureFund(f);
      const nav = Number(f.nav) > 0 ? Number(f.nav) : 1;
      const dir = item.action === 'sell' ? 'sell' : 'buy';
      const amt = Number(item.amount) || 0;
      const sh = Number(item.shares) || (amt > 0 ? amt / nav : 0);
      if (dir === 'buy' && amt > 0) {
        tradeStore.executeBuy({
          fundCode: f.code,
          fundName: f.name,
          amount: amt,
          nav,
          method: 'manual',
          note: '智囊指令-批量加仓',
          accountId: safeAcc.id,
        });
        doneParts.push(`${f.name} 加仓 ¥${amt}`);
      } else if (dir === 'sell' && sh > 0) {
        const avail = tradeStore.getAvailableShares(f.code, null, safeAcc.id);
        const safeSh = Math.min(avail, sh);
        if (safeSh > 0) {
          const sellTx = tradeStore.executeSell({
            fundCode: f.code,
            fundName: f.name,
            shares: safeSh,
            nav,
            method: 'manual',
            note: '智囊指令-批量减仓',
            accountId: safeAcc.id,
          });
          if (sellTx?.holdingDays < 7) {
            warnings.push(`${f.name} 当前持有仅 ${sellTx.holdingDays} 天，已按 1.5% 短期赎回费模拟计算（如误操作可点撤销）`);
          }
          doneParts.push(`${f.name} 减仓 ${safeSh.toFixed(2)} 份`);
        }
      }
    }
    if (doneParts.length === 0) {
      return { ok: false, message: '批量调仓未命中有效基金或可用份额不足' };
    }
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已完成批量模拟调仓（${doneParts.length} 笔）`,
        summary: `${safeAcc.name} · ${doneParts.join('；')}`,
        warnings,
        undoKind: 'trade',
        undoSnapshot,
      },
    };
  }

  const action = String(args.action || 'buy').toLowerCase();
  const fund = await resolveOrFetchFund(args.fundCode || args.fundQuery || args.query, ctx);
  if (!fund?.code) {
    return {
      ok: false,
      needsClarification: true,
      message: `未找到与「${args.fundCode || args.fundQuery || args.query || '未指定'}」匹配的基金，请提供基金简称或 6 位代码。`,
    };
  }

  if (fundStore?.ensureFund && (action === 'buy' || action === 'modify')) {
    fundStore.ensureFund(fund);
  }
  const nav = Number(fund.nav) > 0 ? Number(fund.nav) : 1;

  if (action === 'clear_fund_history') {
    tradeStore.clearTransactions(fund.code, safeAcc.id);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已清空持仓记录 · ${fund.name}`,
        summary: `${safeAcc.name} 中 ${fund.name}（${fund.code}）的全部模拟交易记录已清空`,
        warnings: [],
        undoKind: 'trade',
        undoSnapshot,
      },
    };
  }

  const amount = Number(args.amount) || 0;
  const shares = Number(args.shares) || 0;

  if (action === 'buy') {
    if (amount <= 0) return { ok: false, needsClarification: true, message: '请指定模拟加仓金额（元）。' };
    const tx = tradeStore.executeBuy({
      fundCode: fund.code,
      fundName: fund.name,
      amount,
      nav,
      method: 'manual',
      note: '智囊指令-直控加仓',
      accountId: safeAcc.id,
    });
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已模拟加仓 · ${fund.name}`,
        summary: `${safeAcc.name} · 加仓 ¥${amount.toFixed(2)}（约 ${tx.shares} 份，参考净值 ${nav.toFixed(4)}）`,
        warnings: [],
        undoKind: 'trade',
        undoSnapshot,
        fundAction: fund,
      },
    };
  }

  if (action === 'sell') {
    const avail = tradeStore.getAvailableShares(fund.code, null, safeAcc.id);
    if (avail <= 0) {
      return { ok: false, message: `账户「${safeAcc.name}」当前未持有 ${fund.name}（${fund.code}）` };
    }
    const targetShares =
      args.sellAll === true
        ? avail
        : shares > 0
          ? Math.min(avail, shares)
          : amount > 0
            ? Math.min(avail, Number((amount / nav).toFixed(4)))
            : 0;
    if (targetShares <= 0) {
      return { ok: false, needsClarification: true, message: '请指定减仓金额、份额或说明是否全部清仓。' };
    }
    const tx = tradeStore.executeSell({
      fundCode: fund.code,
      fundName: fund.name,
      shares: targetShares,
      nav,
      method: 'manual',
      note: '智囊指令-直控减仓',
      accountId: safeAcc.id,
    });
    if (tx.holdingDays < 7) {
      warnings.push(
        `注意：当前平均持有 ${tx.holdingDays} 天（未满 7 自然日），已按 ${(tx.feeRate * 100).toFixed(2)}% 计算惩罚性赎回费 ¥${tx.fee.toFixed(2)}`
      );
    }
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已模拟减仓 · ${fund.name}`,
        summary: `${safeAcc.name} · 减仓 ${targetShares.toFixed(2)} 份（预估净到账 ¥${tx.netAmount.toFixed(2)}）`,
        warnings,
        undoKind: 'trade',
        undoSnapshot,
        fundAction: fund,
      },
    };
  }

  if (action === 'convert') {
    const targetFund = await resolveOrFetchFund(args.targetFundCode || args.targetFundQuery, ctx);
    if (!targetFund?.code || targetFund.code === fund.code) {
      return { ok: false, needsClarification: true, message: '请指定要转入的另一只目标基金名称或代码。' };
    }
    if (fundStore?.ensureFund) fundStore.ensureFund(targetFund);
    const avail = tradeStore.getAvailableShares(fund.code, null, safeAcc.id);
    if (avail <= 0) {
      return { ok: false, message: `账户「${safeAcc.name}」当前未持有 ${fund.name}` };
    }
    const sellSh =
      shares > 0
        ? Math.min(avail, shares)
        : amount > 0
          ? Math.min(avail, Number((amount / nav).toFixed(4)))
          : Number((avail * 0.5).toFixed(4));
    const toNav = Number(targetFund.nav) > 0 ? Number(targetFund.nav) : 1;
    const res = tradeStore.executeConvert({
      fromFundCode: fund.code,
      fromFundName: fund.name,
      toFundCode: targetFund.code,
      toFundName: targetFund.name,
      shares: sellSh,
      fromNav: nav,
      toNav,
      accountId: safeAcc.id,
    });
    if (!res) return { ok: false, message: '基金转换执行失败，请检查份额参数' };
    if (res.holdingDays < 7) {
      warnings.push(`转出基金当前持有 ${res.holdingDays} 天（未满 7 天），已计入 1.5% 短期赎回费`);
    }
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已模拟转换 · ${fund.name} → ${targetFund.name}`,
        summary: `${safeAcc.name} · 转出 ${sellSh.toFixed(2)} 份（净额 ¥${res.sellTx.netAmount.toFixed(2)}）自动买入 ${targetFund.name} ${res.buyTx.shares} 份`,
        warnings,
        undoKind: 'trade',
        undoSnapshot,
        fundAction: targetFund,
      },
    };
  }

  if (action === 'modify') {
    const pos = tradeStore.getPosition(fund.code, nav, 0, null, safeAcc.id);
    const finalAmt = amount > 0 ? amount : shares > 0 ? shares * nav : pos?.currentValue || 0;
    if (finalAmt <= 0) {
      return { ok: false, needsClarification: true, message: '请提供修改后的持有金额或持有份额。' };
    }
    const finalProfit =
      typeof args.holdingProfit === 'number' && Number.isFinite(args.holdingProfit)
        ? args.holdingProfit
        : pos?.holdingProfit || 0;
    const finalShares = shares > 0 ? shares : finalAmt / nav;
    const finalInvested = Math.max(0.01, finalAmt - finalProfit);
    const buyTxs = (tradeStore.transactions || []).filter(
      (tx) => tx.fundCode === fund.code && (tx.accountId || 'alipay') === safeAcc.id && tx.type === 'buy'
    );
    const days =
      typeof args.holdingDays === 'number' && Number.isFinite(args.holdingDays)
        ? Math.max(0, Math.round(args.holdingDays))
        : Math.max(0, calcAvgHoldingDays(buyTxs));

    tradeStore.calibratePosition({
      fundCode: fund.code,
      fundName: fund.name,
      accountId: safeAcc.id,
      shares: finalShares,
      costPrice: finalInvested / finalShares,
      amount: finalInvested,
      holdingDays: days,
    });
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'trade_operation',
        status: 'executed',
        title: `已修改持仓 · ${fund.name}`,
        summary: `${safeAcc.name} · 持有金额 ¥${finalAmt.toFixed(2)} · 持有收益 ${finalProfit >= 0 ? '+' : ''}¥${finalProfit.toFixed(2)} · 持有 ${days} 天`,
        warnings: days < 7 ? ['当前校准持有天数不足 7 天，系统已同步开启 1.5% 赎回费预警'] : [],
        undoKind: 'trade',
        undoSnapshot,
        fundAction: fund,
      },
    };
  }

  return { ok: false, message: `不支持的交易动作：${action}` };
}

/**
 * 3. 定时加减仓与待复核定时单直控（创建/修改/暂停/恢复/取消/一键确认或跳过待复核账单）
 */
export async function executeDirectScheduledPlanAction(args = {}, ctx = {}) {
  const { tradeStore, fundStore, accounts = [], selectedAccountId = 'alipay' } = ctx;
  if (!tradeStore) return { ok: false, message: '账本引擎未就绪' };

  const action = String(args.action || 'upsert').toLowerCase();
  const undoSnapshot = tradeStore.createUndoSnapshot();

  // 一键确认或跳过今日待复核定时账单
  if (action === 'confirm_all_pending' || action === 'confirm_pending' || action === 'dismiss_pending') {
    const active = tradeStore.getActivePendingOrders('all');
    if (active.length === 0) {
      return { ok: false, message: '当前没有待复核的定时加减仓账单' };
    }
    let targets = active;
    if (action !== 'confirm_all_pending' && (args.fundCode || args.fundQuery)) {
      const f = resolveFundTarget(args.fundCode || args.fundQuery, fundStore?.funds || [], tradeStore.transactions || []);
      if (f) targets = active.filter((o) => o.fundCode === f.code);
    }
    if (targets.length === 0) return { ok: false, message: '未匹配到对应的待复核定时单' };

    let count = 0;
    for (const ord of targets) {
      if (action === 'dismiss_pending') {
        tradeStore.dismissPendingOrder(ord.id);
        count++;
      } else {
        const liveNav = (fundStore?.funds || []).find((x) => x.code === ord.fundCode)?.nav || ord.nav || 1;
        if (tradeStore.confirmPendingOrder(ord.id, liveNav)) count++;
      }
    }
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'scheduled_plan',
        status: 'executed',
        title: action === 'dismiss_pending' ? `已跳过 ${count} 笔定时账单` : `已确认入账 ${count} 笔定时账单`,
        summary: targets.map((o) => `${o.fundName} ¥${o.amount}`).join('、'),
        warnings: [],
        undoKind: 'trade',
        undoSnapshot,
      },
    };
  }

  const fund = await resolveOrFetchFund(args.fundCode || args.fundQuery || args.query, ctx);
  if (!fund?.code) {
    return {
      ok: false,
      needsClarification: true,
      message: `未找到与「${args.fundCode || args.fundQuery || '未指定'}」匹配的基金，请提供基金代码或名称。`,
    };
  }
  if (fundStore?.ensureFund) fundStore.ensureFund(fund);

  const direction =
    args.direction === 'sell' || /减仓|卖出|止盈|赎回/.test(String(args.direction || '')) ? 'sell' : 'buy';
  const dirLabel = direction === 'sell' ? '定时减仓' : '定时加仓';
  const acc = resolveAccountTarget(
    args.accountId || args.accountName,
    accounts,
    selectedAccountId === 'all' ? 'alipay' : selectedAccountId
  );
  const safeAcc = acc.id === 'all' ? { id: 'alipay', name: '支付宝' } : acc;

  if (action === 'cancel') {
    tradeStore.removeDCAPlan(fund.code, safeAcc.id, direction);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'scheduled_plan',
        status: 'executed',
        title: `已取消${dirLabel}计划 · ${fund.name}`,
        summary: `${safeAcc.name} 中该基金的${dirLabel}计划已移除`,
        warnings: [],
        undoKind: 'trade',
        undoSnapshot,
      },
    };
  }

  const existing = tradeStore.getDCAPlan(fund.code, safeAcc.id, direction);
  const amount = Math.round(Number(args.amount) || existing?.amount || 0);
  if (action === 'upsert' && amount < 10) {
    return { ok: false, needsClarification: true, message: `请补充每期${dirLabel}金额（至少 10 元）。` };
  }

  const frequency = ['daily', 'weekly', 'biweekly', 'monthly'].includes(args.frequency)
    ? args.frequency
    : existing?.frequency || 'weekly';
  const dayOfWeek = Math.min(5, Math.max(1, Number(args.dayOfWeek) || existing?.dayOfWeek || 3));
  const dayOfMonth = Math.min(28, Math.max(1, Number(args.dayOfMonth) || existing?.dayOfMonth || 15));
  const execTime = /^\d{1,2}:\d{2}$/.test(String(args.execTime || ''))
    ? args.execTime
    : existing?.execTime || '14:30';
  const isActive = action === 'pause' ? false : true;

  const saved = tradeStore.saveDCAPlan({
    fundCode: fund.code,
    fundName: fund.name,
    accountId: safeAcc.id,
    direction,
    amount: Math.max(10, amount),
    frequency,
    dayOfWeek,
    dayOfMonth,
    execTime,
    isActive,
    startDate: existing?.startDate || new Date().toISOString(),
  });
  if (saved) {
    await syncScheduledPlanNotification(saved).catch(() => {});
  }

  const scheduleText =
    frequency === 'daily'
      ? `每个交易日 ${execTime}`
      : frequency === 'monthly'
        ? `每月 ${dayOfMonth} 号 ${execTime}`
        : `${FREQ_NAMES[frequency]}${WEEKDAY_NAMES[dayOfWeek]} ${execTime}`;

  return {
    ok: true,
    receipt: {
      id: `act-${generateId()}`,
      kind: 'scheduled_plan',
      status: 'executed',
      title: `${action === 'pause' ? '已暂停' : '已生效'}${dirLabel} · ${fund.name}`,
      summary: `${safeAcc.name} · ${scheduleText} ${dirLabel} ¥${Math.max(10, amount)}（到点自动生成待复核模拟账单并推送通知）`,
      warnings: [],
      undoKind: 'trade',
      undoSnapshot,
      fundAction: fund,
    },
  };
}

/**
 * 4. 账户体系直控：切换、新建、重命名、删除账户（删账户默认同步清除该账户名下持仓/流水，不污染其他账户，支持一键撤销）
 */
export function executeAccountAction(args = {}, ctx = {}) {
  const { accountStore, tradeStore } = ctx;
  if (!accountStore) return { ok: false, message: '账户管理未就绪' };

  const action = String(args.action || 'switch').toLowerCase();
  const undoSnapshot = captureAccountSnapshot(accountStore, tradeStore);

  if (action === 'switch') {
    const acc = resolveAccountTarget(args.accountName || args.accountId, accountStore.accounts || [], 'all');
    accountStore.selectAccount(acc.id);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'account',
        status: 'executed',
        title: `已切换账户视角 · ${acc.name}`,
        summary: `当前持仓、日历、盈亏分析与智囊查账视角已切换至「${acc.name}」`,
        warnings: [],
        undoKind: 'account',
        undoSnapshot,
      },
    };
  }

  if (action === 'add') {
    const name = String(args.name || args.accountName || '').trim();
    if (!name) return { ok: false, message: '请提供要新建的账户名称' };
    const role = ['real', 'sim', 'unset'].includes(args.role) ? args.role : 'unset';
    const created = accountStore.addAccount(name, args.color, role);
    if (!created) return { ok: false, message: `账户「${name}」已存在或名称无效` };
    if (args.switchTo !== false) accountStore.selectAccount(created.id);
    const roleText = role === 'real' ? '（实盘账户）' : role === 'sim' ? '（模拟账户）' : '';
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'account',
        status: 'executed',
        title: `已新建账户 · ${created.name}${roleText}`,
        summary: `已创建独立记账账户「${created.name}」${roleText}并切换至该账户视角`,
        warnings: [],
        undoKind: 'account',
        undoSnapshot,
      },
    };
  }

  if (action === 'set_role') {
    const target = resolveAccountTarget(args.accountName || args.accountId, accountStore.accounts || [], null);
    const role = ['real', 'sim', 'unset'].includes(args.role) ? args.role : null;
    if (!target || target.id === 'all' || !role) {
      return { ok: false, message: '请指明具体账户名与账户性质（real=实盘 / sim=模拟 / unset=未标注）' };
    }
    const res = accountStore.setAccountRole?.(target.id, role);
    if (!res?.ok) return { ok: false, message: res?.reason || '账户身份更新失败' };
    const roleLabel = role === 'real' ? '实盘账户' : role === 'sim' ? '模拟账户' : '未标注';
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'account',
        status: 'executed',
        title: `已标注「${target.name}」为${roleLabel}`,
        summary:
          role === 'real'
            ? `后续智囊对「${target.name}」将优先执行实盘风控、回撤保护与 7 天赎回费提醒`
            : role === 'sim'
              ? `后续智囊对「${target.name}」将侧重策略试错与量化回测探索`
              : `已重置「${target.name}」的账户性质标注`,
        warnings: [],
        undoKind: 'account',
        undoSnapshot,
      },
    };
  }

  if (action === 'rename') {
    const target = resolveAccountTarget(args.accountName || args.accountId, accountStore.accounts || [], null);
    const newName = String(args.newName || '').trim();
    if (!target || target.id === 'all' || !newName) {
      return { ok: false, message: '请指定原账户名与新账户名' };
    }
    const res = accountStore.renameAccount(target.id, newName, args.color);
    if (!res.ok) return { ok: false, message: res.reason || '重命名失败' };
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'account',
        status: 'executed',
        title: `已重命名账户 · ${target.name} → ${newName}`,
        summary: `该账户下的历史流水与定投计划已完整保留`,
        warnings: [],
        undoKind: 'account',
        undoSnapshot,
      },
    };
  }

  if (action === 'remove') {
    const target = resolveAccountTarget(args.accountName || args.accountId, accountStore.accounts || [], null);
    if (!target || target.id === 'all') return { ok: false, message: '未找到要删除的具体账户，请核对账户名称' };

    const rawMerge = args.mergeIntoAccountName || args.mergeIntoAccountId;
    let mergeTarget = null;
    if (rawMerge) {
      mergeTarget = resolveAccountTarget(rawMerge, accountStore.accounts || [], null);
      if (!mergeTarget || mergeTarget.id === 'all' || mergeTarget.id === target.id) {
        return { ok: false, message: '指定的合并目标账户无效，已取消删除' };
      }
    }

    const res = accountStore.removeAccount(target.id);
    if (!res.ok) return { ok: false, message: '无法删除（至少需保留 1 个账户）' };

    let summary = '原账户及名下记录已清除，支持一键撤销';
    if (mergeTarget && tradeStore?.reassignAccount) {
      tradeStore.reassignAccount(target.id, mergeTarget.id);
      summary = `原账户内流水已按你的要求合并至「${mergeTarget.name}」，支持一键撤销`;
    } else if (tradeStore?.removeAccountData) {
      const removed = tradeStore.removeAccountData(target.id);
      summary =
        removed?.totalRemoved > 0
          ? `已同步清除该账户下 ${removed.totalRemoved} 条持仓/流水与相关计划（未并入其他账户），支持一键撤销`
          : '该账户无关联记录，已删除并支持一键撤销';
    }

    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'account',
        status: 'executed',
        title: `已删除账户 · ${target.name}`,
        summary,
        warnings: [],
        undoKind: 'account',
        undoSnapshot,
      },
    };
  }

  return { ok: false, message: `不支持的账户操作：${action}` };
}

/**
 * 5. 策略库直控：开关内置/自定义策略、自然语言新建策略 Skill、删除自定义策略
 */
export function executeStrategyAction(args = {}, ctx = {}) {
  const { strategyStore } = ctx;
  if (!strategyStore) return { ok: false, message: '策略库未就绪' };

  const action = String(args.action || 'toggle').toLowerCase();
  const undoSnapshot = captureStrategySnapshot(strategyStore);
  const all = strategyStore.getAllStrategies();

  if (action === 'create') {
    const name = String(args.name || '').trim();
    const rules = Array.isArray(args.rules) ? args.rules.filter(Boolean) : [];
    const desc = String(args.description || args.summary || rules[0] || '').trim();
    if (!name || (!desc && rules.length === 0)) {
      return { ok: false, message: '请提供策略名称与核心执行规则' };
    }
    const payload = JSON.stringify({
      name,
      category: args.category || '自定义策略',
      description: desc,
      rules: rules.length > 0 ? rules : [desc],
      promptInstruction: args.promptInstruction || rules.join('；') || desc,
      tags: Array.isArray(args.tags) && args.tags.length > 0 ? args.tags : ['智囊创建'],
    });
    const res = strategyStore.importFromText(payload, `${name}.json`);
    if (!res.ok) return { ok: false, message: res.error || '策略创建失败' };
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'strategy',
        status: 'executed',
        title: `已创建并启用策略 · ${name}`,
        summary: desc || rules.join('；'),
        warnings: [],
        undoKind: 'strategy',
        undoSnapshot,
      },
    };
  }

  const q = String(args.strategyQuery || args.name || args.strategyId || '').trim().toLowerCase();
  const target = all.find(
    (s) => s.id.toLowerCase() === q || (s.name || '').toLowerCase().includes(q)
  );
  if (!target) {
    return { ok: false, message: `策略库中未找到与「${args.strategyQuery || args.name}」匹配的策略` };
  }

  if (action === 'remove') {
    if (target.source === 'builtin') {
      strategyStore.toggleStrategy(target.id, false);
      return {
        ok: true,
        receipt: {
          id: `act-${generateId()}`,
          kind: 'strategy',
          status: 'executed',
          title: `已停用内置策略 · ${target.name}`,
          summary: `内置策略不可删除，已为你关闭停用`,
          warnings: [],
          undoKind: 'strategy',
          undoSnapshot,
        },
      };
    }
    strategyStore.removeCustomStrategy(target.id);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'strategy',
        status: 'executed',
        title: `已删除自定义策略 · ${target.name}`,
        summary: `该策略已从本地策略库移除`,
        warnings: [],
        undoKind: 'strategy',
        undoSnapshot,
      },
    };
  }

  const nextVal = action === 'enable' ? true : action === 'disable' ? false : !target.enabled;
  strategyStore.toggleStrategy(target.id, nextVal);
  return {
    ok: true,
    receipt: {
      id: `act-${generateId()}`,
      kind: 'strategy',
      status: 'executed',
      title: `${nextVal ? '已启用' : '已关闭'}策略 · ${target.name}`,
      summary: target.summary || '',
      warnings: [],
      undoKind: 'strategy',
      undoSnapshot,
    },
  };
}

/**
 * 7. 历史日/月/年收益补录直控（补全导入前的历史盈亏，自动融入收益日历与盈亏分析，支持一键撤销）
 */
export function executeHistoricalPnlAction(args = {}, ctx = {}) {
  const { tradeStore, accounts = [], selectedAccountId = 'alipay' } = ctx;
  if (!tradeStore) return { ok: false, message: '账本存储未就绪' };

  const action = String(args.action || 'upsert').toLowerCase();
  const acc = resolveAccountTarget(
    args.accountName || args.accountId,
    accounts,
    selectedAccountId === 'all' ? 'alipay' : selectedAccountId
  );
  const safeAcc = acc.id === 'all' ? { id: 'alipay', name: '支付宝' } : acc;

  if (action === 'query') {
    const all = tradeStore.historicalPnl || [];
    const filtered =
      args.accountName || args.accountId
        ? all.filter((h) => (h.accountId || 'alipay') === safeAcc.id)
        : all;
    return {
      ok: true,
      queryResult: {
        totalRecords: filtered.length,
        records: filtered.slice(0, 60).map((r) => ({
          id: r.id,
          accountId: r.accountId,
          granularity: r.granularity,
          periodKey: r.periodKey,
          amount: r.amount,
          returnRate: r.returnRate,
          note: r.note || '',
          source: r.source || 'manual',
        })),
      },
    };
  }

  const undoSnapshot = tradeStore.createUndoSnapshot();

  if (action === 'remove') {
    const key = String(args.periodKey || args.date || '').trim();
    if (!key) return { ok: false, message: '请指定要删除的历史收益周期（如 2026-10 或 2025）' };
    tradeStore.removeHistoricalPnl({
      accountId: safeAcc.id,
      granularity: args.granularity,
      periodKey: key,
    });
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'historical_pnl',
        status: 'executed',
        title: `已移除历史收益补录 · ${key}`,
        summary: `已从「${safeAcc.name}」移除 ${key} 的历史补录收益`,
        warnings: [],
        undoKind: 'trade',
        undoSnapshot,
      },
    };
  }

  const rawRecords = Array.isArray(args.records) && args.records.length > 0
    ? args.records
    : args.periodKey !== undefined && args.amount !== undefined
      ? [
          {
            granularity: args.granularity,
            periodKey: args.periodKey,
            amount: args.amount,
            returnRate: args.returnRate,
            note: args.note,
          },
        ]
      : [];

  if (rawRecords.length === 0) {
    return {
      ok: false,
      message: '请提供至少一条包含 periodKey（如 2026-11 / 2025 / 2026-11-18）与 amount（元）的历史收益记录',
    };
  }

  const saved = tradeStore.upsertHistoricalPnl(rawRecords, safeAcc.id, 'agent');
  if (!saved || saved.length === 0) {
    return { ok: false, message: '历史收益周期或金额格式无效，未能写入' };
  }

  const granCount = { day: 0, month: 0, year: 0 };
  for (const r of saved) granCount[r.granularity] = (granCount[r.granularity] || 0) + 1;
  const parts = [];
  if (granCount.day) parts.push(`${granCount.day} 条日收益`);
  if (granCount.month) parts.push(`${granCount.month} 条月收益`);
  if (granCount.year) parts.push(`${granCount.year} 条年收益`);
  const previewText = saved
    .slice(0, 4)
    .map((r) => `${r.periodKey}: ${r.amount >= 0 ? '+' : ''}¥${r.amount}`)
    .join('，');

  return {
    ok: true,
    savedCount: saved.length,
    receipt: {
      id: `act-${generateId()}`,
      kind: 'historical_pnl',
      status: 'executed',
      title: `已补全历史收益（${parts.join(' + ')}）`,
      summary: `${safeAcc.name} · ${previewText}${saved.length > 4 ? ` 等共 ${saved.length} 条` : ''}（已同步至收益日历与盈亏分析）`,
      warnings: [],
      undoKind: 'trade',
      undoSnapshot,
    },
  };
}

/**
 * 6. 全局设置直控（使用真实的 useSettingsStore.updateSettings 接口！支持主题/高刷/玻璃/FPS/止盈止损/尾盘提醒）
 */
export async function executeSettingsAction(args = {}, ctx = {}) {
  const { settingsStore } = ctx;
  if (!settingsStore) return { ok: false, message: '设置存储未就绪' };

  const undoSnapshot = captureSettingsSnapshot(settingsStore);
  const patch = {};
  const parts = [];

  if (['light', 'dark', 'system'].includes(args.themeMode)) {
    patch.themeMode = args.themeMode;
    parts.push(`主题 → ${args.themeMode === 'dark' ? '深色模式' : args.themeMode === 'light' ? '浅色模式' : '跟随系统'}`);
  }
  if (['120', '60', 'off'].includes(String(args.motionFps || ''))) {
    patch.motionFps = String(args.motionFps);
    parts.push(`动效帧率 → ${patch.motionFps === 'off' ? '极简无动效' : `${patch.motionFps}Hz`}`);
  }
  if (typeof args.glassRefraction === 'boolean') {
    patch.glassRefraction = args.glassRefraction;
    parts.push(args.glassRefraction ? '开启液态玻璃光学折射' : '关闭液态玻璃边缘折射');
  }
  if (typeof args.showFpsHud === 'boolean') {
    patch.showFpsHud = args.showFpsHud;
    parts.push(args.showFpsHud ? '开启实时帧率悬浮监视' : '关闭帧率监视');
  }
  if (typeof args.takeProfit === 'number' && Number.isFinite(args.takeProfit)) {
    patch.takeProfit = Math.min(200, Math.max(1, args.takeProfit));
    parts.push(`止盈线 → +${patch.takeProfit}%`);
  }
  if (typeof args.stopLoss === 'number' && Number.isFinite(args.stopLoss)) {
    patch.stopLoss = -Math.min(60, Math.max(1, Math.abs(args.stopLoss)));
    parts.push(`止损线 → ${patch.stopLoss}%`);
  }
  const remEnabled =
    typeof args.reminderEnabled === 'boolean'
      ? args.reminderEnabled
      : typeof args.dailyReminderEnabled === 'boolean'
        ? args.dailyReminderEnabled
        : undefined;
  if (typeof remEnabled === 'boolean') {
    patch.reminderEnabled = remEnabled;
    parts.push(remEnabled ? '开启每日尾盘提醒' : '关闭每日尾盘提醒');
  }
  const remTime = args.reminderTime || args.dailyReminderTime;
  if (typeof remTime === 'string' && /^\d{1,2}:\d{2}$/.test(remTime)) {
    patch.reminderTime = remTime;
    parts.push(`尾盘提醒时间 → ${remTime}`);
  }
  const personaLabels = {
    researcher: '买方研究员',
    buddy: '熟人养基搭子',
    risk_guard: '毒舌风控官',
    quant_bot: '极简量化机',
  };
  let changedPersona = null;
  if (args.personaId && personaLabels[args.personaId] && ctx.proactiveStore?.setPersonaId) {
    changedPersona = {
      prev: ctx.proactiveStore.personaId || 'researcher',
      next: args.personaId,
    };
    parts.push(`芝麻人设 → ${personaLabels[args.personaId]}`);
  }

  if (parts.length === 0) {
    return { ok: false, message: '未检测到可修改的设置项参数' };
  }

  if (Object.keys(patch).length > 0) {
    settingsStore.updateSettings(patch);
  }
  if (changedPersona) {
    ctx.proactiveStore.setPersonaId(changedPersona.next);
    undoSnapshot._prevPersonaId = changedPersona.prev;
  }
  if (patch.reminderEnabled !== undefined || patch.reminderTime !== undefined) {
    const enabled = patch.reminderEnabled !== undefined ? patch.reminderEnabled : settingsStore.reminderEnabled;
    const time = patch.reminderTime || settingsStore.reminderTime || '14:40';
    await syncDailyReminder(enabled, time).catch(() => {});
  }

  return {
    ok: true,
    receipt: {
      id: `act-${generateId()}`,
      kind: 'settings_change',
      status: 'executed',
      title: '已更新应用设置',
      summary: parts.join(' · '),
      warnings: [],
      undoKind: 'settings',
      undoSnapshot,
    },
  };
}

/**
 * 8. 芝麻长期记忆库管理（query / add / remove，附带一键撤销）
 */
export function executeMemoryAction(args = {}, ctx = {}) {
  const { sesameStore } = ctx;
  if (!sesameStore) return { ok: false, message: '芝麻记忆库未就绪' };

  const action = String(args.action || 'add').toLowerCase();
  const prevMemories = (sesameStore.memories || []).map((m) => ({ ...m }));

  if (action === 'query') {
    return {
      ok: true,
      queryResult: {
        count: prevMemories.length,
        memories: prevMemories.map((m) => ({
          id: m.id,
          category: m.category,
          content: m.content,
          source: m.source,
        })),
      },
    };
  }

  if (action === 'remove') {
    const kw = String(args.memoryId || args.content || '').trim().toLowerCase();
    if (!kw) return { ok: false, message: '请指定要删除的记忆 ID 或关键词' };
    const hit = prevMemories.find(
      (m) => m.id === kw || (m.content || '').toLowerCase().includes(kw)
    );
    if (!hit) return { ok: false, message: `未找到与「${kw}」匹配的记忆` };

    sesameStore.removeMemory(hit.id);
    return {
      ok: true,
      receipt: {
        id: `act-${generateId()}`,
        kind: 'memory',
        status: 'executed',
        title: '已忘记 1 条芝麻记忆',
        summary: `已移除：${hit.content}`,
        warnings: [],
        undoKind: 'sesame',
        undoSnapshot: { memories: prevMemories },
      },
    };
  }

  const content = String(args.content || '').trim();
  if (!content) return { ok: false, message: '请提供需要记住的偏好或规则内容' };
  const category = ['preference', 'risk', 'account', 'habit'].includes(args.category)
    ? args.category
    : 'preference';
  const created = sesameStore.addMemory({ content, category, source: 'agent' });
  const catNames = {
    preference: '投资偏好',
    risk: '风控底线',
    account: '账户分工',
    habit: '沟通习惯',
  };

  return {
    ok: true,
    receipt: {
      id: `act-${generateId()}`,
      kind: 'memory',
      status: 'executed',
      title: `芝麻已记住（${catNames[category]}）`,
      summary: created?.content || content,
      warnings: [],
      undoKind: 'sesame',
      undoSnapshot: { memories: prevMemories },
    },
  };
}

/**
 * 统一一键撤销（覆盖全站全部 6 个 Store！）
 */
export function undoExecutedAction(undoKind, undoSnapshot, stores = {}) {
  const { tradeStore, fundStore, accountStore, strategyStore, settingsStore, sesameStore } = stores;
  if (!undoSnapshot) return false;

  if (undoKind === 'trade' && tradeStore?.restoreUndoSnapshot) {
    return tradeStore.restoreUndoSnapshot(undoSnapshot);
  }
  if (undoKind === 'fund' && fundStore?.replaceAll) {
    fundStore.replaceAll(undoSnapshot);
    return true;
  }
  if (undoKind === 'account' && accountStore?.replaceAll) {
    accountStore.replaceAll({
      accounts: undoSnapshot.accounts,
      selectedAccountId: undoSnapshot.selectedAccountId,
    });
    if (undoSnapshot.tradeSnapshot && tradeStore?.restoreUndoSnapshot) {
      tradeStore.restoreUndoSnapshot(undoSnapshot.tradeSnapshot);
    }
    return true;
  }
  if (undoKind === 'strategy' && strategyStore?.replaceState) {
    strategyStore.replaceState(undoSnapshot);
    return true;
  }
  if (undoKind === 'sesame' && sesameStore?.replaceState) {
    sesameStore.replaceState(undoSnapshot);
    return true;
  }
  if (undoKind === 'settings' && settingsStore?.updateSettings) {
    const { _prevPersonaId, ...rest } = undoSnapshot;
    settingsStore.updateSettings(rest);
    if (_prevPersonaId && stores.proactiveStore?.setPersonaId) {
      stores.proactiveStore.setPersonaId(_prevPersonaId);
    }
    return true;
  }
  return false;
}
