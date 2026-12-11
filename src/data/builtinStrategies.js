/**
 * builtinStrategies — 中国公募基金校准的声明式策略包（Skill Manifest）
 * 同时兼容导入标准 SKILL.md（YAML frontmatter + Markdown）与 JSON 策略包
 */

export const BUILTIN_STRATEGIES = [
  {
    id: 'core-satellite-balance',
    name: '核心+卫星组合平衡',
    category: '资产配置',
    summary: '以宽基/红利/债基为稳健底仓，高弹性行业主题控制单赛道上限，防止满仓单一风格暴跌。',
    tags: ['组合配置', '风险控制', '宽基'],
    defaultEnabled: true,
    source: 'builtin',
    rules: [
      '单一高波动行业主题（半导体、医药、白酒、新能源等）合计权重建议不超过总权益仓位的 30%',
      '稳健底仓（宽基指数 / 红利低波 / 债券 / 黄金）建议保持 40%~60% 作为压舱石',
      '股债/风格偏离目标比例超过 10% 时，优先通过增量资金再平衡，避免频繁赎回产生手续费',
    ],
    promptInstruction:
      '评估持仓时必须先检查核心底仓与卫星弹性仓的比例，计算单一行业赛道集中度；若单一高波动主题占比超 30%，优先给出再平衡与分散方案。',
  },
  {
    id: 'seven-day-fee-guard',
    name: '7天赎回费与T+1交易风控',
    category: '交易纪律',
    summary: '严格对齐中国公募基金 15:00 截点、T+1 确认与持有不满 7 自然日 1.5% 惩罚性赎回费红线。',
    tags: ['费率保护', 'A股规则', 'T+1'],
    defaultEnabled: true,
    source: 'builtin',
    rules: [
      '持有不满 7 个自然日的份额，除非遇到极端系统性风险，严禁建议立即赎回（1.50% 惩罚费率会直接吞噬收益）',
      'C 类份额适合短期波段（通常满 7/30 天免赎回费但按日计提销售服务费）；A 类适合持有 1 年以上',
      '每日 15:00 前提交按当日净值确认，15:00 后顺延下一交易日；建议中需明确 15:00 操作窗口',
    ],
    promptInstruction:
      '在复盘任何赎回或调仓情景前，必须核查对应基金的近期买入确认日期与持有天数；凡持有不足 7 天必须重点提示 1.5% 惩罚性赎回费成本并列出确切免罚日期。',
  },
  {
    id: 'staged-take-profit',
    name: '分批止盈与回撤锁定',
    category: '止盈纪律',
    summary: '拒绝“一次性清仓卖飞”或“坐过山车”，按目标收益率台阶与最大回撤移动止盈分批落袋。',
    tags: ['止盈', '回撤控制', '落袋'],
    defaultEnabled: true,
    source: 'builtin',
    rules: [
      '收益率触及个人止盈线（如 +10%~+15%）时，首档兑现 30%~40% 仓位锁定本金安全垫',
      '剩余盈利仓位设置动态移动止盈（例如从阶段高点回撤 5%~8% 时再兑现下一档）',
      '赎回利润优先转入债基/货基蓄水池，等待低位机会再循环投入',
    ],
    promptInstruction:
      '当持仓收益接近或超过用户设定的止盈提醒线时，按用户自定义台阶测算分档兑现后的仓位与回撤情景供复盘参考，不输出强制买卖指令。',
  },
  {
    id: 'valuation-dip-dca',
    name: '低位金字塔加仓与定投增强',
    category: '加仓策略',
    summary: '下跌区不盲目一把梭哈，按跌幅台阶（-5% / -10% / -18%）逐步放大加仓筹码，拉低持仓成本。',
    tags: ['金字塔加仓', '定投', '降成本'],
    defaultEnabled: false,
    source: 'builtin',
    rules: [
      '左侧下跌期单次加仓不超过该基金剩余预算的 20%~30%，拉大加仓间距至少 5%~8%',
      '优先在宽基或逻辑未破的高景气指数执行越跌越买；基本面恶化的主题基需先审视持仓逻辑再决定是否补仓',
      '避免连续 3 天小跌每天都补（容易在半山腰打光子弹）',
    ],
    promptInstruction:
      '当用户亏损或询问是否补仓时，结合当前亏损幅度、已有仓位权重和近期加仓频率，用金字塔分档测算补仓后的新成本价，防止半山腰打光子弹。',
  },
  {
    id: 'holdings-xray-overlap',
    name: '重仓穿透与同质化排雷',
    category: '组合诊断',
    summary: '穿透所有持仓基金的前十大重仓股，揪出“买了多只不同名字的基金、底层股票却高度重合”的伪分散。',
    tags: ['重仓穿透', 'X光', '排雷'],
    defaultEnabled: true,
    source: 'builtin',
    rules: [
      '如果 2 只以上基金重仓了相同的头部股票（如寒武纪、中芯国际、贵州茅台、宁德时代等），需合并计算总暴露比例',
      '合并后单一股票隐含暴露超过总资产 8% 时，属于高集中度单股风险，需提醒关注个股波动',
      '对同质化严重的同类基金，优先保留费率更低、超额更稳的 1 只，简化组合结构',
    ],
    promptInstruction:
      '分析多只基金组合时，主动调用重仓穿透工具检查重叠重仓股与隐含行业集中度，点名重复持仓并给出精简替代建议。',
  },
  {
    id: 'grid-band-discipline',
    name: '网格波段高抛低吸',
    category: '波段策略',
    summary: '针对震荡市宽基或行业指数（如半导体、科创、恒生科技），设定固定涨跌幅网格机械高抛低吸。',
    tags: ['网格', '震荡市', '高抛低吸'],
    defaultEnabled: false,
    source: 'builtin',
    rules: [
      '以当前成本或震荡中枢为基准，高波动行业网格步长设 5%~8%，宽基设 3%~5%',
      '每跌一格买入固定份额，每涨一格卖出对应一格份额（前提：该批份额已满 7 天免惩罚费）',
      '严格留存底仓不清空，防止单边大牛市踏空',
    ],
    promptInstruction:
      '面对高弹性震荡指数基金时，结合当前成本价与近期波动区间，测算用户自定义网格步长对应的观察区间与仓位模拟结果，供个人复盘参考。',
  },
];

