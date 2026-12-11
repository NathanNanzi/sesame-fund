/**
 * aiProviders — 主流国内外大模型厂商目录（BYOK）与动态模型过滤分类
 * - 去掉第三方中转（硅基流动），聚焦主流官方厂商 + 自定义 OpenAI 兼容接口
 * - 每个厂商附带官方 API Key 获取直链、默认兼容地址、推荐兜底模型与协议适配标识
 */

import { sanitizeBaseUrl } from '../utils/aiResponseParser.js';

export const AI_PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com',
    modelsPath: '/v1/models',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    consoleLabel: 'platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat',
    defaultVisionModel: 'deepseek-flash',
    fallbackModels: ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'],
    supportsVision: true,
    hint: '对话推荐 deepseek-v4-pro / deepseek-chat；截图识图官方由原生视觉模型 deepseek-flash 承载，留空识图模型时系统将自动路由至 deepseek-flash。',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://api.minimaxi.com/v1',
    modelsPath: '/models',
    consoleUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    consoleLabel: 'platform.minimaxi.com',
    defaultModel: 'MiniMax-M2.5',
    defaultVisionModel: 'MiniMax-M2.5',
    fallbackModels: ['MiniMax-M2.5', 'MiniMax-M2.1', 'MiniMax-Text-01'],
    supportsVision: true,
    hint: 'MiniMax 官方 OpenAI 兼容接口（api.minimaxi.com/v1），长上下文推理与中文对话表现优秀。',
  },
  {
    id: 'qwen',
    name: '通义千问',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelsPath: '/models',
    consoleUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    consoleLabel: 'bailian.console.aliyun.com',
    defaultModel: 'qwen-plus',
    defaultVisionModel: 'qwen-vl-max-latest',
    fallbackModels: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-vl-max-latest'],
    supportsVision: true,
    hint: '阿里云百炼官方 OpenAI 兼容端点，中文金融语义与截图识图（qwen-vl 系列）均表现出色。',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    modelsPath: '/models',
    consoleUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    consoleLabel: 'open.bigmodel.cn/usercenter/apikeys',
    defaultModel: 'glm-4.5',
    defaultVisionModel: 'glm-4v-plus',
    fallbackModels: ['glm-4.5', 'glm-4.5-air', 'glm-4-plus', 'glm-4v-plus'],
    supportsVision: true,
    hint: '支持工具调用与多模态截图识图，粘贴 API Key 后自动同步最新 GLM 系列模型。',
  },
  {
    id: 'moonshot',
    name: 'Kimi',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    modelsPath: '/models',
    consoleUrl: 'https://platform.moonshot.cn/console/api-keys',
    consoleLabel: 'platform.moonshot.cn/console/api-keys',
    defaultModel: 'kimi-k2-0905-preview',
    defaultVisionModel: 'moonshot-v1-32k-vision-preview',
    fallbackModels: ['kimi-k2-0905-preview', 'moonshot-v1-auto', 'moonshot-v1-32k-vision-preview'],
    supportsVision: true,
    hint: '月之暗面官方平台，长上下文持仓历史复盘能力强。',
  },
  {
    id: 'doubao',
    name: '豆包 · 火山',
    region: 'cn',
    badge: '国产',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    modelsPath: '/models',
    consoleUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    consoleLabel: 'console.volcengine.com/ark',
    defaultModel: 'doubao-seed-1-6-250615',
    defaultVisionModel: 'doubao-seed-1-6-250615',
    fallbackModels: ['doubao-seed-1-6-250615', 'doubao-1-5-pro-32k-250115'],
    supportsVision: true,
    hint: '火山方舟支持直接选择已开通的模型 ID，也支持在下方手动填写 ep- 开头的推理接入点 ID。',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    region: 'global',
    badge: '海外',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    modelsPath: '/models',
    consoleUrl: 'https://platform.openai.com/api-keys',
    consoleLabel: 'platform.openai.com/api-keys',
    defaultModel: 'gpt-4o-mini',
    defaultVisionModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'o3-mini'],
    supportsVision: true,
    hint: '原生支持工具调用与持仓截图识图，粘贴 Key 后自动拉取账号下全部可用最新模型。',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    region: 'global',
    badge: '海外',
    protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelsPath: '/models',
    consoleUrl: 'https://aistudio.google.com/apikey',
    consoleLabel: 'aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash',
    defaultVisionModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    supportsVision: true,
    hint: 'Google AI Studio 官方 Key 可免费体验，原生多模态识图与超长上下文极快。',
  },
  {
    id: 'anthropic',
    name: 'Claude',
    region: 'global',
    badge: '海外',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelsPath: '/models',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    consoleLabel: 'console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-20250514',
    defaultVisionModel: 'claude-sonnet-4-20250514',
    fallbackModels: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    supportsVision: true,
    hint: '采用 Anthropic 原生 Messages 协议，逻辑严谨、深度组合分析极佳。',
  },
  {
    id: 'custom',
    name: '自定义接口',
    region: 'custom',
    badge: '兼容',
    protocol: 'openai',
    baseUrl: '',
    modelsPath: '/models',
    consoleUrl: '',
    consoleLabel: '',
    defaultModel: '',
    fallbackModels: [],
    supportsVision: true,
    hint: '支持任意 OpenAI 兼容协议地址（如自建网关、Ollama、OpenRouter 等），填完地址与 Key 即可自动拉取模型列表。',
  },
];

