/**
 * AI 基金专家与多厂商模型服务层（v3.0）
 * - 支持主流国内外厂商（DeepSeek / 通义千问 / 智谱 / Kimi / 豆包 / OpenAI / Gemini / Claude / 自定义）
 * - 支持动态模型发现（GET /models）、原生 Anthropic 协议适配、SSE 流式对话与只读工具调用（Function Calling）
 * - 联动声明式策略包（useStrategyStore），驱动「智囊」全局对话与单基诊断
 */

import { Capacitor } from '@capacitor/core';
import {
  FUND_DATABASE,
  MARKET_INDICES,
  getStrategyForFund,
  ALERT_THRESHOLDS,
} from '../data/mockData';
import useSettingsStore from '../store/useSettingsStore';
import useStrategyStore from '../store/useStrategyStore';
import {
  buildModelsUrl,
  detectProviderFromUrl,
  getProviderById,
  normalizeDiscoveredModels,
  resolveVisionModelChain,
} from '../config/aiProviders';
import {
  extractAssistantPayload,
  isReasoningModel,
  mergeOcrHoldingItems,
  mergeOcrTradeRecords,
  parseOcrHoldingsResponse,
  parseOcrTradeRecordsResponse,
  sanitizeApiKey,
  sanitizeBaseUrl,
  stripThinkBlocks,
} from '../utils/aiResponseParser';
import { httpGetJsonResult, httpGetText, httpPostJson } from './httpClient';

// ===== AI 接口动态配置 =====

export function getAIConfig(overrideConfig = null) {
  const storeState = useSettingsStore.getState();
  const baseUrl = sanitizeBaseUrl(
    overrideConfig?.baseUrl ?? storeState.baseUrl ?? 'https://api.deepseek.com'
  );
  const providerId =
    overrideConfig?.providerId ??
    storeState.providerId ??
    detectProviderFromUrl(baseUrl);
  const providerMeta = getProviderById(providerId);
  const protocol =
    overrideConfig?.protocol ?? storeState.protocol ?? providerMeta.protocol ?? 'openai';

  return {
    providerId,
    protocol,
    apiKey: sanitizeApiKey(overrideConfig?.apiKey ?? storeState.apiKey ?? ''),
    baseUrl: baseUrl || providerMeta.baseUrl,
    model:
      (overrideConfig?.model ?? storeState.model ?? providerMeta.defaultModel ?? 'deepseek-chat').trim() ||
      'deepseek-chat',
    visionModel: (overrideConfig?.visionModel ?? storeState.visionModel ?? '').trim(),
  };
}

