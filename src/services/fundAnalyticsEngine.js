/**
 * fundAnalyticsEngine — 「智囊」全应用直控工具注册表与组合分析引擎（v4.1）
 *
 * 14 个完整工具覆盖应用全部读/写/操控能力：
 * - 查账与行情：query_portfolio_summary / query_transactions / query_holdings_xray /
 *               query_fund_detail / search_funds / query_market_and_strategies
 * - 全应用直控：manage_watchlist / execute_trade_action / manage_scheduled_plan /
 *               manage_accounts / manage_strategies / update_app_settings / control_app_ui
 * - 量化回测：  run_quant_backtest（真实复权净值 T+1 零前视偏差回测 + 可选一键反哺策略库）
 */

import { getSellFeeRate } from '../utils/tradeEngine';
import {
  computePortfolioSummaryData,
  queryTransactionsData,
  resolveAccountIdOrAll,
} from '../utils/fundAnalyticsCore';
import { fetchFundHoldings } from './fundProfileService';
import { fetchMarketOverview } from './aiService';
import { fetchSectorRankList } from './marketDataService';
import { searchFund, fetchFundInfo } from './fundService';
import { fetchQuantAdjustedHistory } from './quantHistoryService';
import { runQuantBacktest, diffBacktestResults } from '../utils/quantBacktestEngine';
import {
  executeWatchlistAction,
  executeDirectTradeAction,
  executeDirectScheduledPlanAction,
  executeAccountAction,
  executeStrategyAction,
  executeSettingsAction,
  executeHistoricalPnlAction,
  executeMemoryAction,
  resolveAccountTarget,
  resolveOrFetchFund,
} from './agentActionEngine';

export { computePortfolioSummaryData, queryTransactionsData };

