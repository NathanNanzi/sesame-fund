/**
 * useSesameStore — 「芝麻」私人记忆库、自定义快捷指令与 3 态动画状态派生
 * - memories: 长期投资偏好、风险承受度、实盘/模拟习惯等持久记忆（自动注入芝麻系统提示词 + 支持对话直控写入与 1 键撤销）
 * - shortcuts: 聊天输入框右上角轻浮窗的快捷指令开关与自定义指令（支持增删改开关，保持界面清爽不臃肿）
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const MEMORY_CATEGORIES = [
  { id: 'preference', label: '投资偏好' },
  { id: 'risk', label: '风控底线' },
  { id: 'account', label: '账户分工' },
  { id: 'habit', label: '沟通习惯' },
];

export const DEFAULT_SESAME_SHORTCUTS = [
  {
    id: 'quant',
    label: 'AI 量化回测',
    desc: '自然语言造策略 · 真实复权回测',
    iconKey: 'activity',
    kind: 'prompt',
    sceneId: 'quant',
    enabled: true,
    builtIn: true,
    prompt:
      '请基于我持仓占比最高的基金（若空仓则用 014854 嘉实半导体），设计一套「低于20日均线2%或单日跌超1.5%分批加仓5000，盈利达12%且满7天止盈35%」的公募量化策略，调用 run_quant_backtest 在近 1 年真实复权净值上跑回测，对比买入持有与周定投并给出调参建议。',
  },
  {
    id: 'xray',
    label: '分析持仓',
    desc: '组合结构与集中度体检',
    iconKey: 'pie',
    kind: 'prompt',
    sceneId: 'xray',
    enabled: true,
    builtIn: true,
    prompt:
      '请先调用工具查询我的完整持仓组合，从总资产结构、股债/风格配置、单一基金集中度、今日表现和当前启用的策略纪律出发，给我一份专业的组合体检报告与具体调仓建议。',
  },
  {
    id: 'overlap',
    label: '重仓排雷',
    desc: '识别跨基金重复重仓股',
    iconKey: 'layers',
    kind: 'prompt',
    sceneId: 'overlap',
    enabled: true,
    builtIn: true,
    prompt:
      '请穿透分析我所有持仓基金的前十大重仓股，揪出跨基金重复持仓的股票和隐含的行业过度集中风险，并给出精简或分散替代思路。',
  },
  {
    id: 'intel',
    label: '巡检情报',
    desc: '直连 5 路一手公告与电报',
    iconKey: 'radio',
    kind: 'intel',
    sceneId: null,
    enabled: true,
    builtIn: true,
    prompt: '',
  },
  {
    id: 'review',
    label: '费率复盘',
    desc: '7天赎回费与加减仓纪律',
    iconKey: 'shield',
    kind: 'prompt',
    sceneId: 'review',
    enabled: false,
    builtIn: true,
    prompt:
      '请检索我最近的交易流水，帮我排查是否存在持有不满 7 天将触发 1.5% 惩罚性赎回费的份额，同时复盘我的平均持有天数、买卖节奏和手续费损耗。',
  },
  {
    id: 'strategies',
    label: '策略合集',
    desc: '内置纪律 · 量化反哺 · SKILL',
    iconKey: 'book',
    kind: 'strategies',
    sceneId: 'strategies',
    enabled: false,
    builtIn: true,
    prompt: '',
  },
];

export const ACTING_TOOL_NAMES = new Set([
  'manage_watchlist',
  'execute_trade_action',
  'manage_scheduled_plan',
  'manage_accounts',
  'manage_historical_pnl',
  'manage_strategies',
  'update_app_settings',
  'control_app_ui',
  'run_quant_backtest',
  'manage_memories',
]);

const TOOL_STATUS_COPY = {
  query_portfolio_summary: '查阅持仓中',
  query_transactions: '核对流水中',
  query_holdings_xray: '穿透重仓股',
  search_funds: '全网搜基金',
  query_fund_detail: '查单基详情',
  query_market_context: '拉取行情中',
  manage_watchlist: '操作自选中',
  execute_trade_action: '同步账本中',
  manage_scheduled_plan: '配置定时单',
  manage_accounts: '管理账户中',
  manage_historical_pnl: '补录收益中',
  manage_strategies: '调整策略库',
  update_app_settings: '更新设置中',
  control_app_ui: '切换页面中',
  run_quant_backtest: '量化回测中',
  manage_memories: '记入备忘中',
};

/**
 * 派生芝麻 3 态视频头像状态（idle / working / acting）与紧凑单行胶囊文案
 */