export const PROVIDER_MAP = Object.fromEntries(AI_PROVIDERS.map((p) => [p.id, p]));

export function getProviderById(id) {
  return PROVIDER_MAP[id] || PROVIDER_MAP.deepseek;
}

export function detectProviderFromUrl(baseUrl = '') {
  const clean = sanitizeBaseUrl(baseUrl).toLowerCase();
  if (!clean || clean.includes('deepseek.com')) return 'deepseek';
  if (clean.includes('minimaxi.com') || clean.includes('minimax.chat') || clean.includes('minimax.io')) {
    return 'minimax';
  }
  if (clean.includes('dashscope.aliyuncs.com')) return 'qwen';
  if (clean.includes('bigmodel.cn')) return 'zhipu';
  if (clean.includes('moonshot.cn')) return 'moonshot';
  if (clean.includes('volces.com')) return 'doubao';
  if (clean.includes('openai.com')) return 'openai';
  if (clean.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (clean.includes('anthropic.com')) return 'anthropic';
  return 'custom';
}

const EXCLUDE_MODEL_RE =
  /(embed|embedding|whisper|tts|dall-e|imagen|veo|moderation|realtime|audio|transcribe|rerank|babbage|davinci|text-search|code-search|aqa|bisheng|speech|sora|wanx|flux|cogview|cogvideo)/i;

const VISION_MODEL_RE =
  /(vision|-vl|vl-|4v|deepseek-flash|deepseek-v4-flash|minimax-m2|minimax-01|gpt-4o|gpt-4\.1|gpt-5|gemini-|claude-3|claude-sonnet|claude-opus|claude-haiku|doubao-seed|kimi-k2\.5|qvq|glm-4\.5v|glm-4v)/i;

const REASONING_MODEL_RE = /(reasoner|r1|v4-pro|o1|o3|o4|qwq|qvq|thinking|minimax-m2|pro|max)/i;

/**
 * 解析识图模型候选链路（优先真实视觉模型，避免把图片错发给纯文本模型导致静默返回空数组）
 * 例如：DeepSeek 官方文档明确规定 deepseek-v4-pro 为纯文本推理，原生识图由 deepseek-flash 承载；
 * 当用户对话选了 deepseek-v4-pro 且未单独填识图模型时，自动优先用 deepseek-flash 识图，失败再兜底回退。
 */
export function resolveVisionModelChain({
  providerId = 'deepseek',
  model = '',
  visionModel = '',
  cachedModels = [],
} = {}) {
  const meta = getProviderById(providerId);
  const candidates = [];
  const push = (id) => {
    const clean = String(id || '').trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  const cleanVision = String(visionModel || '').trim();
  const cleanChat = String(model || '').trim();

  // 1) 用户显式填写了识图模型，最优先
  if (cleanVision) {
    push(cleanVision);
  }

  // 2) 若当前对话模型本身就是视觉模型，优先使用
  const chatIsVision = cleanChat && VISION_MODEL_RE.test(cleanChat);
  if (chatIsVision) {
    push(cleanChat);
  }

  // 3) 厂商已拉取的模型列表中的原生视觉模型（如 deepseek-flash、qwen-vl-*、glm-4v-*）
  if (Array.isArray(cachedModels)) {
    for (const item of cachedModels) {
      const id = typeof item === 'string' ? item : item?.id;
      if (id && (item?.isVision || VISION_MODEL_RE.test(id))) {
        push(id);
      }
    }
  }

  // 4) 厂商默认视觉模型兜底（如 deepseek -> deepseek-flash）
  if (meta?.defaultVisionModel) {
    push(meta.defaultVisionModel);
  }

  // 5) 最后保留当前对话模型兜底（兼容自定义中转/私有映射支持识图的情况）
  if (cleanChat) {
    push(cleanChat);
  }

  return candidates;
}

/**
 * 清洗、分类并排序动态拉取的模型列表
 * 过滤掉语音/向量/画图等非对话模型，保留对话与识图模型，按常用与新版本优先排列
 */
export function normalizeDiscoveredModels(rawList = [], providerId = 'custom') {
  const seen = new Set();
  const cleaned = [];

  for (const item of rawList) {
    let id = typeof item === 'string' ? item : item?.id || item?.name || '';
    id = String(id).trim();
    if (!id) continue;
    // Gemini v1beta 返回 models/gemini-xxx，去掉前缀
    if (id.startsWith('models/')) id = id.slice(7);
    if (seen.has(id)) continue;
    if (EXCLUDE_MODEL_RE.test(id)) continue;

    // 针对 OpenAI 过滤掉非 gpt/o/chatgpt 开头的遗留模型
    if (providerId === 'openai' && !/^(gpt-|o[1-9]|chatgpt-)/i.test(id)) {
      continue;
    }

    seen.add(id);
    const isVision = VISION_MODEL_RE.test(id);
    const isReasoning = REASONING_MODEL_RE.test(id);

    cleaned.push({
      id,
      name: (typeof item === 'object' && item?.displayName) || id,
      isVision,
      isReasoning,
    });
  }

  // 排序：最新版/核心模型靠前，日期长快照靠后
  cleaned.sort((a, b) => {
    const aDated = /-\d{4}-\d{2}-\d{2}$/.test(a.id) ? 1 : 0;
    const bDated = /-\d{4}-\d{2}-\d{2}$/.test(b.id) ? 1 : 0;
    if (aDated !== bDated) return aDated - bDated;
    return b.id.localeCompare(a.id);
  });

  return cleaned;
}

/** 构造拉取模型列表的完整 URL */
export function buildModelsUrl(baseUrl, providerId = 'custom') {
  const clean = sanitizeBaseUrl(baseUrl);
  if (!clean) return '';
  if (clean.endsWith('/models')) return clean;
  if (clean.endsWith('/chat/completions')) {
    return clean.replace(/\/chat\/completions$/, '/models');
  }
  if (providerId === 'anthropic') {
    return clean.endsWith('/v1') ? `${clean}/models` : `${clean}/v1/models`;
  }
  if (
    clean.endsWith('/v1') ||
    clean.endsWith('/v3') ||
    clean.endsWith('/v4') ||
    clean.endsWith('/openai') ||
    clean.endsWith('/compatible-mode/v1')
  ) {
    return `${clean}/models`;
  }
  return `${clean}/v1/models`;
}
