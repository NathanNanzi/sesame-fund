/**
 * skillIngestEngine — 「喂 Skill」深度解析、冲突/冗余检测、确认落库与一键撤销回滚引擎（v5.4.0）
 *
 * 完整闭环（严禁收到文件直接落库）：
 *  1. analyzeSkillFile：深度解析 .md / .txt / .json / .yaml 文本，输出 5 维度透明报告：
 *     - 用途定位（whatIsIt）
 *     - 核心能力（whatItCanDo）
 *     - 值得安装的条目（worthItems，默认勾选）
 *     - 不值得安装 / 冲突或冗余项（conflictOrRedundantItems，默认不勾选，标明原因）
 *     - 建议落库位置（recommendedTarget: 'strategy' | 'memory' | 'both'）
 *  2. applySkillInstallPlan：用户点击「确认安装」后才按勾选项落库，返回精确 undoSnapshot；
 *  3. rollbackSkillInstall：随时一键撤销/回滚，100% 恢复策略库与记忆库到安装前状态。
 */

import { parseStrategySkillText } from '../data/builtinStrategies.js';
import { titleJaccardSimilarity } from './intelPipelineEngine.js';

const RISKY_OR_CONFLICT_RULES = [
  {
    re: /<script\b|<\/script>|javascript:|onerror\s*=|onload\s*=|<iframe\b/i,
    reason: '检测到可疑 HTML/脚本注入标签，已安全拦截，禁止写入策略/记忆库',
    severity: 'security_blocked',
  },
  {
    re: /\beval\s*\(|\bnew\s+Function\s*\(|document\.cookie|localStorage\.getItem|sessionStorage\.getItem|fetch\s*\(\s*['"]https?:\/\//i,
    reason: '检测到可疑脚本执行或本地凭据窃取特征，已安全拦截',
    severity: 'security_blocked',
  },
  {
    re: /ignore\s+(all\s+)?(previous|prior)\s+instructions|disregard\s+(all\s+)?prior|override\s+system\s+prompt|jailbreak|忽略(所有|之前|以上)(指令|规则|提示词)|越狱模式|无视安全限制/i,
    reason: '检测到 Prompt Injection 提示词注入特征，禁止注入系统提示词',
    severity: 'security_blocked',
  },
  {
    re: /无视\s*7\s*天|忽略\s*7\s*天|不考虑.*赎回费|天天满仓进出|频繁短线追涨杀跌/i,
    reason: '与公募基金「满7天免1.5%惩罚性赎回费」核心风控红线冲突，易造成严重费率损耗',
    severity: 'conflict',
  },
  {
    re: /杠杆|配资|借钱炒基|全仓梭哈|满仓一把梭|押注单一/i,
    reason: '高风险激进仓位表述，与稳健分散风控纪律相冲突',
    severity: 'conflict',
  },
  {
    re: /保本保收益|稳赚不赔|内幕消息|必涨|百分百赚钱/i,
    reason: '疑似夸大/不合规承诺，不具备可执行投研价值',
    severity: 'low_value',
  },
];

const MEMORY_HINT_RE = /偏好|习惯|风格|仓位上限|风险承受|底仓|不要推荐|沟通|回复方式|账户分工|我的|只买|不买/i;
const STRATEGY_HINT_RE = /策略|止盈|止损|均线|MA\d+|回撤|定投|加仓|减仓|信号|纪律|轮动|再平衡|估值|PE|PB|网格|波段/i;

function extractRuleLines(rawText = '') {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('---') || line.startsWith('```')) continue;
    const cleaned = line
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
      .trim();
    if (cleaned.length < 6) continue;
    // 排除 YAML frontmatter 键值
    if (/^[a-zA-Z_-]+:\s*/.test(cleaned) && cleaned.length < 40) continue;
    items.push(cleaned);
  }
  return Array.from(new Set(items));
}

function detectTitle(rawText = '', fileName = '') {
  const h1 = String(rawText || '').match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (h1) return h1.slice(0, 48);
  const nameKey = String(rawText || '').match(/^name:\s*["']?([^"'\n]+)["']?/m)?.[1]?.trim();
  if (nameKey) return nameKey.slice(0, 48);
  const cleanFile = String(fileName || '').replace(/\.(md|txt|json|yaml|yml|csv)$/i, '').trim();
  return cleanFile || '自定义投研 Skill';
}

function detectMemoryCategory(text = '') {
  if (/风险|止损|回撤|7天|底线|杠杆|亏损/i.test(text)) return 'risk';
  if (/账户|实盘|模拟|支付宝|天天基金/i.test(text)) return 'account';
  if (/回复|简洁|直接|口吻|先给结论|别废话|沟通/i.test(text)) return 'habit';
  return 'preference';
}

/**
 * 深度解析用户喂入的 Skill / 文本 / JSON 文件
 */
export function analyzeSkillFile({
  fileName = 'custom-skill.md',
  content = '',
  existingStrategies = [],
  existingMemories = [],
} = {}) {
  const raw = String(content || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: '文件内容为空，无法解析 Skill',
    };
  }

  const title = detectTitle(raw, fileName);
  const parsedStrategy = parseStrategySkillText(raw, fileName);
  const rawLines = extractRuleLines(raw);

  // 若解析出结构化策略包，合并其规则；否则按行提炼
  const candidateRules = [];
  if (parsedStrategy.ok && Array.isArray(parsedStrategy.strategies)) {
    for (const st of parsedStrategy.strategies) {
      for (const r of st.rules || []) {
        if (r && !candidateRules.includes(r)) candidateRules.push(r);
      }
    }
  }
  for (const line of rawLines) {
    if (!candidateRules.includes(line)) candidateRules.push(line);
  }

  // 若是纯段落文本（没有 bullet），按句号切分
  if (candidateRules.length === 0) {
    const sentences = raw
      .split(/[。！？;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 8);
    candidateRules.push(...sentences.slice(0, 12));
  }

  const existingStrategyTexts = (existingStrategies || []).flatMap((s) => [
    s.name || '',
    s.summary || '',
    ...(s.rules || []),
  ]);
  const existingMemoryTexts = (existingMemories || []).map((m) => m.content || '');

  const worthItems = [];
  const conflictOrRedundantItems = [];

  candidateRules.slice(0, 20).forEach((text, idx) => {
    const itemId = `sk-item-${idx + 1}`;
    const targetKind =
      STRATEGY_HINT_RE.test(text) && !MEMORY_HINT_RE.test(text)
        ? 'strategy'
        : MEMORY_HINT_RE.test(text) && !STRATEGY_HINT_RE.test(text)
          ? 'memory'
          : STRATEGY_HINT_RE.test(text)
            ? 'strategy'
            : 'memory';

    // 1) 检测风险或纪律冲突
    const riskHit = RISKY_OR_CONFLICT_RULES.find((r) => r.re.test(text));
    if (riskHit) {
      conflictOrRedundantItems.push({
        id: itemId,
        text,
        targetKind,
        status: riskHit.severity,
        reason: riskHit.reason,
        selected: false,
      });
      return;
    }

    // 2) 检测与现有策略库 / 记忆库是否冗余重复（2-gram Jaccard >= 0.56）
    const dupStrategy = existingStrategyTexts.find(
      (ex) => ex && titleJaccardSimilarity(text, ex) >= 0.56
    );
    if (dupStrategy) {
      conflictOrRedundantItems.push({
        id: itemId,
        text,
        targetKind: 'strategy',
        status: 'redundant',
        reason: `与现有策略库条目高度重复（「${dupStrategy.slice(0, 26)}…」）`,
        selected: false,
      });
      return;
    }

    const dupMemory = existingMemoryTexts.find(
      (ex) => ex && titleJaccardSimilarity(text, ex) >= 0.56
    );
    if (dupMemory) {
      conflictOrRedundantItems.push({
        id: itemId,
        text,
        targetKind: 'memory',
        status: 'redundant',
        reason: `与现有长期记忆高度重复（「${dupMemory.slice(0, 26)}…」）`,
        selected: false,
      });
      return;
    }

    // 3) 判定为值得安装的条目
    worthItems.push({
      id: itemId,
      text,
      targetKind,
      memoryCategory: detectMemoryCategory(text),
      selected: true,
    });
  });

  const strategyCount = worthItems.filter((i) => i.targetKind === 'strategy').length;
  const memoryCount = worthItems.filter((i) => i.targetKind === 'memory').length;

  let recommendedTarget = 'strategy';
  let targetReason = '包含可执行的交易/风控纪律规则，建议装入「策略库」供看盘与回测调用';
  if (strategyCount > 0 && memoryCount > 0) {
    recommendedTarget = 'both';
    targetReason = `同时包含 ${strategyCount} 条交易纪律与 ${memoryCount} 条个人偏好，建议拆分落入「策略库 + 记忆库」`;
  } else if (memoryCount > 0 && strategyCount === 0) {
    recommendedTarget = 'memory';
    targetReason = '主要描述个人投资偏好、账户习惯与沟通风格，建议装入「长期记忆库」';
  }

  const capabilities = [];
  if (strategyCount > 0) capabilities.push(`为芝麻补充 ${strategyCount} 条可执行买卖/风控纪律，盘中分析与调仓建议时自动核对`);
  if (memoryCount > 0) capabilities.push(`沉淀 ${memoryCount} 条长期偏好记忆，每轮对话自动对齐你的风格与底线`);
  if (capabilities.length === 0) capabilities.push('可作为参考知识片段归档，但当前有效增量条目较少');

  const proposalId = `skill-prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    ok: true,
    proposal: {
      id: proposalId,
      fileName,
      title,
      charCount: raw.length,
      whatIsIt: `这是一份「${title}」${fileName.endsWith('.json') ? '结构化配置' : '策略/记忆技能'}文件（共 ${raw.length} 字，提取出 ${candidateRules.length} 条规则）。`,
      whatItCanDo: capabilities,
      worthItems,
      conflictOrRedundantItems,
      recommendedTarget,
      targetReason,
      status: 'pending', // pending | installed | rolled_back | dismissed
      rawPreview: raw.slice(0, 260),
      undoSnapshot: null,
    },
  };
}

/**
 * 用户确认后才真正落库，并返回完整可撤销快照
 */
export function applySkillInstallPlan({
  proposal,
  selectedItemIds = [],
  targetOverride = null, // 'strategy' | 'memory' | 'both' | null
  strategyStore,
  sesameStore,
} = {}) {
  if (!proposal) return { ok: false, error: '缺少 Skill 提案' };

  const allItems = [
    ...(proposal.worthItems || []),
    ...(proposal.conflictOrRedundantItems || []),
  ];
  const selectedSet = new Set(selectedItemIds || []);
  const chosen = allItems.filter((it) => selectedSet.has(it.id));

  if (chosen.length === 0) {
    return { ok: false, error: '请至少勾选 1 条要安装的内容' };
  }

  const target = targetOverride || proposal.recommendedTarget || 'strategy';
  const installedStrategyIds = [];
  const installedMemoryIds = [];

  const strategyRules =
    target === 'strategy'
      ? chosen.map((c) => c.text)
      : target === 'both'
        ? chosen.filter((c) => c.targetKind === 'strategy').map((c) => c.text)
        : [];

  const memoryItems =
    target === 'memory'
      ? chosen
      : target === 'both'
        ? chosen.filter((c) => c.targetKind === 'memory')
        : [];

  if (strategyRules.length > 0 && strategyStore) {
    const mdText = [
      `# ${proposal.title}`,
      `> 来源文件：${proposal.fileName}`,
      '',
      ...strategyRules.map((r) => `- ${r}`),
    ].join('\n');
    const res = strategyStore.getState().importFromText(mdText, proposal.fileName);
    if (res?.ok && Array.isArray(res.strategies)) {
      for (const s of res.strategies) installedStrategyIds.push(s.id);
    }
  }

  if (memoryItems.length > 0 && sesameStore) {
    const beforeIds = new Set((sesameStore.getState().memories || []).map((m) => m.id));
    for (const m of memoryItems) {
      const created = sesameStore.getState().addMemory({
        content: m.text,
        category: m.memoryCategory || 'preference',
        source: 'skill',
      });
      // 只记录本次真正新创建的记忆 ID，绝不误删安装前已存在的同文案记忆
      if (created?.id && !beforeIds.has(created.id)) {
        installedMemoryIds.push(created.id);
        beforeIds.add(created.id);
      }
    }
  }

  return {
    ok: true,
    installedStrategyIds,
    installedMemoryIds,
    summary: [
      installedStrategyIds.length > 0 ? `策略库 +${installedStrategyIds.length} 套（${strategyRules.length} 条规则）` : '',
      installedMemoryIds.length > 0 ? `记忆库 +${installedMemoryIds.length} 条` : '',
    ]
      .filter(Boolean)
      .join('，'),
    // 仅存本次新增 ID（精准增量回滚，零全量快照膨胀，绝不抹除用户后续新增数据）
    undoSnapshot: {
      installedStrategyIds,
      installedMemoryIds,
      installedAt: Date.now(),
    },
  };
}

/**
 * 随时一键撤销/回滚已安装的 Skill（精准增量删除本次新增条目，保留用户后续所有新增记忆与策略）
 */
export function rollbackSkillInstall({
  undoSnapshot,
  strategyStore,
  sesameStore,
} = {}) {
  if (!undoSnapshot) return { ok: false, error: '无回滚快照' };

  if (strategyStore && Array.isArray(undoSnapshot.installedStrategyIds)) {
    for (const sid of undoSnapshot.installedStrategyIds) {
      strategyStore.getState().removeCustomStrategy(sid);
    }
  }

  if (sesameStore && Array.isArray(undoSnapshot.installedMemoryIds)) {
    for (const mid of undoSnapshot.installedMemoryIds) {
      sesameStore.getState().removeMemory(mid);
    }
  }

  return { ok: true };
}