export function deriveSesameAvatarState({
  streaming = false,
  scanningIntel = false,
  activeToolName = '',
  reasoningChars = 0,
  actingUntilTs = 0,
  nowTs = Date.now(),
  hasApiKey = true,
  isQuietHours = false,
  isTradingSession = null,
  isWeekday = null,
} = {}) {
  const tool = String(activeToolName || '').trim();

  if (tool && ACTING_TOOL_NAMES.has(tool)) {
    return {
      state: 'acting',
      tone: 'acting',
      statusText: TOOL_STATUS_COPY[tool] || '执行操作中',
    };
  }

  if (actingUntilTs > nowTs && !tool) {
    return {
      state: 'acting',
      tone: 'acting',
      statusText: streaming ? '执行完成 · 整理中' : '已帮你办妥',
    };
  }

  if (scanningIntel) {
    return {
      state: 'working',
      tone: 'working',
      statusText: '巡检一手情报',
    };
  }

  if (streaming) {
    if (tool) {
      return {
        state: 'working',
        tone: 'working',
        statusText: TOOL_STATUS_COPY[tool] || '检索数据中',
      };
    }
    if (reasoningChars > 0) {
      return {
        state: 'working',
        tone: 'working',
        statusText: '深度推演中',
      };
    }
    return {
      state: 'working',
      tone: 'working',
      statusText: '思考回复中',
    };
  }

  if (!hasApiKey) {
    return {
      state: 'idle',
      tone: 'standby',
      statusText: '待机 · 本机引擎',
    };
  }

  if (isQuietHours) {
    return {
      state: 'idle',
      tone: 'standby',
      statusText: '在线 · 夜间免打扰',
    };
  }

  if (isWeekday === false) {
    return {
      state: 'idle',
      tone: 'online',
      statusText: '在线 · 周末复盘',
    };
  }

  if (isTradingSession === false) {
    return {
      state: 'idle',
      tone: 'online',
      statusText: '在线 · 休市待命',
    };
  }

  return {
    state: 'idle',
    tone: 'online',
    statusText: '在线 · 盯盘中',
  };
}

function mergeShortcutsWithDefaults(saved) {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_SESAME_SHORTCUTS.map((s) => ({ ...s }));
  }
  const byId = new Map(saved.map((s) => [s.id, s]));
  const merged = DEFAULT_SESAME_SHORTCUTS.map((def) => {
    const prev = byId.get(def.id);
    return prev ? { ...def, enabled: Boolean(prev.enabled) } : { ...def };
  });
  for (const item of saved) {
    if (!item?.builtIn && !DEFAULT_SESAME_SHORTCUTS.some((d) => d.id === item?.id) && item?.label) {
      merged.push({
        id: item.id,
        label: String(item.label).trim(),
        desc: String(item.desc || '自定义快捷指令').trim(),
        iconKey: 'sparkles',
        kind: 'prompt',
        sceneId: null,
        enabled: item.enabled !== false,
        builtIn: false,
        prompt: String(item.prompt || item.label).trim(),
      });
    }
  }
  return merged;
}

