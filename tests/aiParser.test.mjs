import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeBaseUrl,
  sanitizeApiKey,
  isReasoningModel,
  parseMoneyNumber,
  extractAssistantPayload,
  parseOcrHoldingsResponse,
  mergeOcrHoldingItems,
} from '../src/utils/aiResponseParser.js';
import {
  AI_PROVIDERS,
  detectProviderFromUrl,
  normalizeDiscoveredModels,
  buildModelsUrl,
  resolveVisionModelChain,
} from '../src/config/aiProviders.js';

test('sanitizeBaseUrl & sanitizeApiKey fix mobile IME interior spaces and full-width chars', () => {
  assert.equal(
    sanitizeBaseUrl('https:// api. minimaxi.com/v1 '),
    'https://api.minimaxi.com/v1'
  );
  assert.equal(
    sanitizeBaseUrl('api.minimaxi.com/v1/'),
    'https://api.minimaxi.com/v1'
  );
  assert.equal(
    sanitizeBaseUrl('https：//api。deepseek。com/'),
    'https://api.deepseek.com'
  );
  assert.equal(sanitizeApiKey(' sk-abc 123\u200B\n '), 'sk-abc123');
  assert.equal(
    buildModelsUrl('https:// api. minimaxi.com/v1', 'minimax'),
    'https://api.minimaxi.com/v1/models'
  );
});

test('MiniMax is built-in and DeepSeek routes vision OCR automatically to deepseek-flash', () => {
  const mm = AI_PROVIDERS.find((p) => p.id === 'minimax');
  assert.ok(mm, 'MiniMax provider should be built-in');
  assert.equal(mm.baseUrl, 'https://api.minimaxi.com/v1');
  assert.equal(detectProviderFromUrl('https:// api. minimaxi.com/v1'), 'minimax');

  const ds = AI_PROVIDERS.find((p) => p.id === 'deepseek');
  assert.equal(ds.supportsVision, true);
  assert.equal(ds.defaultVisionModel, 'deepseek-flash');

  const models = normalizeDiscoveredModels(['deepseek-v4-pro', 'deepseek-flash'], 'deepseek');
  const v4 = models.find((m) => m.id === 'deepseek-v4-pro');
  const flash = models.find((m) => m.id === 'deepseek-flash');
  assert.ok(v4 && flash);
  assert.equal(v4.isReasoning, true);
  assert.equal(v4.isVision, false);
  assert.equal(flash.isVision, true);
  assert.equal(isReasoningModel('deepseek-v4-pro'), true);
  assert.equal(isReasoningModel('MiniMax-M2.5'), true);

  // When user chats with deepseek-v4-pro and leaves visionModel blank -> deepseek-flash MUST be tried FIRST!
  const chain = resolveVisionModelChain({
    providerId: 'deepseek',
    model: 'deepseek-v4-pro',
    visionModel: '',
    cachedModels: models,
  });
  assert.equal(chain[0], 'deepseek-flash');
  assert.equal(chain[1], 'deepseek-v4-pro');
});

test('extractAssistantPayload captures both content and reasoning_content for reasoning models', () => {
  const payload = extractAssistantPayload(
    {
      choices: [
        {
          message: {
            content: '',
            reasoning_content: 'The user asks me to reply OK.',
          },
        },
      ],
    },
    'openai'
  );
  assert.equal(payload.content, '');
  assert.ok(payload.reasoning.includes('reply OK'));
});

test('parseOcrHoldingsResponse & mergeOcrHoldingItems parse comma currency and deduplicate overlapping tiles', () => {
  assert.equal(parseMoneyNumber('¥318,156.85'), 318156.85);
  assert.equal(parseMoneyNumber('+2,212.73'), 2212.73);
  assert.equal(parseMoneyNumber('-5,358.08'), -5358.08);

  const raw = `<think>分析支付宝长截图持仓列表...</think>
\`\`\`json
{
  "holdings": [
    {"fundName": "汇安核心成长混合C", "code": "", "holdingAmount": "¥318,156.85", "holdingProfit": "+2,212.73"},
    {"name": "嘉实中证半导体产业指数增强...", "code": "014854", "amount": "170,666.77", "profit": "-5,358.08"}
  ]
}
\`\`\``;

  const res = parseOcrHoldingsResponse(raw, '');
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 2);

  // Overlapping slice deduplication across tall screenshot tiles
  const merged = mergeOcrHoldingItems([
    [
      { name: '汇安核心成长混合C', code: '', amount: 318156.85, profit: 2212.73 },
      { name: '嘉实中证半导体产业指数...', code: '', amount: 170666.77, profit: -5358.08 },
    ],
    [
      { name: '嘉实中证半导体产业指数增强C', code: '014854', amount: 170666.77, profit: -5358.08 },
      { name: '南方红利低波50ETF联接C', code: '', amount: 102515.53, profit: 853.55 },
    ],
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[1].name, '嘉实中证半导体产业指数增强C');
  assert.equal(merged[1].code, '014854');
  assert.equal(merged[2].amount, 102515.53);
});

test('isReasoningModel covers DeepSeek-V4 Pro and MiniMax-M4/M2.5', () => {
  assert.equal(isReasoningModel('deepseek-v4-pro'), true);
  assert.equal(isReasoningModel('MiniMax-M4'), true);
  assert.equal(isReasoningModel('MiniMax-M2.5'), true);
  assert.equal(isReasoningModel('deepseek-chat'), false);
});