export function buildChatCompletionsUrl(baseUrl, protocol = 'openai') {
  const clean = sanitizeBaseUrl(baseUrl || 'https://api.deepseek.com');
  if (protocol === 'anthropic') {
    if (clean.endsWith('/messages')) return clean;
    if (clean.endsWith('/v1')) return `${clean}/messages`;
    return `${clean}/v1/messages`;
  }
  if (clean.endsWith('/chat/completions')) return clean;
  if (
    clean.endsWith('/v1') ||
    clean.endsWith('/v3') ||
    clean.endsWith('/v4') ||
    clean.endsWith('/openai') ||
    clean.endsWith('/compatible-mode/v1')
  ) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

function resolveChatEndpoint(baseUrl, protocol = 'openai') {
  const normalizedBase = sanitizeBaseUrl(baseUrl || 'https://api.deepseek.com');
  if (!Capacitor.isNativePlatform() && normalizedBase === 'https://api.deepseek.com') {
    return '/api/deepseek/v1/chat/completions';
  }
  return buildChatCompletionsUrl(normalizedBase, protocol);
}

function buildAuthHeaders(apiKey, protocol = 'openai', forBrowserFetch = false) {
  if (protocol === 'anthropic') {
    return {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      ...(forBrowserFetch ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
    };
  }
  return {
    Authorization: `Bearer ${apiKey}`,
  };
}

/**
 * 判断是否已配置 AI API Key
 */
export function isLLMConfigured() {
  const { apiKey } = getAIConfig();
  return Boolean(apiKey && apiKey !== 'sk-your-deepseek-api-key-here');
}

/**
 * 动态拉取对应厂商当前可用的全部最新模型列表（/v1/models）
 */
export async function fetchProviderModels(overrideConfig = null) {
  const cfg = getAIConfig(overrideConfig);
  const meta = getProviderById(cfg.providerId);
  if (!cfg.apiKey) {
    return {
      ok: false,
      models: normalizeDiscoveredModels(meta.fallbackModels, cfg.providerId),
      message: '请先粘贴 API Key 后自动拉取最新模型列表',
      fromFallback: true,
    };
  }
  if (!cfg.baseUrl) {
    return {
      ok: false,
      models: [],
      message: '请先填写 API Base URL',
      fromFallback: true,
    };
  }

  try {
    const modelsUrl = buildModelsUrl(cfg.baseUrl, cfg.providerId);
    const headers = buildAuthHeaders(cfg.apiKey, cfg.protocol, !Capacitor.isNativePlatform());
    let res = await httpGetJsonResult(modelsUrl, headers);

    // Gemini 若 OpenAI 兼容 /models 未返回，回退至原生 v1beta/models
    if (!res.ok && cfg.providerId === 'gemini') {
      const nativeUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cfg.apiKey)}`;
      res = await httpGetJsonResult(nativeUrl, {});
    }

    if (!res.ok) {
      const errMsg =
        res.data?.error?.message ||
        res.data?.message ||
        (res.status === 401 ? 'API Key 无效或未开通权限 (401)' : `HTTP ${res.status}`);
      return {
        ok: false,
        models: normalizeDiscoveredModels(meta.fallbackModels, cfg.providerId),
        message: `拉取模型列表失败：${errMsg}（已保留推荐模型，也可手动输入模型 ID）`,
        fromFallback: true,
      };
    }

    const rawList = Array.isArray(res.data?.data)
      ? res.data.data
      : Array.isArray(res.data?.models)
        ? res.data.models
        : [];

    const normalized = normalizeDiscoveredModels(rawList, cfg.providerId);
    if (normalized.length === 0) {
      return {
        ok: false,
        models: normalizeDiscoveredModels(meta.fallbackModels, cfg.providerId),
        message: '接口连通成功，但未返回标准模型清单（可直接手动填写模型 ID 或接入点 ID）',
        fromFallback: true,
      };
    }

    useSettingsStore.getState().setProviderCachedModels(cfg.providerId, normalized);
    return {
      ok: true,
      models: normalized,
      message: `已实时同步 ${normalized.length} 个可用模型`,
      fromFallback: false,
    };
  } catch (err) {
    return {
      ok: false,
      models: normalizeDiscoveredModels(meta.fallbackModels, cfg.providerId),
      message: `拉取异常：${err.message}（可手动填写模型 ID）`,
      fromFallback: true,
    };
  }
}

/**
 * 统一非流式文本调用（兼容 OpenAI / Anthropic）
 */
async function callLLM(systemPrompt, userPrompt, overrideConfig = null, maxTokens = 2048) {
  const { apiKey, baseUrl, model, protocol } = getAIConfig(overrideConfig);
  if (!apiKey || apiKey === 'sk-your-deepseek-api-key-here') return null;

  try {
    const endpoint = resolveChatEndpoint(baseUrl, protocol);
    const headers = buildAuthHeaders(apiKey, protocol, !Capacitor.isNativePlatform());
    const reasoning = isReasoningModel(model);

    const body =
      protocol === 'anthropic'
        ? {
            model,
            max_tokens: maxTokens,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }
        : {
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            ...(reasoning ? {} : { temperature: 0.65 }),
            max_tokens: reasoning ? Math.max(maxTokens, 3072) : maxTokens,
          };

    const { ok, status, data, text } = await httpPostJson(endpoint, body, headers);
    if (!ok) {
      console.error(`[AI] HTTP ${status}:`, text);
      return null;
    }

    const { content } = extractAssistantPayload(data, protocol);
    return stripThinkBlocks(content) || null;
  } catch (err) {
    console.error('[AI] 请求失败:', err.message);
    return null;
  }
}

/**
 * 测试 AI 接口连通性（兼容推理模型 reasoning_content 与 MiniMax/OpenAI 参数约束）
 */
export async function testAIConnection(customConfig = null) {
  const { apiKey, baseUrl, model, protocol } = getAIConfig(customConfig);
  if (!apiKey || apiKey === 'sk-your-deepseek-api-key-here') {
    return { ok: false, message: '请先填写 API Key' };
  }
  if (!baseUrl) {
    return { ok: false, message: '请先填写有效的 API Base URL' };
  }

  try {
    const endpoint = resolveChatEndpoint(baseUrl, protocol);
    const headers = buildAuthHeaders(apiKey, protocol, !Capacitor.isNativePlatform());
    // 推理模型（DeepSeek-V4 Pro / R1 / MiniMax-M2.5 / OpenAI o3）需足够 token 空间输出思考+正文，且不传 temperature: 0
    const body =
      protocol === 'anthropic'
        ? {
            model,
            max_tokens: 256,
            system: 'Reply concisely.',
            messages: [{ role: 'user', content: 'Reply OK' }],
          }
        : {
            model,
            messages: [
              { role: 'system', content: 'Reply concisely.' },
              { role: 'user', content: 'Reply OK' },
            ],
            max_tokens: 256,
          };

    const { ok, status, data, text } = await httpPostJson(endpoint, body, headers);

    if (!ok) {
      const apiMsg = data?.error?.message || text?.slice(0, 140) || `HTTP ${status}`;
      return { ok: false, message: `连接失败 (${status}): ${apiMsg}` };
    }

    const { content, reasoning } = extractAssistantPayload(data, protocol);
    if (!content && !reasoning) {
      return { ok: false, message: '接口返回成功，但未收到模型回复内容' };
    }

    return { ok: true, message: `连接成功（${model}）` };
  } catch (err) {
    return { ok: false, message: `请求异常: ${err.message}` };
  }
}

/**
 * 「智囊」流式基金 Agent 对话（支持只读 Function Calling + SSE 流式逐字输出 + CORS 自动兜底）
 */
function parseDataUrlImage(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return null;
  return { mediaType: m[1], data: m[2] };
}

function buildTrimmedChatHistory(messages = [], protocol = 'openai') {
  const slice = messages.slice(-12);
  // 仅在最近 2 条用户消息中携带完整图片 base64，控制 BYOK Token 成本并兼容长对话
  let recentImageTurns = 0;
  const keepImagesIdx = new Set();
  for (let i = slice.length - 1; i >= 0; i--) {
    if (slice[i]?.role !== 'assistant' && Array.isArray(slice[i]?.images) && slice[i].images.length > 0) {
      if (recentImageTurns < 2) {
        keepImagesIdx.add(i);
        recentImageTurns++;
      }
    }
  }

  let hasLiveImages = false;
  const formatted = slice.map((m, idx) => {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const text = String(m.content || '');
    const imgs =
      role === 'user' && Array.isArray(m.images)
        ? m.images.map((im) => (typeof im === 'string' ? im : im?.dataUrl)).filter(Boolean)
        : [];

    if (imgs.length === 0) {
      return { role, content: text };
    }
    if (!keepImagesIdx.has(idx)) {
      return { role, content: `${text}${text ? '\n' : ''}[此前附带 ${imgs.length} 张截图]` };
    }

    hasLiveImages = true;
    if (protocol === 'anthropic') {
      const blocks = [];
      for (const url of imgs) {
        const parsed = parseDataUrlImage(url);
        if (parsed) {
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: parsed.mediaType, data: parsed.data },
          });
        }
      }
      blocks.push({ type: 'text', text: text || '请识别这张图片内容并询问我的意图。' });
      return { role, content: blocks };
    }

    return {
      role,
      content: [
        { type: 'text', text: text || '请识别这张图片内容并询问我的意图。' },
        ...imgs.map((url) => ({
          type: 'image_url',
          image_url: { url },
        })),
      ],
    };
  });

  return { trimmedHistory: formatted, hasLiveImages };
}

function appendTextToUserContent(content, extraText) {
  if (Array.isArray(content)) {
    return [...content, { type: 'text', text: extraText }];
  }
  return `${String(content || '')}${extraText}`;
}

const READ_ONLY_AGENT_TOOLS = new Set([
  'query_portfolio_summary',
  'query_transactions',
  'query_holdings_xray',
  'search_funds',
  'query_fund_detail',
  'query_market_and_strategies',
]);

async function executeToolWithTimeout(executeTool, name, args, signal) {
  const timeoutMs = name === 'run_quant_backtest' ? 32000 : 20000;
  if (signal?.aborted) {
    const abortErr = new Error('任务已取消');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = new Error('任务已取消');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({
        ok: false,
        timedOut: true,
        message: `工具 ${name} 执行超过 ${Math.round(timeoutMs / 1000)} 秒已自动熔断跳过，请基于已有数据继续完成回答或提示重试。`,
      });
    }, timeoutMs);

    Promise.resolve()
      .then(() => executeTool(name, args))
      .then(
        (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve({
            ok: false,
            error: err?.message || '工具执行异常',
          });
        }
      );
  });
}

async function postJsonWithRetry(url, body, headers, { timeoutMs = 45000, signal = null, retries = 1 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      const abortErr = new Error('请求已取消');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      const res = await httpPostJson(url, body, headers, { timeoutMs, signal });
      if (res.ok || (res.status !== 429 && res.status < 500)) {
        return res;
      }
      if (attempt === retries) return res;
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastErr = err;
      if (attempt === retries) throw err;
    }
    await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
  }
  throw lastErr || new Error('网络请求失败');
}

export async function streamAdvisorChat({
  messages = [],
  systemPrompt = '',
  tools = [],
  executeTool = null,
  onToken = null,
  onReasoning = null,
  onToolTrace = null,
  onProgress = null,
  signal = null,
  overrideConfig = null,
}) {
  const cfg = getAIConfig(overrideConfig);
  if (!cfg.apiKey) {
    throw new Error('未配置 API Key');
  }

  onProgress?.({ stage: 'starting', percent: 12, shortText: '分析中', detail: '正在理解你的指令与持仓上下文' });

  const endpoint = resolveChatEndpoint(cfg.baseUrl, cfg.protocol);
  const toolTraces = [];

  // 构建多轮上下文（支持图文多模态消息）
  const { trimmedHistory, hasLiveImages } = buildTrimmedChatHistory(messages, cfg.protocol);

  // 若含图片，自动路由至当前厂商支持的视觉模型链（例如 DeepSeek 自动路由 deepseek-flash 或已填视觉模型）
  const visionCandidates = hasLiveImages ? resolveVisionModelChain(cfg) : [];
  let activeModel = hasLiveImages && visionCandidates.length > 0 ? visionCandidates[0] : cfg.model;

  // ===== 协议分支 A：Anthropic 原生 Messages =====
  if (cfg.protocol === 'anthropic') {
    const headers = buildAuthHeaders(cfg.apiKey, 'anthropic', true);
    const anthropicTools =
      tools.length > 0
        ? tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            input_schema: t.function.parameters || { type: 'object', properties: {} },
          }))
        : undefined;

    const conv = [...trimmedHistory];
    for (let hop = 0; hop < 5 && anthropicTools && executeTool; hop++) {
      if (signal?.aborted) return { text: '', toolTraces, model: cfg.model, aborted: true };
      const res = await postJsonWithRetry(
        endpoint,
        {
          model: activeModel,
          max_tokens: 2400,
          system: systemPrompt,
          messages: conv,
          tools: anthropicTools,
        },
        headers,
        { timeoutMs: 45000, signal, retries: 1 }
      );
      if (!res.ok) {
        const msg = res.data?.error?.message || res.text?.slice(0, 140) || `HTTP ${res.status}`;
        throw new Error(`接口错误 (${res.status}): ${msg}`);
      }
      const blocks = Array.isArray(res.data?.content) ? res.data.content : [];
      const toolUses = blocks.filter((b) => b.type === 'tool_use');
      if (toolUses.length === 0) {
        const text = blocks
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('');
        onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '分析结果已就绪' });
        onToken?.(text, true);
        return { text, toolTraces, model: cfg.model };
      }

      conv.push({ role: 'assistant', content: blocks });
      onProgress?.({
        stage: 'tools',
        percent: Math.min(72, 26 + hop * 14),
        shortText: '执行操作',
        detail: `正在执行 ${toolUses.length} 项应用操作`,
      });
      const allReadOnly = toolUses.every((tu) => READ_ONLY_AGENT_TOOLS.has(tu.name));
      let toolResults;
      if (allReadOnly && toolUses.length > 1) {
        toolUses.forEach((tu) => onToolTrace?.({ name: tu.name, status: 'running' }));
        toolResults = await Promise.all(
          toolUses.map(async (tu) => {
            const result = await executeToolWithTimeout(executeTool, tu.name, tu.input || {}, signal);
            toolTraces.push({ name: tu.name, status: 'done' });
            onToolTrace?.({ name: tu.name, status: 'done' });
            return { type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(result) };
          })
        );
      } else {
        toolResults = [];
        for (const tu of toolUses) {
          onToolTrace?.({ name: tu.name, status: 'running' });
          const result = await executeToolWithTimeout(executeTool, tu.name, tu.input || {}, signal);
          toolTraces.push({ name: tu.name, status: 'done' });
          onToolTrace?.({ name: tu.name, status: 'done' });
          toolResults.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            content: JSON.stringify(result),
          });
        }
      }
      conv.push({ role: 'user', content: toolResults });
    }

    onProgress?.({ stage: 'streaming', percent: 84, shortText: '整理结果', detail: '正在汇总最终结论' });
    const finalRes = await postJsonWithRetry(
      endpoint,
      { model: activeModel, max_tokens: 4096, system: systemPrompt, messages: conv },
      headers,
      { timeoutMs: 60000, signal, retries: 1 }
    );
    if (!finalRes.ok) {
      throw new Error(finalRes.data?.error?.message || `HTTP ${finalRes.status}`);
    }
    const text = (finalRes.data?.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
    onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '分析结果已就绪' });
    onToken?.(text, true);
    return { text, toolTraces, model: activeModel };
  }

  // ===== 协议分支 B：OpenAI 兼容（DeepSeek / MiniMax / 通义 / 智谱 / Kimi / 豆包 / OpenAI / Gemini / 自定义） =====
  const conv = [{ role: 'system', content: systemPrompt }, ...trimmedHistory];
  const nativeHeaders = buildAuthHeaders(cfg.apiKey, 'openai', false);
  let reasoningMode = isReasoningModel(activeModel);
  const collectedTools = [];
  const seenCallFingerprints = new Set();

  // 1) 支持最多 5 轮工具链（并行只读工具扇出 + 串行写工具 Read-Your-Writes + 单工具超时熔断 + 重复死循环保护）
  const DISCOVERY_TOOLS = new Set([
    'search_funds',
    'query_market_and_strategies',
    'query_fund_detail',
    'manage_accounts',
  ]);
  if (tools.length > 0 && executeTool) {
    for (let hop = 0; hop < 5; hop++) {
      if (signal?.aborted) return { text: '', toolTraces, model: activeModel, aborted: true };
      onProgress?.({
        stage: 'planning',
        percent: Math.min(62, 18 + hop * 12),
        shortText: hop === 0 ? '规划步骤' : '继续推进',
        detail: hop === 0 ? '正在判断是否需要调取持仓或执行操控' : `第 ${hop + 1} 步工具链衔接中`,
      });
      let probe;
      try {
        probe = await postJsonWithRetry(
          endpoint,
          {
            model: activeModel,
            messages: conv,
            tools,
            tool_choice: 'auto',
            ...(reasoningMode ? {} : { temperature: 0.45 }),
            max_tokens: reasoningMode ? 4096 : 2048,
          },
          nativeHeaders,
          { timeoutMs: reasoningMode ? 65000 : 42000, signal, retries: 1 }
        );
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { text: '', toolTraces, model: activeModel, aborted: true };
        }
        // 工具探测超时但已有前期工具成果时，不抛弃成果，直接进入最终汇总兜底
        if (collectedTools.length > 0) {
          break;
        }
        throw err;
      }

      // 若带图消息首候选模型报 400/422（不支持视觉或 tools+vision 混用），尝试下一个视觉候选模型
      if (!probe.ok && hasLiveImages && (probe.status === 400 || probe.status === 422)) {
        for (const fallbackModel of visionCandidates.slice(1)) {
          if (fallbackModel === activeModel) continue;
          const retry = await postJsonWithRetry(
            endpoint,
            {
              model: fallbackModel,
              messages: conv,
              tools,
              tool_choice: 'auto',
              max_tokens: 2048,
            },
            nativeHeaders,
            { timeoutMs: 40000, signal, retries: 0 }
          ).catch(() => ({ ok: false, status: 500 }));
          if (retry.ok) {
            activeModel = fallbackModel;
            reasoningMode = isReasoningModel(activeModel);
            probe = retry;
            break;
          }
        }
      }

      if (!probe.ok) {
        if (probe.status === 400 || probe.status === 422) {
          break;
        }
        const apiMsg = probe.data?.error?.message || probe.text?.slice(0, 140) || `HTTP ${probe.status}`;
        throw new Error(`接口错误 (${probe.status}): ${apiMsg}`);
      }

      const msg = probe.data?.choices?.[0]?.message;
      const calls = msg?.tool_calls;
      if (!Array.isArray(calls) || calls.length === 0) {
        const directContent = stripThinkBlocks(msg?.content || '');
        if (directContent) {
          onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '分析结果已就绪' });
          onToken?.(directContent, true);
          return { text: directContent, toolTraces, model: activeModel };
        }
        break;
      }

      // 防死循环熔断：若本轮所有工具调用与先前完全重复，直接结束循环转入最终回答
      const freshCalls = calls.filter((c) => {
        const fp = `${c?.function?.name || ''}::${String(c?.function?.arguments || '').trim()}`;
        if (seenCallFingerprints.has(fp)) return false;
        seenCallFingerprints.add(fp);
        return true;
      });
      if (freshCalls.length === 0) {
        break;
      }

      const assistantMsg = {
        role: 'assistant',
        content: msg.content || '',
        tool_calls: freshCalls,
      };
      if (typeof msg.reasoning_content === 'string') {
        assistantMsg.reasoning_content = msg.reasoning_content;
      }
      conv.push(assistantMsg);

      let calledDiscovery = false;
      const allReadOnly = freshCalls.every((c) => READ_ONLY_AGENT_TOOLS.has(c?.function?.name));
      onProgress?.({
        stage: 'tools',
        percent: Math.min(74, 30 + hop * 12),
        shortText: allReadOnly ? '查账行情' : '执行操作',
        detail: `正在${allReadOnly ? '并行检索' : '执行'} ${freshCalls.length} 项工具`,
      });

      if (allReadOnly && freshCalls.length > 1) {
        freshCalls.forEach((c) => {
          const fnName = c?.function?.name;
          if (!fnName) return;
          if (DISCOVERY_TOOLS.has(fnName)) calledDiscovery = true;
          onToolTrace?.({ name: fnName, status: 'running' });
        });
        const settled = await Promise.all(
          freshCalls.map(async (call) => {
            const fnName = call?.function?.name;
            const fnArgs = call?.function?.arguments || '{}';
            if (!fnName) return null;
            const result = await executeToolWithTimeout(executeTool, fnName, fnArgs, signal);
            toolTraces.push({ name: fnName, status: 'done' });
            onToolTrace?.({ name: fnName, status: 'done' });
            return { call, fnName, result };
          })
        );
        for (const item of settled) {
          if (!item) continue;
          collectedTools.push({ name: item.fnName, result: item.result });
          conv.push({
            role: 'tool',
            tool_call_id: item.call.id,
            name: item.fnName,
            content: JSON.stringify(item.result),
          });
        }
      } else {
        for (const call of freshCalls) {
          const fnName = call?.function?.name;
          const fnArgs = call?.function?.arguments || '{}';
          if (!fnName) continue;
          if (DISCOVERY_TOOLS.has(fnName)) calledDiscovery = true;
          onToolTrace?.({ name: fnName, status: 'running' });
          const result = await executeToolWithTimeout(executeTool, fnName, fnArgs, signal);
          toolTraces.push({ name: fnName, status: 'done' });
          onToolTrace?.({ name: fnName, status: 'done' });
          collectedTools.push({ name: fnName, result });
          conv.push({
            role: 'tool',
            tool_call_id: call.id,
            name: fnName,
            content: JSON.stringify(result),
          });
        }
      }

      // 推理模型若本轮无前置探索依赖（已直接执行完查账/动作/回测），立即跳出进入 SSE 流式汇总
      if (reasoningMode && !calledDiscovery) {
        break;
      }
    }
  }

  if (signal?.aborted) return { text: '', toolTraces, model: cfg.model, aborted: true };

  // 构造干净的最终汇总消息：把已执行的工具返回结果内联到纯文本上下文中（剥离 tool_calls 协议帧），
  // 彻底杜绝 DeepSeek-V4 Pro / MiniMax 等推理模型在无 tools 参数或长 tool 链路下返回空正文的问题
  let finalMessages = [{ role: 'system', content: systemPrompt }, ...trimmedHistory];
  if (collectedTools.length > 0) {
    const toolSummaryText = collectedTools
      .map((item) => `【工具 ${item.name} 实时查账结果】\n${JSON.stringify(item.result)}`)
      .join('\n\n')
      .slice(0, 14000);
    const lastIdx = finalMessages.length - 1;
    if (lastIdx >= 0 && finalMessages[lastIdx].role === 'user') {
      finalMessages[lastIdx] = {
        role: 'user',
        content: appendTextToUserContent(
          finalMessages[lastIdx].content,
          `\n\n以下为已实时调取的本地查账数据，请直接基于这些精确数据给出完整、结构化的客观分析与纪律复盘参考（无需再调用工具，且不构成投资建议）：\n\n${toolSummaryText}`
        ),
      };
    } else {
      finalMessages.push({
        role: 'user',
        content: `请直接基于以下实时查账数据给出完整客观分析与纪律复盘参考（不构成投资建议）：\n\n${toolSummaryText}`,
      });
    }
  }

  const finalMaxTokens = reasoningMode ? 8192 : 3200;
  let streamedReasoning = '';
  onProgress?.({ stage: 'streaming', percent: 78, shortText: '生成回答', detail: '正在汇总分析与行动建议' });

  // 2) 最终回答走 SSE 实时流式输出（48ms 帧合并节流，消除逐字重排卡顿；同步捕获 reasoning 进度与超时保护）
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(cfg.apiKey, 'openai', true),
      },
      body: JSON.stringify({
        model: activeModel,
        messages: finalMessages,
        ...(reasoningMode ? {} : { temperature: 0.55 }),
        max_tokens: finalMaxTokens,
        stream: true,
      }),
      signal,
    });

    if (!response.ok) {
      const errTxt = await response.text().catch(() => '');
      let errMsg = `HTTP ${response.status}`;
      try {
        errMsg = JSON.parse(errTxt)?.error?.message || errMsg;
      } catch {
        if (errTxt) errMsg = errTxt.slice(0, 140);
      }
      throw new Error(`接口错误 (${response.status}): ${errMsg}`);
    }

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let fullText = '';
      let fullReasoning = '';
      let lastTokenEmitTs = 0;
      let lastReasoningEmitTs = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const chunk = JSON.parse(payload);
            const deltaObj = chunk?.choices?.[0]?.delta || {};
            const rDelta = deltaObj.reasoning_content || deltaObj.reasoning || '';
            if (rDelta) {
              fullReasoning += rDelta;
              streamedReasoning = fullReasoning;
              const now = Date.now();
              if (!fullText && now - lastReasoningEmitTs >= 180) {
                lastReasoningEmitTs = now;
                onReasoning?.(fullReasoning);
              }
            }
            const delta = deltaObj.content || '';
            if (delta) {
              fullText += delta;
              const unclosedThink = fullText.match(/<think>([\s\S]*)$/i);
              const now = Date.now();
              if (unclosedThink && !/<\/think>/i.test(unclosedThink[0])) {
                const liveThink = fullReasoning + unclosedThink[1];
                streamedReasoning = liveThink;
                if (now - lastReasoningEmitTs >= 180) {
                  lastReasoningEmitTs = now;
                  onReasoning?.(liveThink);
                }
              } else if (now - lastTokenEmitTs >= 48) {
                const visible = stripThinkBlocks(fullText);
                if (visible) {
                  lastTokenEmitTs = now;
                  onToken?.(visible, false);
                }
              }
            }
          } catch {
            // ignore malformed SSE fragment
          }
        }
      }
      const cleanFinal = stripThinkBlocks(fullText.replace(/<think>[\s\S]*$/i, ''));
      if (cleanFinal) {
        onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '分析结果已就绪' });
        onToken?.(cleanFinal, true);
        return { text: cleanFinal, toolTraces, model: activeModel };
      }
      // 若流式仅返回了 reasoning（未吐出正文），继续走到下方非流式兜底或输出思考摘要
      if (!Capacitor.isNativePlatform() && streamedReasoning) {
        const summaryFallback = `> 以下为模型推演过程摘要：\n\n${streamedReasoning.slice(0, 2400)}`;
        onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '推演摘要已就绪' });
        onToken?.(summaryFallback, true);
        return { text: summaryFallback, toolTraces, model: activeModel };
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { text: '', toolTraces, model: activeModel, aborted: true };
    }
    if (!Capacitor.isNativePlatform() && !hasLiveImages) {
      throw err;
    }
  }

  if (signal?.aborted) return { text: '', toolTraces, model: activeModel, aborted: true };

  // 3) 原生端或 SSE 失败/空正文兜底：直接通过 CapacitorHttp 非流式拿完整结果（带图场景自动遍历视觉模型链）
  const fallbackModels = hasLiveImages
    ? Array.from(new Set([activeModel, ...visionCandidates]))
    : [activeModel];
  let fallback = null;
  let usedModel = activeModel;
  for (const mName of fallbackModels) {
    const res = await postJsonWithRetry(
      endpoint,
      {
        model: mName,
        messages: finalMessages,
        ...(isReasoningModel(mName) ? {} : { temperature: 0.55 }),
        max_tokens: finalMaxTokens,
      },
      nativeHeaders,
      { timeoutMs: 75000, signal, retries: 1 }
    );
    fallback = res;
    usedModel = mName;
    if (res.ok) break;
    if (res.status !== 400 && res.status !== 422) break;
  }
  if (!fallback?.ok) {
    const apiMsg = fallback?.data?.error?.message || fallback?.text?.slice(0, 140) || `HTTP ${fallback?.status}`;
    throw new Error(`接口错误 (${fallback?.status}): ${apiMsg}`);
  }
  const { content: rawFinal, reasoning: fallbackReasoning } = extractAssistantPayload(fallback.data, 'openai');
  const mergedReasoning = fallbackReasoning || streamedReasoning;
  const finalText =
    stripThinkBlocks(rawFinal.replace(/<think>[\s\S]*$/i, '')) ||
    (mergedReasoning ? `> 模型思考过程摘要：\n\n${mergedReasoning.slice(0, 2400)}` : '');
  onProgress?.({ stage: 'done', percent: 100, shortText: '已完成', detail: '分析结果已就绪' });
  onToken?.(finalText, true);
  return { text: finalText, toolTraces, model: usedModel };
}

/**
 * 轻量低成本主动简报润色接口（2B 预算受控，单次限 260 tokens，非流式快速返回，异常时返回空串触发 0-Token 确定性兜底）
 */
export async function generateShortProactiveBrief(systemPrompt, userPrompt, overrideConfig = null) {
  const cfg = getAIConfig(overrideConfig);
  if (!cfg.apiKey) return '';
  const endpoint = resolveChatEndpoint(cfg.baseUrl, cfg.protocol);

  try {
    if (cfg.protocol === 'anthropic') {
      const headers = buildAuthHeaders(cfg.apiKey, 'anthropic', true);
      const res = await httpPostJson(
        endpoint,
        {
          model: cfg.model,
          max_tokens: 280,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
        headers
      );
      if (!res.ok) return '';
      return (res.data?.content || [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim();
    }

    const headers = buildAuthHeaders(cfg.apiKey, 'openai', false);
    const reasoningMode = isReasoningModel(cfg.model);
    const res = await httpPostJson(
      endpoint,
      {
        model: cfg.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        ...(reasoningMode ? {} : { temperature: 0.45 }),
        max_tokens: reasoningMode ? 900 : 280,
      },
      headers
    );
    if (!res.ok) return '';
    const { content } = extractAssistantPayload(res.data, 'openai');
    return stripThinkBlocks(content || '').trim();
  } catch {
    return '';
  }
}

/**
 * 单张切片向指定视觉模型发起识图请求
 */
async function recognizeSingleImageTile({
  dataUrl,
  targetModel,
  providerId,
  protocol,
  endpoint,
  headers,
  prompt,
  parser = parseOcrHoldingsResponse,
}) {
  const reasoning = isReasoningModel(targetModel);
  // OpenAI / Gemini 显式指定 detail: high；DeepSeek 及国产兼容端按官方文档直接传 { url } 避免不兼容报错
  const useDetailHigh = providerId === 'openai' || providerId === 'gemini';

  const buildOpenAIBody = (withDetail) => ({
    model: targetModel,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: withDetail ? { url: dataUrl, detail: 'high' } : { url: dataUrl },
          },
        ],
      },
    ],
    ...(reasoning ? {} : { temperature: 0.1 }),
    max_tokens: 4096,
  });

  let body;
  if (protocol === 'anthropic') {
    const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    const mediaType = m?.[1] || 'image/jpeg';
    const base64Data = m?.[2] || dataUrl;
    body = {
      model: targetModel,
      max_tokens: 4096,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mediaType, data: base64Data },
            },
            { type: 'text', text: prompt },
          ],
        },
      ],
    };
  } else {
    body = buildOpenAIBody(useDetailHigh);
  }

  let { ok, status, data, text } = await httpPostJson(endpoint, body, headers);

  // 若服务端因 detail 字段返回 400/422，自动剥离 detail 重试一次
  if (!ok && protocol !== 'anthropic' && useDetailHigh && (status === 400 || status === 422)) {
    ({ ok, status, data, text } = await httpPostJson(endpoint, buildOpenAIBody(false), headers));
  }

  if (!ok) {
    const apiMsg = data?.error?.message || text?.slice(0, 160) || `HTTP ${status}`;
    return {
      ok: false,
      httpError: true,
      status,
      items: [],
      message: `${targetModel} 接口错误 (${status}): ${apiMsg}`,
    };
  }

  const { content, reasoning: reasoningText } = extractAssistantPayload(data, protocol);
  return parser(content, reasoningText);
}

/**
 * 识别基金持仓截图（支持单图或长截屏多切片并行识别 + 自动视觉模型路由与兜底回退）
 * - 解决 DeepSeek 官方 deepseek-v4-pro 为纯文本、原生视觉由 deepseek-flash 承载的问题
 * - 解决超长支付宝/天天基金截屏单次下采样丢失小字的问题（重叠切片并行识别 + 智能去重）
 */
export async function recognizePortfolioImage(imageInput, overrideConfig = null) {
  const { apiKey, baseUrl, model, visionModel, protocol, providerId } = getAIConfig(overrideConfig);
  if (!apiKey || apiKey === 'sk-your-deepseek-api-key-here') {
    return { ok: false, items: [], message: '请先在设置中配置支持视觉识图的 API Key' };
  }

  const tiles = Array.isArray(imageInput)
    ? imageInput.filter(Boolean)
    : imageInput
      ? [imageInput]
      : [];
  if (tiles.length === 0) {
    return { ok: false, items: [], message: '未检测到有效图片数据' };
  }

  const storeState = useSettingsStore.getState();
  const cachedModels = storeState.providerModels?.[providerId] || [];
  const candidateModels = resolveVisionModelChain({
    providerId,
    model,
    visionModel,
    cachedModels,
  });

  if (candidateModels.length === 0) {
    return { ok: false, items: [], message: '请先在设置中选择或输入可用的识图模型 ID' };
  }

  const prompt = `你是中国公募基金持仓截图识别助手。请仔细读取这张支付宝/天天基金/理财通持仓截图中的所有基金持仓行，并严格只返回 JSON 数组（不要包含解释文字），格式如下：
[{"name":"基金完整名称","code":"6位基金代码，图上未显示则留空字符串","amount":持有金额数字,"profit":持有收益数字}]
严格规则：
1. amount 是该基金的「当前持有金额/市值」（通常在中间列上方，大号数字），必须是纯数字，不含千分位逗号或人民币符号；
2. profit 是该基金的「持有收益/累计收益」（通常在右侧列，带正负号），注意区分「昨日收益」与「持有收益」；亏损填负数，无则填 0；
3. 忽略顶部总金额汇总、余额宝/活期零钱、市场解读广告条、讨论卡片、底部导航栏等非基金持仓行；
4. 即使基金名末尾带有省略号，也请如实输出可见名称；若此切片中确实没有任何基金持仓行，请返回 []。`;

  const endpoint = resolveChatEndpoint(baseUrl, protocol);
  const headers = buildAuthHeaders(apiKey, protocol, !Capacitor.isNativePlatform());

  const errors = [];

  // 逐个尝试候选视觉模型（如 DeepSeek 自动优先 deepseek-flash，若不可用再尝试 deepseek-v4-pro）
  for (const targetModel of candidateModels.slice(0, 3)) {
    try {
      const tileResults = [];
      let fatalHttpErr = null;

      // 并发度 2 分批识别切片，既快又避免触发厂商并发限流
      for (let i = 0; i < tiles.length; i += 2) {
        const batch = tiles.slice(i, i + 2);
        const batchRes = await Promise.all(
          batch.map((dataUrl) =>
            recognizeSingleImageTile({
              dataUrl,
              targetModel,
              providerId,
              protocol,
              endpoint,
              headers,
              prompt,
            })
          )
        );
        for (const r of batchRes) {
          if (r.httpError) {
            fatalHttpErr = r.message;
          } else if (r.ok && r.items.length > 0) {
            tileResults.push(r.items);
          } else if (!r.ok && !r.emptyArray) {
            errors.push(`[${targetModel}] ${r.message}`);
          }
        }
        // 若第一批即因模型不支持看图/404/400 报错，立即切换下一个候选视觉模型
        if (fatalHttpErr) break;
      }

      if (fatalHttpErr) {
        errors.push(fatalHttpErr);
        continue;
      }

      const merged = mergeOcrHoldingItems(tileResults);
      if (merged.length > 0) {
        return {
          ok: true,
          items: merged,
          modelUsed: targetModel,
          message: `已通过 ${targetModel} 成功识别 ${merged.length} 只基金${
            tiles.length > 1 ? `（长图 ${tiles.length} 段高清拼接）` : ''
          }`,
        };
      }

      errors.push(`[${targetModel}] 未从图片中提取到持仓数据`);
    } catch (err) {
      errors.push(`[${targetModel}] 请求异常: ${err.message}`);
    }
  }

  const lastReason = errors[0] || '未能识别出基金持仓';
  return {
    ok: false,
    items: [],
    message: `识图未成功（已自动尝试 ${candidateModels.slice(0, 3).join(' → ')}）：${lastReason}`,
  };
}

/**
 * 识别交易记录 / 加减仓 / 定投截图（支持多笔交易提取 + 长图切片去重 + 三元交叉验算）
 */
export async function recognizeTradeRecordsImage(imageInput, overrideConfig = null) {
  const { apiKey, baseUrl, model, visionModel, protocol, providerId } = getAIConfig(overrideConfig);
  if (!apiKey || apiKey === 'sk-your-deepseek-api-key-here') {
    return { ok: false, items: [], message: '请先在设置中配置支持视觉识图的 API Key' };
  }

  const tiles = Array.isArray(imageInput)
    ? imageInput.filter(Boolean)
    : imageInput
      ? [imageInput]
      : [];
  if (tiles.length === 0) {
    return { ok: false, items: [], message: '未检测到有效图片数据' };
  }

  const storeState = useSettingsStore.getState();
  const cachedModels = storeState.providerModels?.[providerId] || [];
  const candidateModels = resolveVisionModelChain({
    providerId,
    model,
    visionModel,
    cachedModels,
  });

  if (candidateModels.length === 0) {
    return { ok: false, items: [], message: '请先在设置中选择可用的视觉识图模型' };
  }

  const prompt = `你是中国公募基金交易流水截图识别专家。请从这张支付宝/天天基金/理财通的「交易记录/买入卖出详情/加减仓列表」截图中提取所有交易操作，严格只返回 JSON 数组（不要解释文字）：
[{"name":"基金名称","code":"6位代码(无则留空)","type":"buy 或 sell 或 dca","amount":金额数字(无则0),"shares":确认份额数字(无则0),"nav":确认净值数字(无则0),"fee":手续费数字(无则0),"date":"YYYY-MM-DD(无则留空)","note":"简短备注"}]
严格规则：
1. 买入/申购/加仓填 "buy"；定投填 "dca"；卖出/赎回/减仓填 "sell"；基金转换请拆成转出基金一条 "sell" 和转入基金一条 "buy"；
2. 金额、份额、净值、手续费均输出纯数字（不含逗号、¥、元、份）；
3. 忽略撤单、失败订单、广告条与汇总行；若切片内无有效交易记录请返回 []。`;

  const endpoint = resolveChatEndpoint(baseUrl, protocol);
  const headers = buildAuthHeaders(apiKey, protocol, !Capacitor.isNativePlatform());
  const errors = [];

  for (const targetModel of candidateModels.slice(0, 3)) {
    try {
      const tileResults = [];
      let fatalHttpErr = null;
      for (let i = 0; i < tiles.length; i += 2) {
        const batch = tiles.slice(i, i + 2);
        const batchRes = await Promise.all(
          batch.map((dataUrl) =>
            recognizeSingleImageTile({
              dataUrl,
              targetModel,
              providerId,
              protocol,
              endpoint,
              headers,
              prompt,
              parser: parseOcrTradeRecordsResponse,
            })
          )
        );
        for (const r of batchRes) {
          if (r.httpError) fatalHttpErr = r.message;
          else if (r.ok && r.items.length > 0) tileResults.push(r.items);
          else if (!r.ok && !r.emptyArray) errors.push(`[${targetModel}] ${r.message}`);
        }
        if (fatalHttpErr) break;
      }

      if (fatalHttpErr) {
        errors.push(fatalHttpErr);
        continue;
      }

      const merged = mergeOcrTradeRecords(tileResults);
      if (merged.length > 0) {
        return {
          ok: true,
          items: merged,
          modelUsed: targetModel,
          message: `已通过 ${targetModel} 识别出 ${merged.length} 笔加减仓流水`,
        };
      }
      errors.push(`[${targetModel}] 未从截图中提取到加减仓记录`);
    } catch (err) {
      errors.push(`[${targetModel}] 请求异常: ${err.message}`);
    }
  }

  return {
    ok: false,
    items: [],
    message: `识图未成功：${errors[0] || '请确认截图包含清晰的买入/卖出/定投记录'}`,
  };
}

function parseLLMJson(text) {
  const cleaned = stripThinkBlocks(text);
  if (!cleaned) return null;
  try {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    return JSON.parse(jsonMatch[0]);
  } catch (err) {
    console.error('[parseLLMJson] 解析失败:', err.message);
    return null;
  }
}

// ============================================================
// 1. 综合诊断 — fetchMarketDiagnosis
// ============================================================

const DIAGNOSIS_SYSTEM_PROMPT = `你是一位专业的中国公募基金投资分析师。你需要根据提供的基金数据、大盘指数信息以及用户当前启用的投资策略纪律，对该基金今日的走势做出综合诊断分析。

请严格按照以下 JSON 格式返回（不要包含任何其他文本，只返回纯 JSON）：
{
  "trend": "上升通道|下跌趋势|横盘震荡|强势上涨|底部反弹",
  "trendIcon": "📈|📉|➡️|🚀|🔄",
  "trendColor": "rise|fall|neutral",
  "diagnosis": "对当前基金走势的综合诊断分析，结合大盘走向和基金近期表现，200字以内",
  "confidence": 50到95之间的整数
}`;

export async function fetchMarketDiagnosis(fund, marketIndices = [], recentHistory = []) {
  if (!fund) return null;

  if (isLLMConfigured()) {
    const indicesText = (marketIndices.length > 0 ? marketIndices : MARKET_INDICES)
      .map((idx) => `${idx.name}: ${idx.value} (${idx.changePercent >= 0 ? '+' : ''}${idx.changePercent}%)`)
      .join('\n');

    const historyText =
      recentHistory.length > 0
        ? recentHistory
            .slice(-10)
            .map((h) => `${h.date}: 净值${h.nav} 涨跌${h.dailyChange >= 0 ? '+' : ''}${h.dailyChange}%`)
            .join('\n')
        : '暂无历史数据';

    const strategyBlock = useStrategyStore.getState().buildPromptBlock();

    const userPrompt = `请对以下基金进行综合诊断分析：

【基金信息】
基金名称：${fund.name}
基金代码：${fund.code}
基金类型：${fund.type || '未知'}
最新净值：${fund.nav}
今日涨跌幅：${fund.dailyChange >= 0 ? '+' : ''}${fund.dailyChange}%
净值日期：${fund.navDate || '今日'}

【今日大盘指数】
${indicesText}

【近期历史净值（最近10个交易日）】
${historyText}

【用户已启用的投资策略纪律】
${strategyBlock}

请结合大盘走势和该基金近期表现，给出综合诊断。`;

    const llmResponse = await callLLM(DIAGNOSIS_SYSTEM_PROMPT, userPrompt);
    const parsed = parseLLMJson(llmResponse);

    if (parsed && parsed.trend && parsed.diagnosis) {
      return {
        trend: parsed.trend,
        trendIcon: parsed.trendIcon || '📊',
        trendColor: parsed.trendColor || 'neutral',
        diagnosis: parsed.diagnosis,
        confidence: Math.min(95, Math.max(50, parseInt(parsed.confidence, 10) || 65)),
        isAI: true,
        updatedAt: new Date().toLocaleString('zh-CN'),
      };
    }
  }

  const mockFund = FUND_DATABASE[fund.code] || fund;
  const mockStrategy = getStrategyForFund(mockFund, 0);
  return {
    trend: mockStrategy.trend,
    trendIcon: mockStrategy.trendIcon,
    trendColor: mockStrategy.trendColor,
    diagnosis: mockStrategy.diagnosis,
    confidence: mockStrategy.confidence,
    isAI: false,
    updatedAt: new Date().toLocaleString('zh-CN'),
  };
}

// ============================================================
// 2. 纪律与风控分析 — fetchOperationAdvice
// ============================================================

const ADVICE_SYSTEM_PROMPT = `你是一位冷静、客观的中国公募基金持仓复盘与风控分析助手。你需要根据基金走势数据、用户的个人持仓和交易记录、以及用户启用的自定义策略纪律，给出客观的状态评估与风险/纪律提示（仅供学习与个人复盘参考，不构成任何投资建议或买卖指令）。

重要规则提示：中国场外公募基金通常遵循 T+1 确认规则，每日 15:00 前提交的申购/赎回单按当日净值确认；持有不满 7 自然日赎回通常会收取 1.50% 惩罚性赎回费。

请严格按照以下 JSON 格式返回（不要包含任何其他文本，只返回纯 JSON）：
{
  "suggestion": "低位观察|持有观察|观望等待|止盈提醒|止损提醒",
  "suggestionDetail": "基于公开走势与用户设定阈值的客观状态分析与风险提示，不输出强制买卖指令，250字以内",
  "riskLevel": "低|中|高",
  "confidence": 50到95之间的整数
}`;

export async function fetchOperationAdvice(
  fund,
  position = null,
  transactions = [],
  marketIndices = [],
  recentHistory = []
) {
  if (!fund) return null;

  const hasPosition = position && position.totalShares > 0;
  const costPrice = position?.costPrice || 0;
  const profitRate = costPrice > 0 ? ((fund.nav - costPrice) / costPrice) * 100 : 0;

  if (isLLMConfigured()) {
    const indicesText = (marketIndices.length > 0 ? marketIndices : MARKET_INDICES)
      .map((idx) => `${idx.name}: ${idx.value} (${idx.changePercent >= 0 ? '+' : ''}${idx.changePercent}%)`)
      .join('\n');

    const historyText =
      recentHistory.length > 0
        ? recentHistory
            .slice(-10)
            .map((h) => `${h.date}: 净值${h.nav} 涨跌${h.dailyChange >= 0 ? '+' : ''}${h.dailyChange}%`)
            .join('\n')
        : '暂无历史数据';

    let positionText = '用户当前无持仓';
    if (hasPosition) {
      positionText = `持有份额：${position.totalShares.toFixed(2)} 份
持仓成本价：${costPrice.toFixed(4)}
当前市值：¥${position.currentValue.toFixed(2)}
持有收益：¥${position.holdingProfit.toFixed(2)} (${profitRate >= 0 ? '+' : ''}${profitRate.toFixed(2)}%)
总投入本金：¥${position.totalInvested.toFixed(2)}
已实现收益：¥${(position.realizedProfit || 0).toFixed(2)}`;
    }

    const recentTxs = transactions
      .filter((tx) => tx.fundCode === fund.code)
      .sort((a, b) => new Date(b.orderTime) - new Date(a.orderTime))
      .slice(0, 5);

    const tradeText =
      recentTxs.length > 0
        ? recentTxs
            .map((tx) => {
              const date = new Date(tx.orderTime).toLocaleDateString('zh-CN');
              return tx.type === 'buy'
                ? `${date} 买入 ¥${tx.amount} → ${tx.shares}份 @净值${tx.nav}`
                : `${date} 卖出 ${tx.shares}份 @净值${tx.nav} → 到账¥${tx.netAmount}`;
            })
            .join('\n')
        : '暂无交易记录';

    const now = new Date();
    const hour = now.getHours();
    const isTradingTime = hour < 15 && now.getDay() > 0 && now.getDay() < 6;
    const settings = useSettingsStore.getState();
    const takeProfit = Number.isFinite(Number(settings.takeProfit))
      ? Number(settings.takeProfit)
      : ALERT_THRESHOLDS.takeProfit;
    const stopLoss = Number.isFinite(Number(settings.stopLoss))
      ? Number(settings.stopLoss)
      : ALERT_THRESHOLDS.stopLoss;
    const strategyBlock = useStrategyStore.getState().buildPromptBlock();

    const userPrompt = `请根据以下信息，给出客观的持仓状态复盘与风控提示（不构成投资建议）：

【基金信息】
基金名称：${fund.name}
基金代码：${fund.code}
最新净值：${fund.nav}
今日涨跌幅：${fund.dailyChange >= 0 ? '+' : ''}${fund.dailyChange}%

【大盘指数】
${indicesText}

【近期净值走势】
${historyText}

【我的持仓情况】
${positionText}

【最近交易记录】
${tradeText}

【用户启用的策略纪律】
${strategyBlock}

【时间与风控阈值】
当前时间：${now.toLocaleString('zh-CN')}
${isTradingTime ? '当前处于交易时间内（15:00前），操作可今日提交' : '当前已过交易时间（15:00后），操作将于下一个交易日处理'}
止盈线：+${takeProfit}%，止损线：${stopLoss}%`;

    const llmResponse = await callLLM(ADVICE_SYSTEM_PROMPT, userPrompt);
    const parsed = parseLLMJson(llmResponse);

    if (parsed && parsed.suggestion && parsed.suggestionDetail) {
      return {
        suggestion: parsed.suggestion,
        suggestionDetail: parsed.suggestionDetail,
        riskLevel: parsed.riskLevel || '中',
        confidence: Math.min(95, Math.max(50, parseInt(parsed.confidence, 10) || 60)),
        isAI: true,
        updatedAt: new Date().toLocaleString('zh-CN'),
      };
    }
  }

  const mockFund = FUND_DATABASE[fund.code] || fund;
  const mockStrategy = getStrategyForFund(mockFund, costPrice);
  return {
    suggestion: mockStrategy.suggestion,
    suggestionDetail: mockStrategy.suggestionDetail,
    riskLevel: '中',
    confidence: mockStrategy.confidence,
    isAI: false,
    updatedAt: new Date().toLocaleString('zh-CN'),
  };
}

// ============================================================
// 3. 止盈止损提醒 — calcStopAlert（纯本地计算）
// ============================================================

export function calcStopAlert(profitRate, costPrice = 0) {
  const settings = useSettingsStore.getState();
  const thresholds = {
    takeProfit:
      Number.isFinite(Number(settings.takeProfit)) && Number(settings.takeProfit) > 0
        ? Number(settings.takeProfit)
        : ALERT_THRESHOLDS.takeProfit,
    stopLoss:
      Number.isFinite(Number(settings.stopLoss)) && Number(settings.stopLoss) < 0
        ? Number(settings.stopLoss)
        : ALERT_THRESHOLDS.stopLoss,
  };
  let level = 'normal';
  let message = '收益率在安全范围内，继续持有观察。';

  if (costPrice <= 0) {
    return {
      level: 'no-position',
      message: '暂无持仓，无需止盈止损监控。',
      thresholds,
      profitRate: 0,
      progressPercent: 50,
    };
  }

  if (profitRate >= thresholds.takeProfit * 1.5) {
    level = 'take-profit';
    message = `当前收益率 ${profitRate.toFixed(2)}%，已明显超过你设定的止盈提醒线（+${thresholds.takeProfit}%），请注意高位回撤风险并按个人纪律评估。`;
  } else if (profitRate >= thresholds.takeProfit) {
    level = 'take-profit';
    message = `当前收益率 ${profitRate.toFixed(2)}%，已触及你设定的止盈提醒线（+${thresholds.takeProfit}%），可结合个人目标复盘仓位与回撤控制。`;
  } else if (profitRate >= thresholds.takeProfit * 0.7) {
    level = 'warning';
    message = `当前收益率 ${profitRate.toFixed(2)}%，正在接近你设定的止盈提醒线（+${thresholds.takeProfit}%），可提前核对个人止盈纪律。`;
  } else if (profitRate <= thresholds.stopLoss * 1.5) {
    level = 'stop-loss';
    message = `当前亏损 ${profitRate.toFixed(2)}%，已明显低于你设定的止损提醒线（${thresholds.stopLoss}%），请重点评估风险敞口与个人风控边界。`;
  } else if (profitRate <= thresholds.stopLoss) {
    level = 'stop-loss';
    message = `当前亏损 ${profitRate.toFixed(2)}%，已触及你设定的止损提醒线（${thresholds.stopLoss}%），请审慎复核持仓逻辑与风险承受范围。`;
  } else if (profitRate <= thresholds.stopLoss * 0.7) {
    level = 'warning';
    message = `当前亏损 ${profitRate.toFixed(2)}%，正在接近你设定的止损提醒线（${thresholds.stopLoss}%），请密切关注波动并核对风控阈值。`;
  } else if (profitRate >= 0) {
    message = `当前盈利 ${profitRate.toFixed(2)}%，位于你设定的阈值区间内。`;
  } else {
    message = `当前亏损 ${profitRate.toFixed(2)}%，位于你设定的阈值区间内，可持续观察波动变化。`;
  }

  const range = thresholds.takeProfit - thresholds.stopLoss;
  const progressPercent = Math.max(
    0,
    Math.min(100, ((profitRate - thresholds.stopLoss) / range) * 100)
  );

  return {
    level,
    message,
    thresholds,
    profitRate: parseFloat(profitRate.toFixed(2)),
    progressPercent: parseFloat(progressPercent.toFixed(1)),
  };
}

// ============================================================
// 大盘指数获取
// ============================================================

export async function fetchMarketOverview() {
  try {
    const url = 'https://qt.gtimg.cn/q=s_sh000001,s_sz399001,s_sz399300,s_sz399006';
    const text = await httpGetText(url);
    const lines = text.split(';').filter((line) => line.includes('='));

    const codes = ['sh000001', 'sz399001', 'sz399300', 'sz399006'];
    const names = ['上证指数', '深证成指', '沪深300', '创业板指'];
    const mappedIndices = lines
      .map((line, index) => {
        const match = line.match(/"(.*?)"/);
        if (match && match[1]) {
          const parts = match[1].split('~');
          if (parts.length >= 6) {
            return {
              code: codes[index] || parts[2] || `idx-${index}`,
              name: names[index] || parts[1],
              value: parseFloat(parts[3]) || 0,
              change: parseFloat(parts[4]) || 0,
              changePercent: parseFloat(parts[5]) || 0,
            };
          }
        }
        return null;
      })
      .filter(Boolean);

    if (mappedIndices.length > 0) {
      return mappedIndices;
    }
  } catch (e) {
    console.warn('[aiService] 获取真实大盘指数失败，回退到 Mock 数据', e);
  }

  return MARKET_INDICES.map((index) => ({ ...index }));
}
