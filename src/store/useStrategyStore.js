/**
 * useStrategyStore — 声明式基金策略包（Strategy Skill）状态管理
 * 持久化内置策略启用态与用户导入的自定义 SKILL.md / JSON 策略包
 */

import { create } from 'zustand';
import { BUILTIN_STRATEGIES, parseStrategySkillText } from '../data/builtinStrategies.js';

import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
const STORAGE_KEY = 'yangji-strategy-skills-v1';

function loadState() {
  try {
    const parsed = loadWithMigration(STORAGE_KEY);
    if (!parsed) {
      return {
        enabledMap: Object.fromEntries(
          BUILTIN_STRATEGIES.map((s) => [s.id, Boolean(s.defaultEnabled)])
        ),
        customStrategies: [],
      };
    }
    const enabledMap = {
      ...Object.fromEntries(BUILTIN_STRATEGIES.map((s) => [s.id, Boolean(s.defaultEnabled)])),
      ...(parsed.enabledMap && typeof parsed.enabledMap === 'object' ? parsed.enabledMap : {}),
    };
    const customStrategies = Array.isArray(parsed.customStrategies)
      ? parsed.customStrategies.filter((s) => s && s.id && s.name)
      : [];
    return { enabledMap, customStrategies };
  } catch {
    return {
      enabledMap: Object.fromEntries(
        BUILTIN_STRATEGIES.map((s) => [s.id, Boolean(s.defaultEnabled)])
      ),
      customStrategies: [],
    };
  }
}

function persistState(enabledMap, customStrategies) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(withSchemaVersion({ enabledMap, customStrategies }))
    );
  } catch (err) {
    console.warn('[useStrategyStore] 保存策略失败:', err);
  }
}

