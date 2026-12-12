/**
 * useAccountStore — 多账户账本状态管理
 * 支持任意增删改名（含支付宝、天天基金、理财通等全部账户），仅在全应用只剩 1 个账户时保护防删空
 */

import { create } from 'zustand';

import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
const STORAGE_KEY = 'yangji-accounts';

export const DEFAULT_ACCOUNTS = [
  { id: 'alipay', name: '支付宝', color: '#007aff', badge: '支', role: 'unset' },
  { id: 'tiantian', name: '天天基金', color: '#ff9500', badge: '天', role: 'unset' },
  { id: 'lct', name: '理财通', color: '#34c759', badge: '理', role: 'unset' },
];

export const ACCOUNT_ROLES = {
  real: '实盘',
  sim: '模拟',
  unset: '未标注',
};

function normalizeAccountRole(role) {
  if (role === 'real' || role === 'sim') return role;
  return 'unset';
}

function normalizeAccountsList(list) {
  if (!Array.isArray(list) || list.length === 0) return DEFAULT_ACCOUNTS;
  return list.map((a) => ({
    ...a,
    role: normalizeAccountRole(a?.role),
  }));
}

export const ACCOUNT_PALETTE = [
  '#007aff',
  '#ff9500',
  '#34c759',
  '#ff3b30',
  '#af52de',
  '#00c7be',
];

function loadAccounts() {
  try {
    const parsed = loadWithMigration(STORAGE_KEY);
    if (!parsed) {
      return { accounts: DEFAULT_ACCOUNTS, selectedAccountId: 'all' };
    }
    const accounts = normalizeAccountsList(parsed.accounts);
    const selectedAccountId =
      parsed.selectedAccountId === 'all' || accounts.some((a) => a.id === parsed.selectedAccountId)
        ? parsed.selectedAccountId
        : 'all';
    return { accounts, selectedAccountId };
  } catch {
    return { accounts: DEFAULT_ACCOUNTS, selectedAccountId: 'all' };
  }
}

function saveAccounts(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        withSchemaVersion({
          accounts: state.accounts,
          selectedAccountId: state.selectedAccountId,
        })
      )
    );
  } catch (err) {
    console.warn('[useAccountStore] 保存失败:', err);
  }
}

const useAccountStore = create((set, get) => {
  const initial = loadAccounts();

  return {
    accounts: initial.accounts,
    selectedAccountId: initial.selectedAccountId,

    selectAccount: (id) => {
      set((s) => {
        const next = { accounts: s.accounts, selectedAccountId: id || 'all' };
        saveAccounts(next);
        return { selectedAccountId: next.selectedAccountId };
      });
    },

    addAccount: (name, color, role = 'unset') => {
      const cleanName = String(name || '').trim().slice(0, 14);
      if (!cleanName) return null;
      const dup = get().accounts.find((a) => a.name === cleanName);
      if (dup) return null;

      const idx = get().accounts.length % ACCOUNT_PALETTE.length;
      const account = {
        id: `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        name: cleanName,
        color: color || ACCOUNT_PALETTE[idx],
        badge: cleanName.slice(0, 1),
        role: normalizeAccountRole(role),
      };

      set((s) => {
        const next = {
          accounts: [...s.accounts, account],
          selectedAccountId: s.selectedAccountId,
        };
        saveAccounts(next);
        return { accounts: next.accounts };
      });
      return account;
    },

    setAccountRole: (id, role = 'unset') => {
      const safeRole = normalizeAccountRole(role);
      const state = get();
      if (!id || !state.accounts.some((a) => a.id === id)) {
        return { ok: false, reason: '未找到目标账户' };
      }
      const updated = state.accounts.map((a) =>
        a.id === id ? { ...a, role: safeRole } : a
      );
      const next = { accounts: updated, selectedAccountId: state.selectedAccountId };
      saveAccounts(next);
      set({ accounts: updated });
      return { ok: true, role: safeRole };
    },

    renameAccount: (id, newName, newColor) => {
      const cleanName = String(newName || '').trim().slice(0, 14);
      if (!id || !cleanName) return { ok: false, reason: '账户名不能为空' };
      const state = get();
      const dup = state.accounts.find((a) => a.id !== id && a.name === cleanName);
      if (dup) return { ok: false, reason: '已存在同名账户' };

      const updated = state.accounts.map((a) =>
        a.id === id
          ? {
              ...a,
              name: cleanName,
              badge: cleanName.slice(0, 1),
              color: newColor || a.color,
            }
          : a
      );
      const next = { accounts: updated, selectedAccountId: state.selectedAccountId };
      saveAccounts(next);
      set({ accounts: updated });
      return { ok: true };
    },

    removeAccount: (id) => {
      const state = get();
      if (state.accounts.length <= 1) return { ok: false, fallbackId: null };
      const remaining = state.accounts.filter((a) => a.id !== id);
      if (remaining.length === state.accounts.length) {
        return { ok: false, fallbackId: null };
      }
      const fallbackId = remaining[0]?.id || null;
      const nextSelected =
        state.selectedAccountId === id ? 'all' : state.selectedAccountId;
      const next = { accounts: remaining, selectedAccountId: nextSelected };
      saveAccounts(next);
      set(next);
      return { ok: true, fallbackId };
    },

    getAccountById: (id) => {
      const list = get().accounts;
      if (!id) return list[0] || DEFAULT_ACCOUNTS[0];
      return list.find((a) => a.id === id) || list[0] || DEFAULT_ACCOUNTS[0];
    },

    replaceAll: ({ accounts, selectedAccountId } = {}) => {
      const safeAccounts = normalizeAccountsList(accounts);
      const safeSelected =
        selectedAccountId === 'all' || safeAccounts.some((a) => a.id === selectedAccountId)
          ? selectedAccountId
          : 'all';
      const next = { accounts: safeAccounts, selectedAccountId: safeSelected };
      saveAccounts(next);
      set(next);
    },

    replaceAccounts: (accounts, selectedAccountId) => {
      get().replaceAll({ accounts, selectedAccountId });
    },
  };
});

export default useAccountStore;