/** OpenAI-compatible 全量 Function Calling 工具声明（14 个） */
export const AGENT_TOOL_DEFINITIONS = [
  // ===== 一、查账、全网搜基与实时行情 =====
  {
    type: 'function',
    function: {
      name: 'query_portfolio_summary',
      description:
        '查询持仓组合汇总（总资产、成本、持有收益、今日估值盈亏、各基金仓位占比、集中度、股债大类结构与定投计划）；当前账户空仓时自动返回有持仓的全账户摘要。',
      parameters: {
        type: 'object',
        properties: {
          accountId: { type: 'string', description: '账户ID，默认 all 表示全部账户，也可传具体账户 ID 如 alipay' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_transactions',
      description:
        '检索本地交易流水并自动排查持有不满 7 天将触发 1.5% 惩罚性赎回费的份额。',
      parameters: {
        type: 'object',
        properties: {
          fundCode: { type: 'string', description: '可选，6位基金代码' },
          type: { type: 'string', enum: ['all', 'buy', 'sell'], description: '方向，默认 all' },
          dateFrom: { type: 'string', description: '可选 YYYY-MM-DD' },
          dateTo: { type: 'string', description: '可选 YYYY-MM-DD' },
          minAmount: { type: 'number', description: '可选最小金额' },
          limit: { type: 'number', description: '返回条数，默认 15，最大 30' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_holdings_xray',
      description: '跨基金穿透前十大重仓股，合并计算单只股票隐含总仓位占比，揪出重复重仓风险。',
      parameters: {
        type: 'object',
        properties: {
          accountId: { type: 'string', description: '账户ID，默认 all' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_fund_detail',
      description: '查询任意基金详情（支持本地池或全网实时检索），返回最新净值、涨跌、估值、持仓成本、持有天数与 7 天费率状态。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '6位基金代码或基金名称关键词' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_funds',
      description:
        '实时在东方财富全网搜索公募基金（按行业主题如“电网/电力/红利/黄金/半导体/AI算力/纳斯达克”或基金代码），返回真实基金代码与名称清单，供后续加自选、买入或回测使用。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索关键词或基金代码，如 电网、电力、黄金、红利低波' },
          limit: { type: 'number', description: '返回条数，默认 8' },
        },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_market_and_strategies',
      description:
        '查询大盘核心指数实时行情、当日热门领涨板块排行、全部账户列表、自选分组、当前待复核定时账单、策略库清单与止盈止损设置。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },

  // ===== 二、全应用直接操控工具（全部直接生效 + 自动生成带一键撤销的回执卡） =====
  {
    type: 'function',
    function: {
      name: 'manage_watchlist',
      description:
        '直接操作用户自选列表与分组：支持按关键词或代码直接搜索并加入真实基金到自选（如“加一只电网基金到自选”可直接传 action=add, query="电网"）、移出自选、移动基金分组、新建或删除自选分组。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['add', 'remove', 'move_group', 'add_group', 'remove_group'],
            description: '操作类型',
          },
          query: { type: 'string', description: '单只基金代码、名称或主题关键词（如 016185、电网、黄金）' },
          queries: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：一次批量加入多只基金的代码或关键词数组',
          },
          group: { type: 'string', description: '可选：自选分组名（若不存在会自动新建）' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_trade_action',
      description:
        '直接执行模拟账本操作：单笔加仓(buy)、减仓(sell)、基金转换(convert)、修改持仓与持有天数(modify)、清空某基流水(clear_fund_history)，或通过 batchItems 一次执行多只基金批量加减仓调仓。自动补全全网基金并带一键撤销。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['buy', 'sell', 'convert', 'modify', 'clear_fund_history'],
            description: '单笔动作类型（批量时可省略直接传 batchItems）',
          },
          fundQuery: { type: 'string', description: '基金代码、简称或主题关键词' },
          amount: { type: 'number', description: '金额（元）' },
          shares: { type: 'number', description: '份额（份，卖出/转换/修改时可选）' },
          sellAll: { type: 'boolean', description: '卖出时设为 true 表示全部清仓' },
          targetFundQuery: { type: 'string', description: '仅 convert 时必填：转入目标基金代码或简称' },
          holdingDays: { type: 'number', description: '仅 modify 时可选：校准持有天数' },
          holdingProfit: { type: 'number', description: '仅 modify 时可选：校准持有收益（元）' },
          accountName: { type: 'string', description: '可选：目标账户名，如 支付宝/天天基金' },
          batchItems: {
            type: 'array',
            description: '可选：一次性多基批量调仓列表',
            items: {
              type: 'object',
              properties: {
                fundQuery: { type: 'string' },
                action: { type: 'string', enum: ['buy', 'sell'] },
                amount: { type: 'number' },
                shares: { type: 'number' },
              },
              required: ['fundQuery', 'action'],
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_scheduled_plan',
      description:
        '直接创建/修改/暂停/恢复/取消「定时加仓（定投）」或「定时减仓（分批定时止盈）」计划，并支持一键确认或跳过今日已生成的待复核定时账单。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['upsert', 'pause', 'resume', 'cancel', 'confirm_pending', 'dismiss_pending', 'confirm_all_pending'],
            description: '操作类型，默认 upsert',
          },
          fundQuery: { type: 'string', description: '基金代码或简称（confirm_all_pending 时可省）' },
          direction: { type: 'string', enum: ['buy', 'sell'], description: 'buy=定时加仓，sell=定时减仓' },
          amount: { type: 'number', description: '每期金额（元）' },
          frequency: { type: 'string', enum: ['daily', 'weekly', 'biweekly', 'monthly'], description: '执行周期' },
          dayOfWeek: { type: 'number', description: '每周执行日 1=周一 .. 5=周五' },
          dayOfMonth: { type: 'number', description: '每月执行日 1..28' },
          execTime: { type: 'string', description: '触发时间 HH:MM，默认 14:30' },
          accountName: { type: 'string', description: '可选：目标账户名' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_accounts',
      description:
        '直接管理多账户体系：切换当前账户视角(switch)、新建账户(add)、重命名账户(rename)、删除账户并同步清空该账户下持仓/流水(remove，默认不并入其他账户；仅在用户明确要求合并至某指定账户时才传 mergeIntoAccountName)、或标注账户是实盘真实资金还是模拟练手账户(set_role)。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['switch', 'add', 'rename', 'remove', 'set_role'] },
          accountName: { type: 'string', description: '目标账户名或 ID（如 全部/支付宝/天天基金/理财通）' },
          name: { type: 'string', description: '新建账户时的名称' },
          newName: { type: 'string', description: '重命名后的新账户名' },
          mergeIntoAccountName: {
            type: 'string',
            description: '仅当用户明确要求删除账户前将其记录合并到另一个指定账户时才填写，否则留空直接清除',
          },
          role: {
            type: 'string',
            enum: ['real', 'sim', 'unset'],
            description: '账户性质：real=实盘真实资金账户，sim=模拟练手账户，unset=未标注',
          },
          color: { type: 'string', description: '可选：账户主题色十六进制' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_historical_pnl',
      description:
        '查询、批量补全或删除导入前的历史日收益/月收益/年收益（同步写入收益日历与盈亏分析）。当用户通过填空回复或发送支付宝/天天基金历史收益截图并确认补全时，调用此工具批量写入。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['query', 'upsert', 'remove'], description: '默认 upsert' },
          accountName: { type: 'string', description: '目标账户名（默认当前账户或支付宝）' },
          records: {
            type: 'array',
            description: 'upsert 时传入的历史收益列表（可一次写入多天/多月/多年）',
            items: {
              type: 'object',
              properties: {
                granularity: { type: 'string', enum: ['day', 'month', 'year'] },
                periodKey: {
                  type: 'string',
                  description: '周期键：日=YYYY-MM-DD（如 2026-11-18），月=YYYY-MM（如 2026-10），年=YYYY（如 2025）',
                },
                amount: { type: 'number', description: '该周期盈亏金额（元，盈利为正、亏损为负）' },
                returnRate: { type: 'number', description: '可选：该周期收益率百分比（如 4.5）' },
                note: { type: 'string', description: '可选备注' },
              },
              required: ['periodKey', 'amount'],
            },
          },
          granularity: { type: 'string', enum: ['day', 'month', 'year'] },
          periodKey: { type: 'string', description: 'remove 时指定要删除的周期键' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_strategies',
      description: '直接管理本地策略库：启用(enable)、关闭(disable)、切换(toggle)、新建自定义策略 Skill(create) 或删除自定义策略(remove)。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['enable', 'disable', 'toggle', 'create', 'remove'] },
          strategyQuery: { type: 'string', description: '策略名称关键词或 ID' },
          name: { type: 'string', description: '新建策略名称' },
          category: { type: 'string', description: '新建策略分类，如 估值定投/风控纪律' },
          description: { type: 'string', description: '新建策略简介' },
          rules: { type: 'array', items: { type: 'string' }, description: '新建策略规则要点列表' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_app_settings',
      description:
        '直接修改应用设置：深色/浅色/跟随系统主题(themeMode)、120Hz/60Hz/无动效(motionFps)、液态玻璃折射开关(glassRefraction)、帧率悬浮监视(showFpsHud)、止盈线(takeProfit)、止损线(stopLoss)、每日尾盘提醒开关与时间(reminderEnabled/reminderTime)。',
      parameters: {
        type: 'object',
        properties: {
          themeMode: { type: 'string', enum: ['light', 'dark', 'system'] },
          motionFps: { type: 'string', enum: ['120', '60', 'off'] },
          glassRefraction: { type: 'boolean' },
          showFpsHud: { type: 'boolean' },
          takeProfit: { type: 'number', description: '正数百分比，如 15 表示 +15%' },
          stopLoss: { type: 'number', description: '负数百分比，如 -8 表示 -8%' },
          reminderEnabled: { type: 'boolean' },
          reminderTime: { type: 'string', description: 'HH:MM，如 14:40' },
          personaId: {
            type: 'string',
            enum: ['researcher', 'buddy', 'risk_guard', 'quant_bot'],
            description: '可选：切换芝麻说话人设（researcher=买方研究员 / buddy=熟人养基搭子 / risk_guard=毒舌风控官 / quant_bot=极简量化机）',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'control_app_ui',
      description:
        '直接操控应用界面与数据刷新：切换底栏页面(switch_tab)、打开任意基金详情页(open_fund)、打开盈亏分析页(open_profit_analysis)、打开录持仓/截图导入(open_import_position)、打开截图加减仓(open_screenshot_sync)、打开设置子页(open_settings)、立即刷新全站最新净值与盘中估值(refresh_all_data)。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [
              'switch_tab',
              'switch_account',
              'open_fund',
              'open_profit_analysis',
              'open_import_position',
              'open_screenshot_sync',
              'open_settings',
              'refresh_all_data',
            ],
          },
          tab: { type: 'string', enum: ['portfolio', 'watchlist', 'advisor', 'market', 'calendar'] },
          accountName: { type: 'string' },
          fundQuery: { type: 'string', description: 'open_fund 时传基金代码或关键词' },
          importTab: { type: 'string', enum: ['manual', 'ocr'] },
          settingsSubPage: { type: 'string', enum: ['root', 'ai', 'strategies', 'display', 'alerts', 'backup'] },
        },
        required: ['target'],
      },
    },
  },

  // ===== 三、AI 基金量化回测 =====
  {
    type: 'function',
    function: {
      name: 'run_quant_backtest',
      description:
        '在东方财富真实历史复权净值（1~3年）上运行确定性公募基金量化回测（T+1 零前视偏差、含申购费与7天1.5%赎回费、70%/30%样本内外盲测、对比买入持有与固定周定投）。可选 autoSaveToLibrary=true 直接将策略保存反哺到本地策略库。',
      parameters: {
        type: 'object',
        properties: {
          fundQuery: { type: 'string', description: '基金代码、简称或主题关键词（未指定时默认选用户第一大持仓基金）' },
          name: { type: 'string', description: '策略中文名称' },
          description: { type: 'string', description: '策略逻辑一句话简介' },
          lookbackDays: { type: 'number', description: '回测自然日跨度：180 / 365 / 730 / 1095，默认 365' },
          initialCash: { type: 'number', description: '初始资金（元），默认 100000' },
          initialPositionPct: { type: 'number', description: '初始底仓比例 0~100，默认 30' },
          maPeriod: { type: 'number', description: '均线周期（5~120），默认 20' },
          maBelowPct: { type: 'number', description: '低于均线触发加仓百分比（负数如 -2；0 关闭）' },
          dailyDropTriggerPct: { type: 'number', description: '单日跌幅触发加仓百分比（负数如 -1.5；0 关闭）' },
          drawdownFromPeakPct: { type: 'number', description: '自高点回撤触发加仓百分比（负数如 -8；0 关闭）' },
          buyMode: { type: 'string', enum: ['any', 'all'], description: 'any=任一满足，all=同时满足' },
          buyAmount: { type: 'number', description: '每次加仓金额（元），默认 5000' },
          cooldownDays: { type: 'number', description: '最小冷却交易日数，默认 3' },
          takeProfitPct: { type: 'number', description: '持有收益率止盈阈值（正数如 12；0 关闭）' },
          trailingDrawdownPct: { type: 'number', description: '收益自高点回撤移动止盈百分比（正数如 5；0 关闭）' },
          stopLossPct: { type: 'number', description: '止损阈值（负数如 -10；0 关闭）' },
          sellSharePct: { type: 'number', description: '每次止盈/减仓卖出持仓份额比例（5~100），默认 35' },
          respectSevenDayRule: { type: 'boolean', description: '是否拦截未满7天份额避开1.5%惩罚费，默认 true' },
          autoSaveToLibrary: { type: 'boolean', description: '回测完成后是否直接保存并启用到本地策略库，默认 false' },
        },
        required: ['name'],
      },
    },
  },
  // ===== 四、芝麻长期记忆库 =====
  {
    type: 'function',
    function: {
      name: 'manage_memories',
      description:
        '读写芝麻的长期个人记忆库（投资偏好、风控底线、账户分工、沟通习惯）。当用户明确说“记住我……”“以后默认按……处理”或要求忘记某条习惯时调用。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['query', 'add', 'remove'], description: '默认 add' },
          content: { type: 'string', description: '要记住的一句话内容，或 remove 时的匹配关键词' },
          category: {
            type: 'string',
            enum: ['preference', 'risk', 'account', 'habit'],
            description: '记忆分类：preference=投资偏好 / risk=风控底线 / account=账户分工 / habit=沟通习惯',
          },
          memoryId: { type: 'string', description: 'remove 时可选传精确记忆 ID' },
        },
        required: ['action'],
      },
    },
  },
];

export const TOOL_DISPLAY_LABELS = {
  query_portfolio_summary: '查询持仓组合汇总',
  query_transactions: '检索交易流水与费率红线',
  query_holdings_xray: '穿透全组合重仓股',
  query_fund_detail: '查询单基详情与净值',
  search_funds: '全网实时搜索公募基金',
  query_market_and_strategies: '拉取行情板块与全局状态',
  manage_watchlist: '操作自选列表与分组',
  execute_trade_action: '执行模拟持仓与加减仓',
  manage_scheduled_plan: '操作定时加减仓与待复核单',
  manage_accounts: '操作多账户与实盘/模拟标识',
  manage_historical_pnl: '读写历史日/月/年收益补录',
  manage_strategies: '操作本地策略库',
  update_app_settings: '更新应用全局设置',
  control_app_ui: '操控界面跳转与刷新',
  run_quant_backtest: '跑真实复权净值量化回测',
  manage_memories: '读写芝麻长期记忆库',
};

/**
 * 跨基金重仓股穿透（Portfolio X-Ray）
 */
export async function computeHoldingsXRayData(summary) {
  const holdings = (summary?.holdings || []).slice(0, 10);
  if (holdings.length === 0) {
    return {
      analyzedFunds: 0,
      coveredFunds: 0,
      overlappingStocks: [],
      topEffectiveStocks: [],
      note: '当前暂无持仓基金',
    };
  }

  const results = await Promise.all(
    holdings.map(async (h) => {
      try {
        const res = await fetchFundHoldings(h.code);
        return { holding: h, reportDate: res?.reportDate || '', items: res?.items || [] };
      } catch {
        return { holding: h, reportDate: '', items: [] };
      }
    })
  );

  const stockAgg = new Map();
  let coveredFunds = 0;

  for (const entry of results) {
    if (!entry.items || entry.items.length === 0) continue;
    coveredFunds++;
    for (const st of entry.items) {
      const key = st.code || st.name;
      if (!key) continue;
      const effectivePct = (entry.holding.weightPct * (Number(st.ratio) || 0)) / 100;
      const prev = stockAgg.get(key) || {
        code: st.code || '',
        name: st.name || key,
        effectivePct: 0,
        heldBy: [],
      };
      prev.effectivePct += effectivePct;
      prev.heldBy.push({
        fundCode: entry.holding.code,
        fundName: entry.holding.name,
        stockRatioPct: Number((Number(st.ratio) || 0).toFixed(2)),
        fundWeightPct: entry.holding.weightPct,
      });
      stockAgg.set(key, prev);
    }
  }

  const allStocks = Array.from(stockAgg.values())
    .map((s) => ({
      ...s,
      effectivePct: Number(s.effectivePct.toFixed(2)),
      fundCount: s.heldBy.length,
    }))
    .sort((a, b) => b.effectivePct - a.effectivePct);

  const overlappingStocks = allStocks.filter((s) => s.fundCount >= 2).slice(0, 10);

  return {
    analyzedFunds: holdings.length,
    coveredFunds,
    overlappingCount: overlappingStocks.length,
    overlappingStocks,
    topEffectiveStocks: allStocks.slice(0, 15),
    top10CombinedExposurePct: Number(
      allStocks.slice(0, 10).reduce((acc, s) => acc + s.effectivePct, 0).toFixed(2)
    ),
    note: '基于最新披露公募季报前十大重仓股穿透测算（债基/货币基金无股票重仓不计入）。',
  };
}

function buildAllAccountsOverview(ctx, includeEmpty = false) {
  const { funds = [], estimations = {}, transactions = [], dcaPlans = [], accounts = [], getPosition } = ctx;
  const rows = [];
  for (const acc of accounts) {
    const s = computePortfolioSummaryData({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      getPosition,
      accountId: acc.id,
    });
    if (includeEmpty || s.holdingCount > 0) {
      rows.push({
        accountId: acc.id,
        accountName: acc.name,
        role: acc.role || 'unset',
        roleLabel: acc.role === 'real' ? '实盘账户' : acc.role === 'sim' ? '模拟账户' : '未标注',
        holdingCount: s.holdingCount,
        totalAsset: s.totalAsset,
        totalCost: s.totalCost,
        totalHoldingProfit: s.totalHoldingProfit,
      });
    }
  }
  return rows;
}

/**
 * 统一执行单个 Agent 工具（读查账 + 全应用直控 + 确定性量化回测）
 * 强制 Read-Your-Writes：若传入 getStores / live Zustand stores，每次工具调用均实时取最新状态，
 * 杜绝同轮多步操控后查到旧闭包快照！
 */
export async function executeFundTool(toolName, rawArgs = {}, ctx = {}) {
  const args =
    typeof rawArgs === 'string'
      ? (() => {
          try {
            return JSON.parse(rawArgs);
          } catch {
            return {};
          }
        })()
      : rawArgs || {};

  const liveStores =
    typeof ctx.getStores === 'function' ? ctx.getStores() || {} : ctx.stores || {};

  const funds = liveStores.fundStore?.funds ?? ctx.funds ?? [];
  const estimations = liveStores.fundStore?.estimations ?? ctx.estimations ?? {};
  const transactions = liveStores.tradeStore?.transactions ?? ctx.transactions ?? [];
  const dcaPlans = liveStores.tradeStore?.dcaPlans ?? ctx.dcaPlans ?? [];
  const accounts = liveStores.accountStore?.accounts ?? ctx.accounts ?? [];
  const selectedAccountId =
    liveStores.accountStore?.selectedAccountId ?? ctx.selectedAccountId ?? 'all';
  const getPosition = liveStores.tradeStore?.getPosition ?? ctx.getPosition;
  const activeStrategies =
    typeof liveStores.strategyStore?.getActiveStrategies === 'function'
      ? liveStores.strategyStore.getActiveStrategies()
      : ctx.activeStrategies ?? [];
  const settings = liveStores.settingsStore ?? ctx.settings ?? {};
  const {
    onActionReceipt,
    onBacktestResult,
    onNavigateAction,
    lastBacktestResult = null,
  } = ctx;

  const liveSnapshotCtx = {
    funds,
    estimations,
    transactions,
    dcaPlans,
    accounts,
    selectedAccountId,
    getPosition,
    activeStrategies,
    settings,
  };

  const execCtx = {
    ...ctx,
    ...liveSnapshotCtx,
    stores: liveStores,
    fundStore: liveStores.fundStore,
    tradeStore: liveStores.tradeStore,
    accountStore: liveStores.accountStore,
    strategyStore: liveStores.strategyStore,
    settingsStore: liveStores.settingsStore,
    proactiveStore: liveStores.proactiveStore,
    sesameStore: liveStores.sesameStore,
    searchFundFn: ctx.searchFundFn || searchFund,
    fetchFundInfoFn: ctx.fetchFundInfoFn || fetchFundInfo,
  };

  const fundMap = new Map(funds.map((f) => [f.code, f]));

  if (toolName === 'query_portfolio_summary') {
    const rawReq = args.accountId || args.accountName || selectedAccountId || 'all';
    const reqAcc = resolveAccountIdOrAll(rawReq, accounts);
    const summary = computePortfolioSummaryData({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      getPosition,
      accountId: reqAcc,
    });
    const allAccountsStatus = buildAllAccountsOverview(liveSnapshotCtx, true);
    const otherAccounts = allAccountsStatus.filter((a) => a.holdingCount > 0);
    if (summary.holdingCount === 0 && otherAccounts.length > 0 && reqAcc !== 'all') {
      const allSummary = computePortfolioSummaryData({
        funds,
        estimations,
        transactions,
        dcaPlans,
        accounts,
        getPosition,
        accountId: 'all',
      });
      return {
        ...allSummary,
        requestedAccountEmpty: true,
        requestedAccountName: summary.accountName,
        accountsBreakdown: allAccountsStatus,
        otherAccountsWithHoldings: otherAccounts,
        note: `当前选中的「${summary.accountName}」暂无持仓，已自动加载全部账户汇总，并在 accountsBreakdown 中列出每个账户的实时资产`,
      };
    }
    return {
      ...summary,
      accountsBreakdown: allAccountsStatus,
      otherAccountsWithHoldings: otherAccounts,
    };
  }

  if (toolName === 'query_transactions') {
    return queryTransactionsData(transactions, fundMap, {
      ...args,
      accounts,
      accountId: resolveAccountIdOrAll(
        args.accountId || args.accountName || selectedAccountId || 'all',
        accounts
      ),
    });
  }

  if (toolName === 'query_holdings_xray') {
    const rawReq = args.accountId || args.accountName || selectedAccountId || 'all';
    const reqAcc = resolveAccountIdOrAll(rawReq, accounts);
    let summary = computePortfolioSummaryData({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      getPosition,
      accountId: reqAcc,
    });
    let autoSwitchedFrom = '';
    if (summary.holdingCount === 0 && reqAcc !== 'all') {
      const allSummary = computePortfolioSummaryData({
        funds,
        estimations,
        transactions,
        dcaPlans,
        accounts,
        getPosition,
        accountId: 'all',
      });
      if (allSummary.holdingCount > 0) {
        autoSwitchedFrom = summary.accountName;
        summary = allSummary;
      }
    }
    const xray = await computeHoldingsXRayData(summary);
    return autoSwitchedFrom
      ? { ...xray, note: `当前「${autoSwitchedFrom}」无持仓，已自动穿透全部账户持仓` }
      : xray;
  }

  if (toolName === 'search_funds') {
    const kw = String(args.keyword || '').trim();
    if (!kw) return { ok: false, items: [], message: '请提供搜索关键词' };
    const hits = await execCtx.searchFundFn(kw).catch(() => []);
    const limit = Math.min(12, Math.max(1, Number(args.limit) || 8));
    const list = (Array.isArray(hits) ? hits : []).slice(0, limit).map((h) => ({
      code: h.code,
      name: h.name,
      type: h.type || '',
    }));
    return {
      ok: list.length > 0,
      keyword: kw,
      count: list.length,
      items: list,
      note: list.length > 0 ? '以上为东方财富实时检索到的真实基金，可直接传入 manage_watchlist / execute_trade_action / run_quant_backtest 使用。' : `未检索到与「${kw}」相关的基金`,
    };
  }

  if (toolName === 'query_fund_detail') {
    const match = await resolveOrFetchFund(args.query, execCtx);
    if (!match) {
      return { found: false, message: `未找到与「${args.query}」匹配的基金` };
    }
    const yesterdayNav =
      match.nav && typeof match.dailyChange === 'number'
        ? match.nav / (1 + match.dailyChange / 100)
        : match.nav || 1;
    const pos = getPosition
      ? getPosition(match.code, match.nav || 1, yesterdayNav, null, selectedAccountId || 'all')
      : null;
    const txInfo = queryTransactionsData(transactions, fundMap, {
      fundCode: match.code,
      accounts,
      accountId: selectedAccountId || 'all',
      limit: 6,
    });
    const dca = dcaPlans.find((p) => p.fundCode === match.code);
    const est = estimations[match.code];
    const sellFeePct = Number((getSellFeeRate(txInfo.summary.avgHoldingDays) * 100).toFixed(2));
    return {
      found: true,
      code: match.code,
      name: match.name,
      type: match.type || '',
      inWatchlist: funds.some((f) => f.code === match.code),
      nav: match.nav,
      navDate: match.navDate,
      dailyChangePct: match.dailyChange,
      estimationChangePct: est?.estChangePercent ?? est?.estimatedChange ?? null,
      position: pos
        ? {
            totalShares: Number((pos.totalShares || 0).toFixed(2)),
            costPrice: Number((pos.costPrice || 0).toFixed(4)),
            currentValue: Number((pos.currentValue || 0).toFixed(2)),
            holdingProfit: Number((pos.holdingProfit || 0).toFixed(2)),
            holdingProfitRate: Number((pos.holdingProfitRate || 0).toFixed(2)),
          }
        : null,
      avgHoldingDays: txInfo.summary.avgHoldingDays,
      estimatedSellFeePct: sellFeePct,
      sevenDayWarnings: txInfo.sevenDayWarnings,
      recentTransactions: txInfo.records,
      dcaPlan: dca || null,
    };
  }

  if (toolName === 'query_market_and_strategies') {
    const [indices, hotSectors] = await Promise.all([
      fetchMarketOverview().catch(() => []),
      fetchSectorRankList('hy2', 'down', 10).catch(() => []),
    ]);
    const pendingOrders = liveStores.tradeStore?.getActivePendingOrders
      ? liveStores.tradeStore.getActivePendingOrders('all')
      : [];
    const allStrategies = liveStores.strategyStore?.getAllStrategies
      ? liveStores.strategyStore.getAllStrategies()
      : activeStrategies;
    const allAccountsOverview = buildAllAccountsOverview(liveSnapshotCtx, true);
    return {
      marketIndices: indices,
      hotSectors: (hotSectors || []).slice(0, 8).map((s) => ({
        name: s.name,
        changePercent: s.changePercent,
        leadStock: s.leadStock || '',
      })),
      accounts: allAccountsOverview.map((a) => ({
        id: a.accountId,
        name: a.accountName,
        role: a.role,
        roleLabel: a.roleLabel,
        holdingCount: a.holdingCount,
        totalAsset: a.totalAsset,
      })),
      selectedAccountId,
      historicalPnlCount: (liveStores.tradeStore?.historicalPnl || []).length,
      watchlistGroups: liveStores.fundStore?.groups || [],
      watchlistCount: funds.length,
      pendingScheduledOrders: pendingOrders.map((o) => ({
        fundCode: o.fundCode,
        fundName: o.fundName,
        direction: o.direction,
        amount: o.amount,
        scheduledDate: o.scheduledDate,
      })),
      settings: {
        themeMode: settings.themeMode,
        motionFps: settings.motionFps,
        takeProfitPct: settings.takeProfit ?? 10,
        stopLossPct: settings.stopLoss ?? -5,
        reminderEnabled: Boolean(settings.reminderEnabled),
        reminderTime: settings.reminderTime || '14:40',
      },
      strategies: allStrategies.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        enabled: s.enabled !== false,
        source: s.source,
      })),
    };
  }

  // ===== 全应用直控执行分支 =====
  if (toolName === 'manage_watchlist') {
    const res = await executeWatchlistAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary, addedFunds: res.addedFunds };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'execute_trade_action') {
    const res = await executeDirectTradeAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return {
        ok: true,
        executed: true,
        title: res.receipt.title,
        summary: res.receipt.summary,
        warnings: res.receipt.warnings,
      };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'manage_scheduled_plan') {
    const res = await executeDirectScheduledPlanAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'manage_accounts') {
    const res = executeAccountAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'manage_historical_pnl') {
    const res = executeHistoricalPnlAction(args, execCtx);
    if (res.ok && res.queryResult) {
      return { ok: true, ...res.queryResult };
    }
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return {
        ok: true,
        executed: true,
        savedCount: res.savedCount,
        title: res.receipt.title,
        summary: res.receipt.summary,
      };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'manage_strategies') {
    const res = executeStrategyAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'update_app_settings') {
    const res = await executeSettingsAction(args, execCtx);
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'manage_memories') {
    const res = executeMemoryAction(args, execCtx);
    if (res.ok && res.queryResult) {
      return { ok: true, ...res.queryResult };
    }
    if (res.ok && res.receipt) {
      onActionReceipt?.(res.receipt);
      return { ok: true, executed: true, title: res.receipt.title, summary: res.receipt.summary };
    }
    return { ok: false, message: res.message };
  }

  if (toolName === 'control_app_ui') {
    const target = args.target;
    if (target === 'switch_account') {
      const acc = resolveAccountTarget(args.accountName, accounts, 'all');
      onNavigateAction?.({ target: 'switch_account', accountId: acc.id, accountName: acc.name });
      return { ok: true, executed: true, message: `已切换账户视角至「${acc.name}」` };
    }
    if (target === 'switch_tab') {
      onNavigateAction?.({ target: 'switch_tab', tab: args.tab || 'portfolio' });
      return { ok: true, executed: true, message: `已切换底栏页签至 ${args.tab}` };
    }
    if (target === 'open_profit_analysis') {
      onNavigateAction?.({ target: 'open_profit_analysis' });
      return { ok: true, executed: true, message: '已打开「盈亏分析」全景页' };
    }
    if (target === 'open_import_position') {
      onNavigateAction?.({ target: 'open_import_position', importTab: args.importTab || 'manual' });
      return { ok: true, executed: true, message: '已打开快捷录持仓/截图导入抽屉' };
    }
    if (target === 'open_screenshot_sync') {
      onNavigateAction?.({ target: 'open_screenshot_sync' });
      return { ok: true, executed: true, message: '已打开「截图加减仓」抽屉' };
    }
    if (target === 'open_settings') {
      onNavigateAction?.({ target: 'open_settings', settingsSubPage: args.settingsSubPage || 'root' });
      return { ok: true, executed: true, message: `已打开设置页（${args.settingsSubPage || 'root'}）` };
    }
    if (target === 'refresh_all_data') {
      onNavigateAction?.({ target: 'refresh_all_data' });
      return { ok: true, executed: true, message: '已触发全站最新净值与盘中估值刷新' };
    }
    if (target === 'open_fund') {
      const f = await resolveOrFetchFund(args.fundQuery, execCtx);
      if (!f) return { ok: false, message: `未找到与「${args.fundQuery}」匹配的基金` };
      onNavigateAction?.({ target: 'open_fund', fund: f });
      return { ok: true, executed: true, message: `已打开「${f.name}（${f.code}）」详情页` };
    }
    return { ok: false, message: '不支持的界面操控目标' };
  }

  if (toolName === 'run_quant_backtest') {
    let targetFund = args.fundQuery ? await resolveOrFetchFund(args.fundQuery, execCtx) : null;
    if (!targetFund) {
      const allSummary = computePortfolioSummaryData({
        funds,
        estimations,
        transactions,
        dcaPlans,
        accounts,
        getPosition,
        accountId: 'all',
      });
      if (allSummary.holdings[0]) {
        targetFund = { code: allSummary.holdings[0].code, name: allSummary.holdings[0].name };
      } else if (funds[0]) {
        targetFund = { code: funds[0].code, name: funds[0].name };
      }
    }
    if (!targetFund?.code) {
      return { ok: false, message: '请指定要回测的基金代码或主题关键词（如 014854 或 半导体）。' };
    }

    const hist = await fetchQuantAdjustedHistory(targetFund.code);
    if (!hist.ok) {
      return { ok: false, message: hist.error || `未能获取 ${targetFund.code} 历史净值` };
    }

    const dslInput = {
      name: args.name || `${hist.fundName || targetFund.name}量化策略`,
      description: args.description || '基于真实历史复权净值与 T+1 公募风控的量化策略',
      fundCode: targetFund.code,
      fundName: hist.fundName || targetFund.name || targetFund.code,
      lookbackDays: args.lookbackDays ?? 365,
      initialCash: args.initialCash ?? 100000,
      initialPositionPct: args.initialPositionPct ?? 30,
      buyRules: {
        maPeriod: args.maPeriod ?? 20,
        maBelowPct: args.maBelowPct ?? -2,
        dailyDropTriggerPct: args.dailyDropTriggerPct ?? -1.5,
        drawdownFromPeakPct: args.drawdownFromPeakPct ?? 0,
        buyAmount: args.buyAmount ?? 5000,
        cooldownDays: args.cooldownDays ?? 3,
        mode: args.buyMode === 'all' ? 'all' : 'any',
      },
      sellRules: {
        takeProfitPct: args.takeProfitPct ?? 12,
        trailingDrawdownPct: args.trailingDrawdownPct ?? 0,
        stopLossPct: args.stopLossPct ?? 0,
        sellSharePct: args.sellSharePct ?? 35,
        cooldownDays: args.cooldownDays ?? 3,
        respectSevenDayRule: args.respectSevenDayRule !== false,
      },
      fees: {
        buyFeeRate: hist.buyFeeRate,
        normalSellFeeRate: 0.005,
        shortTermPenaltyRate: 0.015,
      },
    };

    const result = runQuantBacktest(hist.points, dslInput);
    if (!result.ok) {
      return { ok: false, message: result.error };
    }

    let savedStrategyId = null;
    if (args.autoSaveToLibrary && liveStores.strategyStore?.saveQuantStrategy) {
      const created = liveStores.strategyStore.saveQuantStrategy(result.dsl, result);
      savedStrategyId = created?.id || null;
    }

    const diff =
      lastBacktestResult && lastBacktestResult.dsl?.fundCode === result.dsl.fundCode
        ? diffBacktestResults(lastBacktestResult, result)
        : null;

    const cardPayload = { ...result, diffFromPrev: diff, savedStrategyId };
    onBacktestResult?.(cardPayload);

    return {
      ok: true,
      fund: `${result.dsl.fundName} (${result.dsl.fundCode})`,
      dateRange: result.dateRange,
      strategyMetrics: result.metrics,
      benchmarks: result.benchmarks,
      splitValidation: result.splitValidation,
      diffFromPrev: diff,
      autoSaved: Boolean(savedStrategyId),
      recentTrades: result.recentTrades.slice(-5),
      note: '回测净值对比图与一键反哺按钮已展示在对话卡片中，请基于精确指标给出点评与调参方向。',
    };
  }

  return { error: `未知工具: ${toolName}` };
}

/**
 * 离线秒出结构化报告卡（空账户自动探测全账户防止 0 持仓误报）
 */
export async function buildInstantSceneCard(sceneId, ctx) {
  let summary = computePortfolioSummaryData({
    funds: ctx.funds,
    estimations: ctx.estimations,
    transactions: ctx.transactions,
    dcaPlans: ctx.dcaPlans,
    accounts: ctx.accounts,
    getPosition: ctx.getPosition,
    accountId: ctx.selectedAccountId || 'all',
  });

  let switchedNote = '';
  if (summary.holdingCount === 0 && ctx.selectedAccountId && ctx.selectedAccountId !== 'all') {
    const allSummary = computePortfolioSummaryData({
      funds: ctx.funds,
      estimations: ctx.estimations,
      transactions: ctx.transactions,
      dcaPlans: ctx.dcaPlans,
      accounts: ctx.accounts,
      getPosition: ctx.getPosition,
      accountId: 'all',
    });
    if (allSummary.holdingCount > 0) {
      switchedNote = `${summary.accountName}暂无持仓 · 已自动显示全部账户`;
      summary = allSummary;
    }
  }

  if (sceneId === 'xray') {
    return {
      kind: 'xray',
      title: `组合体检 · ${summary.accountName}`,
      switchedNote,
      summary,
    };
  }

  if (sceneId === 'overlap') {
    const xray = await computeHoldingsXRayData(summary);
    return {
      kind: 'overlap',
      title: '重仓股穿透排雷',
      switchedNote,
      xray,
      holdingCount: summary.holdingCount,
    };
  }

  if (sceneId === 'review') {
    const fundMap = new Map((ctx.funds || []).map((f) => [f.code, f]));
    const txData = queryTransactionsData(ctx.transactions, fundMap, {
      accountId: switchedNote ? 'all' : ctx.selectedAccountId || 'all',
      limit: 10,
    });
    return {
      kind: 'review',
      title: '交易纪律与 7 天费率体检',
      switchedNote,
      txData,
      summary,
    };
  }

  return null;
}