const useStrategyStore = create((set, get) => {
  const initial = loadState();

  return {
    enabledMap: initial.enabledMap,
    customStrategies: initial.customStrategies,

    getAllStrategies: () => {
      const { enabledMap, customStrategies } = get();
      const builtins = BUILTIN_STRATEGIES.map((s) => ({
        ...s,
        enabled: enabledMap[s.id] ?? Boolean(s.defaultEnabled),
      }));
      const customs = customStrategies.map((s) => ({
        ...s,
        enabled: enabledMap[s.id] ?? (s.enabled !== false),
      }));
      return [...customs, ...builtins];
    },

    getActiveStrategies: () => get().getAllStrategies().filter((s) => s.enabled),

    getActiveQuantStrategies: () =>
      get()
        .getActiveStrategies()
        .filter((s) => s.quantDsl && typeof s.quantDsl === 'object'),

    /**
     * 将 AI 量化工作台回测通过的策略反哺保存到本地策略库（保留完整 DSL + 回测快照，并自动启用）
     */
    saveQuantStrategy: (dsl, backtestResult = null) => {
      if (!dsl || !dsl.name) return null;
      const id = `quant-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const b = dsl.buyRules || {};
      const s = dsl.sellRules || {};
      const rules = [];
      if (b.maBelowPct < 0) rules.push(`价格低于 MA${b.maPeriod} 达到 ${b.maBelowPct}% 时触发低吸信号`);
      if (b.dailyDropTriggerPct < 0) rules.push(`单日跌幅达到 ${b.dailyDropTriggerPct}% 时触发加仓信号`);
      if (b.drawdownFromPeakPct < 0) rules.push(`自阶段高点回撤 ${b.drawdownFromPeakPct}% 时分批建仓`);
      rules.push(`每次触发加仓 ¥${b.buyAmount}，冷却期 ${b.cooldownDays} 个交易日`);
      if (s.takeProfitPct > 0) rules.push(`持有收益达 +${s.takeProfitPct}% 止盈兑现 ${s.sellSharePct}% 份额`);
      if (s.stopLossPct < 0) rules.push(`持有收益跌破 ${s.stopLossPct}% 触发风控减仓`);
      rules.push(s.respectSevenDayRule ? '严格遵守满 7 自然日免 1.5% 惩罚性赎回费红线' : '允许 7 天内卖出（按 1.5% 惩罚费计）');

      const m = backtestResult?.metrics;
      const summary = m
        ? `${dsl.description || 'AI 量化策略'}（回测 ${backtestResult.dateRange?.tradingDays || 0} 日收益 ${m.totalReturnPct >= 0 ? '+' : ''}${m.totalReturnPct}% / 回撤 ${m.maxDrawdownPct}% / 夏普 ${m.sharpeRatio}）`
        : dsl.description || '用户自建 AI 量化基金策略';

      const strategy = {
        id,
        name: dsl.name,
        category: 'AI 量化',
        summary,
        tags: ['量化回测', dsl.fundName || dsl.fundCode || '通用基金', 'T+1风控'].filter(Boolean),
        source: 'quant',
        defaultEnabled: true,
        rules,
        quantDsl: dsl,
        backtestSummary: m
          ? {
              dateRange: backtestResult.dateRange,
              totalReturnPct: m.totalReturnPct,
              annualizedReturnPct: m.annualizedReturnPct,
              maxDrawdownPct: m.maxDrawdownPct,
              sharpeRatio: m.sharpeRatio,
              excessVsBuyHoldPct: m.excessVsBuyHoldPct,
              excessVsDcaPct: m.excessVsDcaPct,
              savedAt: new Date().toISOString(),
            }
          : null,
        promptInstruction: `按量化策略「${dsl.name}」纪律执行：${rules.join('；')}。`,
      };

      set((state) => {
        const nextCustom = [strategy, ...state.customStrategies].slice(0, 40);
        const nextMap = { ...state.enabledMap, [id]: true };
        persistState(nextMap, nextCustom);
        return { customStrategies: nextCustom, enabledMap: nextMap };
      });

      return strategy;
    },

    toggleStrategy: (id, forceVal) => {
      set((state) => {
        const current = state.enabledMap[id] ?? true;
        const nextVal = typeof forceVal === 'boolean' ? forceVal : !current;
        const nextMap = { ...state.enabledMap, [id]: nextVal };
        persistState(nextMap, state.customStrategies);
        return { enabledMap: nextMap };
      });
    },

    importFromText: (rawText, fileName = '') => {
      const parsed = parseStrategySkillText(rawText, fileName);
      if (!parsed.ok) return parsed;
      set((state) => {
        const nextCustom = [...parsed.strategies, ...state.customStrategies].slice(0, 40);
        const nextMap = { ...state.enabledMap };
        for (const s of parsed.strategies) {
          nextMap[s.id] = true;
        }
        persistState(nextMap, nextCustom);
        return { customStrategies: nextCustom, enabledMap: nextMap };
      });
      return parsed;
    },

    removeCustomStrategy: (id) => {
      set((state) => {
        const nextCustom = state.customStrategies.filter((s) => s.id !== id);
        const nextMap = { ...state.enabledMap };
        delete nextMap[id];
        persistState(nextMap, nextCustom);
        return { customStrategies: nextCustom, enabledMap: nextMap };
      });
    },

    replaceState: ({ enabledMap, customStrategies } = {}) => {
      const nextMap = enabledMap && typeof enabledMap === 'object' ? { ...enabledMap } : get().enabledMap;
      const nextCustom = Array.isArray(customStrategies) ? customStrategies.map((s) => ({ ...s })) : get().customStrategies;
      persistState(nextMap, nextCustom);
      set({ enabledMap: nextMap, customStrategies: nextCustom });
    },

    buildPromptBlock: () => {
      const active = get().getActiveStrategies();
      if (active.length === 0) return '（当前未启用额外策略包，按中国公募基金常规专业纪律分析）';
      return active
        .map(
          (s, idx) =>
            `${idx + 1}. 【${s.name}】（${s.category}）：${s.promptInstruction || s.summary}`
        )
        .join('\n');
    },
  };
});

export default useStrategyStore;
