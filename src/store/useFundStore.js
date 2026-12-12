/**
 * Zustand 基金池与自选分组状态管理
 * 管理自选基金、分组、选中状态（持久化至 localStorage）
 * 以及盘中实时估值缓存（内存态）
 */

import { create } from 'zustand';

import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
/** 自选分组里的「全部」是数据值（作 id 用），不是文案；显示名走 i18n */
export const ALL_GROUP_SENTINEL = '全部';
export const DEFAULT_GROUPS = ['重点观察', '科技成长', '红利稳健'];

function loadFromStorage() {
  try {
    const parsed = loadWithMigration('fund-pool');
    if (!parsed) {
      return { funds: [], selectedFundCode: null, groups: DEFAULT_GROUPS };
    }
    return {
      funds: Array.isArray(parsed.funds) ? parsed.funds : [],
      selectedFundCode: parsed.selectedFundCode || null,
      groups:
        Array.isArray(parsed.groups) && parsed.groups.length > 0
          ? parsed.groups
          : DEFAULT_GROUPS,
    };
  } catch {
    return { funds: [], selectedFundCode: null, groups: DEFAULT_GROUPS };
  }
}

function saveToStorage(state) {
  try {
    localStorage.setItem(
      'fund-pool',
      JSON.stringify(
        withSchemaVersion({
          funds: state.funds,
          selectedFundCode: state.selectedFundCode,
          groups: state.groups,
        })
      )
    );
  } catch (e) {
    console.warn('Failed to save to localStorage:', e);
  }
}

const useFundStore = create((set, get) => {
  const initial = loadFromStorage();

  return {
    // ===== State =====
    funds: initial.funds,
    selectedFundCode: initial.selectedFundCode,
    groups: initial.groups,
    estimations: {}, // 非持久化：{ [code]: estimationData }

    // ===== Actions =====

    addFund: (fund) => {
      if (!fund?.code) return;
      const state = get();
      if (state.funds.some((f) => f.code === fund.code)) return;

      const defaultGroup = state.groups[0] || DEFAULT_GROUPS[0];
      const newFund = {
        code: fund.code,
        name: fund.name,
        type: fund.type || '',
        company: fund.company || '',
        nav: fund.nav || 0,
        gsz: fund.gsz || 0,
        accNav: fund.accNav || 0,
        dailyChange: fund.dailyChange || 0,
        navDate: fund.navDate || '',
        gzTime: fund.gzTime || '',
        group: fund.group || defaultGroup,
      };

      set((s) => {
        const newState = {
          funds: [...s.funds, newFund],
          selectedFundCode: s.selectedFundCode || fund.code,
          groups: s.groups,
        };
        saveToStorage(newState);
        return newState;
      });
    },

    ensureFund: (fund) => {
      if (!fund?.code) return;
      const exists = get().funds.some((f) => f.code === fund.code);
      if (exists) {
        get().updateFundData(fund.code, fund);
      } else {
        get().addFund(fund);
      }
    },

    removeFund: (code) => {
      set((s) => {
        const newFunds = s.funds.filter((f) => f.code !== code);
        const newSelected =
          s.selectedFundCode === code
            ? newFunds.length > 0
              ? newFunds[0].code
              : null
            : s.selectedFundCode;
        const newState = {
          funds: newFunds,
          selectedFundCode: newSelected,
          groups: s.groups,
        };
        saveToStorage(newState);
        return newState;
      });
    },

    updateFundData: (code, data) => {
      set((s) => {
        const newState = {
          funds: s.funds.map((f) =>
            f.code === code ? { ...f, ...data } : f
          ),
          selectedFundCode: s.selectedFundCode,
          groups: s.groups,
        };
        saveToStorage(newState);
        return { funds: newState.funds };
      });
    },

    batchUpdateFunds: (dataMap) => {
      if (!dataMap || Object.keys(dataMap).length === 0) return;
      set((s) => {
        const nextFunds = s.funds.map((f) =>
          dataMap[f.code] ? { ...f, ...dataMap[f.code] } : f
        );
        saveToStorage({
          funds: nextFunds,
          selectedFundCode: s.selectedFundCode,
          groups: s.groups,
        });
        return { funds: nextFunds };
      });
    },

    selectFund: (code) => {
      set((s) => {
        const newState = { ...s, selectedFundCode: code };
        saveToStorage(newState);
        return { selectedFundCode: code };
      });
    },

    getSelectedFund: () => {
      const state = get();
      return state.funds.find((f) => f.code === state.selectedFundCode) || null;
    },

    // ===== 分组管理 =====

    addGroup: (name) => {
      const clean = String(name || '').trim().slice(0, 12);
      if (!clean || clean === '全部') return false;
      if (get().groups.includes(clean)) return false;

      set((s) => {
        const nextGroups = [...s.groups, clean];
        saveToStorage({
          funds: s.funds,
          selectedFundCode: s.selectedFundCode,
          groups: nextGroups,
        });
        return { groups: nextGroups };
      });
      return true;
    },

    removeGroup: (name) => {
      const state = get();
      if (state.groups.length <= 1) return false;
      const nextGroups = state.groups.filter((g) => g !== name);
      const fallback = nextGroups[0] || DEFAULT_GROUPS[0];
      const nextFunds = state.funds.map((f) =>
        f.group === name ? { ...f, group: fallback } : f
      );
      saveToStorage({
        funds: nextFunds,
        selectedFundCode: state.selectedFundCode,
        groups: nextGroups,
      });
      set({ groups: nextGroups, funds: nextFunds });
      return true;
    },

    setFundGroup: (code, group) => {
      set((s) => {
        const nextFunds = s.funds.map((f) =>
          f.code === code ? { ...f, group } : f
        );
        saveToStorage({
          funds: nextFunds,
          selectedFundCode: s.selectedFundCode,
          groups: s.groups,
        });
        return { funds: nextFunds };
      });
    },

    // ===== 盘中估值缓存 =====

    setEstimation: (code, estimation) => {
      if (!code || !estimation) return;
      set((s) => ({
        estimations: {
          ...s.estimations,
          [code]: estimation,
        },
      }));
    },

    batchSetEstimations: (map) => {
      if (!map) return;
      set((s) => ({
        estimations: {
          ...s.estimations,
          ...map,
        },
      }));
    },

    replaceAll: ({ funds = [], selectedFundCode = null, groups } = {}) => {
      const safeFunds = Array.isArray(funds) ? funds : [];
      const safeGroups =
        Array.isArray(groups) && groups.length > 0 ? groups : get().groups;
      const hasSelected = safeFunds.some((f) => f.code === selectedFundCode);
      const nextSelected = hasSelected
        ? selectedFundCode
        : safeFunds.length > 0
          ? safeFunds[0].code
          : null;
      const newState = {
        funds: safeFunds,
        selectedFundCode: nextSelected,
        groups: safeGroups,
      };
      saveToStorage(newState);
      set(newState);
    },
  };
});

export default useFundStore;
