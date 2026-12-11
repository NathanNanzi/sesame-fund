import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PROVIDERS,
  buildModelsUrl,
  detectProviderFromUrl,
  normalizeDiscoveredModels,
} from '../src/config/aiProviders.js';
import {
  BUILTIN_STRATEGIES,
  exportStrategyAsMarkdown,
  parseStrategySkillText,
} from '../src/data/builtinStrategies.js';
import { queryTransactionsData } from '../src/utils/fundAnalyticsCore.js';

test('厂商目录已移除硅基流动，并保留主流国内外厂商及官方领 Key 链接', () => {
  const ids = AI_PROVIDERS.map((p) => p.id);
  assert.equal(ids.includes('siliconflow'), false);
  for (const required of ['deepseek', 'qwen', 'zhipu', 'moonshot', 'doubao', 'openai', 'gemini', 'anthropic']) {
    assert.equal(ids.includes(required), true, `应包含厂商 ${required}`);
    const p = AI_PROVIDERS.find((x) => x.id === required);
    assert.ok(p.consoleUrl.startsWith('https://'), `${required} 应附带官方 API Key 获取网址`);
  }
});

test('动态模型发现 URL 构造与模型过滤清洗正确（剔除 embedding/tts/whisper 并识别视觉模型）', () => {
  assert.equal(buildModelsUrl('https://api.deepseek.com', 'deepseek'), 'https://api.deepseek.com/v1/models');
  assert.equal(
    buildModelsUrl('https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen'),
    'https://dashscope.aliyuncs.com/compatible-mode/v1/models'
  );
  assert.equal(
    buildModelsUrl('https://api.anthropic.com/v1', 'anthropic'),
    'https://api.anthropic.com/v1/models'
  );
  assert.equal(detectProviderFromUrl('https://generativelanguage.googleapis.com/v1beta/openai'), 'gemini');

  const cleaned = normalizeDiscoveredModels(
    [
      { id: 'models/gemini-2.5-pro' },
      { id: 'models/gemini-2.5-flash' },
      { id: 'models/text-embedding-004' },
      { id: 'whisper-1' },
      { id: 'tts-1' },
    ],
    'gemini'
  );
  assert.deepEqual(
    cleaned.map((m) => m.id),
    ['gemini-2.5-pro', 'gemini-2.5-flash']
  );
  assert.equal(cleaned[0].isVision, true);
  assert.equal(cleaned[0].isReasoning, true);
});

test('声明式策略包支持 SKILL.md、JSON 双向导入解析与 Markdown 导出', () => {
  const md = exportStrategyAsMarkdown(BUILTIN_STRATEGIES[0]);
  const parsedMd = parseStrategySkillText(md);
  assert.equal(parsedMd.ok, true);
  assert.equal(parsedMd.strategies.length, 1);
  assert.equal(parsedMd.strategies[0].name, BUILTIN_STRATEGIES[0].name);
  assert.ok(parsedMd.strategies[0].rules.length >= 2);

  const parsedJson = parseStrategySkillText(
    JSON.stringify({
      name: '红利低波定投',
      category: '定投',
      rules: ['股息率大于 4.5% 时定投', '回撤 8% 翻倍加仓'],
      promptInstruction: '优先评估红利底仓股息安全垫',
    })
  );
  assert.equal(parsedJson.ok, true);
  assert.equal(parsedJson.strategies[0].name, '红利低波定投');
});

test('本地只读流水查询精准过滤并揪出持有不满 7 天惩罚性赎回费风险', () => {
  const today = new Date();
  const twoDaysAgo = new Date(today.getTime() - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const thirtyDaysAgo = new Date(today.getTime() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);

  const txs = [
    {
      id: '1',
      fundCode: '014854',
      fundName: '嘉实中证半导体',
      accountId: 'alipay',
      type: 'buy',
      amount: 5000,
      shares: 1800,
      nav: 2.7,
      fee: 7.5,
      orderTime: `${twoDaysAgo}T10:00:00Z`,
      confirmDate: twoDaysAgo,
      status: 'confirmed',
    },
    {
      id: '2',
      fundCode: '005827',
      fundName: '易方达蓝筹精选',
      accountId: 'alipay',
      type: 'buy',
      amount: 10000,
      shares: 5400,
      nav: 1.85,
      fee: 15,
      orderTime: `${thirtyDaysAgo}T10:00:00Z`,
      confirmDate: thirtyDaysAgo,
      status: 'confirmed',
    },
  ];
  const fundMap = new Map([
    ['014854', { code: '014854', name: '嘉实中证半导体' }],
    ['005827', { code: '005827', name: '易方达蓝筹精选' }],
  ]);

  const res = queryTransactionsData(txs, fundMap, { accountId: 'alipay' });
  assert.equal(res.matchedCount, 2);
  assert.equal(res.summary.totalBuyAmount, 15000);
  assert.equal(res.summary.sevenDayPenaltyCount, 1);
  assert.equal(res.sevenDayWarnings[0].fundCode, '014854');
  assert.equal(res.sevenDayWarnings[0].feeRatePct, 1.5);
});