const useSesameStore = create(
  persist(
    (set) => ({
      memories: [],
      shortcuts: DEFAULT_SESAME_SHORTCUTS.map((s) => ({ ...s })),
      /** 运行态：芝麻正在思考/流式回复/巡检情报（不持久化，重启自动归零） */
      isThinking: false,

      setThinking: (thinking) =>
        set((state) => {
          const next = Boolean(thinking);
          return state.isThinking === next ? state : { isThinking: next };
        }),

      addMemory: ({ content, category = 'preference', source = 'user' }) => {
        const clean = String(content || '').trim();
        if (!clean) return null;
        const validCat = MEMORY_CATEGORIES.some((c) => c.id === category) ? category : 'preference';
        let created = null;
        set((state) => {
          const existing = (state.memories || []).find(
            (m) => m.content.trim().toLowerCase() === clean.toLowerCase()
          );
          if (existing) {
            created = existing;
            return state;
          }
          created = {
            id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: clean.slice(0, 2000),
            category: validCat,
            source: source === 'agent' || source === 'skill' ? source : 'user',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          return {
            memories: [created, ...(state.memories || [])].slice(0, 120),
          };
        });
        return created;
      },

      updateMemory: (id, { content, category } = {}) => {
        if (!id) return false;
        let updated = false;
        set((state) => {
          const next = (state.memories || []).map((m) => {
            if (m.id !== id) return m;
            const nextContent =
              content !== undefined ? String(content).trim().slice(0, 2000) : m.content;
            if (!nextContent) return m;
            const nextCat =
              category && MEMORY_CATEGORIES.some((c) => c.id === category)
                ? category
                : m.category;
            updated = true;
            return {
              ...m,
              content: nextContent,
              category: nextCat,
              updatedAt: Date.now(),
            };
          });
          return updated ? { memories: next } : state;
        });
        return updated;
      },

      removeMemory: (id) =>
        set((state) => ({
          memories: (state.memories || []).filter((m) => m.id !== id),
        })),

      clearMemories: () => set({ memories: [] }),

      toggleShortcut: (id) =>
        set((state) => ({
          shortcuts: mergeShortcutsWithDefaults(state.shortcuts).map((item) =>
            item.id === id ? { ...item, enabled: !item.enabled } : item
          ),
        })),

      addCustomShortcut: ({ label, prompt, desc = '' }) => {
        const cleanLabel = String(label || '').trim().slice(0, 16);
        const cleanPrompt = String(prompt || '').trim();
        if (!cleanLabel || !cleanPrompt) return null;
        const item = {
          id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: cleanLabel,
          desc: String(desc || cleanPrompt.slice(0, 26)).trim(),
          iconKey: 'sparkles',
          kind: 'prompt',
          sceneId: null,
          enabled: true,
          builtIn: false,
          prompt: cleanPrompt,
        };
        set((state) => ({
          shortcuts: [...mergeShortcutsWithDefaults(state.shortcuts), item],
        }));
        return item;
      },

      removeShortcut: (id) =>
        set((state) => ({
          shortcuts: mergeShortcutsWithDefaults(state.shortcuts).filter(
            (item) => item.builtIn || item.id !== id
          ),
        })),

      resetShortcuts: () =>
        set({ shortcuts: DEFAULT_SESAME_SHORTCUTS.map((s) => ({ ...s })) }),

      resetDefaultShortcuts: () =>
        set({ shortcuts: DEFAULT_SESAME_SHORTCUTS.map((s) => ({ ...s })) }),

      replaceState: (snapshot = {}) =>
        set((state) => ({
          memories: Array.isArray(snapshot.memories) ? snapshot.memories : state.memories,
          shortcuts: Array.isArray(snapshot.shortcuts)
            ? mergeShortcutsWithDefaults(snapshot.shortcuts)
            : state.shortcuts,
        })),
    }),
    {
      name: 'yangji-sesame-v1',
      version: 1,
      partialize: (state) => ({
        memories: state.memories,
        shortcuts: state.shortcuts,
      }),
      merge: (persisted, current) => {
        const p = persisted && typeof persisted === 'object' ? persisted : {};
        return {
          ...current,
          memories: Array.isArray(p.memories) ? p.memories : [],
          shortcuts: mergeShortcutsWithDefaults(p.shortcuts),
          isThinking: false,
        };
      },
    }
  )
);

export default useSesameStore;