function extractFrontmatter(markdown) {
  const match = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: markdown };

  const meta = {};
  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    let val = line.slice(idx + 1).trim();
    val = val.replace(/^["']|["']$/g, '');
    if (val) meta[key] = val;
  }
  return { meta, body: match[2].trim() };
}

/**
 * 解析用户导入的策略文本（支持 SKILL.md、JSON 策略包、或普通中文规则）
 * @returns {{ ok: boolean, strategies: Array, error?: string }}
 */
export function parseStrategySkillText(rawText = '', fallbackName = '') {
  const text = String(rawText || '').trim();
  if (!text) {
    return { ok: false, strategies: [], error: '内容不能为空，请粘贴策略文本或选择 .md / .json 文件' };
  }

  // 1. 尝试 JSON 格式（单条或数组）
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.strategies)
          ? parsed.strategies
          : [parsed];
      const normalized = list
        .filter((item) => item && typeof item === 'object')
        .map((item, idx) => {
          const dsl = item.dsl && typeof item.dsl === 'object' ? item.dsl : item.quantDsl && typeof item.quantDsl === 'object' ? item.quantDsl : null;
          const name = String(item.name || dsl?.name || item.title || fallbackName || `导入策略 ${idx + 1}`).trim();
          const rules = Array.isArray(item.rules)
            ? item.rules.map((r) => String(r).trim()).filter(Boolean)
            : dsl
              ? [
                  `低于 MA${dsl.buyRules?.maPeriod || 20} (${dsl.buyRules?.maBelowPct ?? -2}%) 或单日跌 ${dsl.buyRules?.dailyDropTriggerPct ?? -1.5}% 加仓 ¥${dsl.buyRules?.buyAmount || 5000}`,
                  `盈利 +${dsl.sellRules?.takeProfitPct ?? 12}% 分批止盈 ${dsl.sellRules?.sellSharePct ?? 35}%（遵守7天赎回费红线）`,
                ]
              : [];
          const promptInstruction = String(
            item.promptInstruction || item.instruction || item.prompt || item.content || dsl?.description || rules.join('；')
          ).trim();
          const summary = String(
            item.summary || item.description || dsl?.description || rules[0] || promptInstruction.slice(0, 80)
          ).trim();
          const tags = Array.isArray(item.tags)
            ? item.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
            : dsl
              ? ['量化导入', dsl.fundName || dsl.fundCode || '公募量化']
              : ['导入策略'];

          return {
            id: `custom-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            name: name.slice(0, 32),
            category: String(item.category || (dsl ? 'AI 量化' : '自定义策略')).trim().slice(0, 14),
            summary: summary.slice(0, 120),
            tags,
            rules: rules.length > 0 ? rules.slice(0, 8) : [summary.slice(0, 120)],
            promptInstruction: promptInstruction.slice(0, 1600),
            ...(dsl ? { quantDsl: dsl } : {}),
            ...(item.backtest?.metrics ? { backtestSummary: item.backtest.metrics } : {}),
            enabled: true,
            source: dsl ? 'quant' : 'imported',
            createdAt: Date.now(),
          };
        })
        .filter((s) => s.name && s.promptInstruction);

      if (normalized.length > 0) {
        return { ok: true, strategies: normalized };
      }
      return { ok: false, strategies: [], error: 'JSON 中未找到有效的策略名称或规则说明' };
    } catch {
      // 不是合法 JSON，继续按 Markdown/纯文本解析
    }
  }

  // 2. Markdown / SKILL.md 解析（兼容标准 YAML frontmatter）
  const { meta, body } = extractFrontmatter(text);
  const h1Match = body.match(/^#\s+(.+)$/m);
  const cleanFileTitle = String(fallbackName || '')
    .replace(/\.(md|markdown|txt|json)$/i, '')
    .trim();

  const name = (meta.name || meta.title || h1Match?.[1] || cleanFileTitle || '自定义基金策略')
    .replace(/[*_`#]/g, '')
    .trim()
    .slice(0, 32);

  const bulletLines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^([-*•]|\d+[.)、])\s+/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)、])\s+/, '').trim())
    .filter(Boolean);

  const summarySource =
    meta.description ||
    meta.summary ||
    bulletLines[0] ||
    body
      .replace(/^#.*$/gm, '')
      .trim()
      .split(/\r?\n/)
      .find((l) => l.trim().length > 4) ||
    '自定义导入的基金分析策略 Skill';

  const rawTags = meta.tags
    ? meta.tags
        .replace(/^\[|\]$/g, '')
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 4)
    : ['导入Skill'];

  return {
    ok: true,
    strategies: [
      {
        id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        category: (meta.category || '导入 Skill').slice(0, 14),
        summary: summarySource.slice(0, 120),
        tags: rawTags.length > 0 ? rawTags : ['导入Skill'],
        rules:
          bulletLines.length > 0
            ? bulletLines.slice(0, 8)
            : [summarySource.slice(0, 120)],
        promptInstruction: body.slice(0, 1800),
        enabled: true,
        source: 'imported',
        createdAt: Date.now(),
      },
    ],
  };
}

/** 将策略包导出为标准 SKILL.md 文本，方便分享或跨设备导入 */
export function exportStrategyAsMarkdown(skill) {
  if (!skill) return '';
  const tagsLine = (skill.tags || []).join(', ');
  const rulesMd = (skill.rules || []).map((r) => `- ${r}`).join('\n');
  return `---
name: ${skill.name}
category: ${skill.category || '基金策略'}
description: ${skill.summary || ''}
tags: [${tagsLine}]
---

# ${skill.name}

## 核心纪律
${rulesMd}

## AI 执行指引
${skill.promptInstruction || skill.summary || ''}
`;
}
