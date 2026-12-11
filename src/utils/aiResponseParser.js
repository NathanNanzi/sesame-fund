/**
 * aiResponseParser — AI 请求参数清洗与多模态/推理模型返回解析工具（纯函数，0 运行时依赖）
 *
 * 解决真机高频痛点：
 *   1. 手机粘贴/输入法自动加空格导致的 Invalid host（如 "https:// api. minimaxi.com/v1"）
 *   2. 推理模型（DeepSeek-V4 Pro / R1 / MiniMax-M2.5 / OpenAI o3）输出 reasoning_content 或 <think> 标签
 *   3. 识图 JSON 中千分位逗号/人民币符号（如 "¥318,156.85"、"+2,212.73"）被 parseFloat 截断或判 NaN
 */

const ZERO_WIDTH_AND_SPACE_RE = /[\s\u00A0\u200B-\u200D\uFEFF\u3000]+/g;
const REASONING_MODEL_HINT_RE = /(reasoner|r1|v4-pro|^o[134](?:-|$)|qwq|qvq|thinking|minimax-m[24])/i;

/**
 * 清洗 API Base URL：去除全部空白/零宽字符、修复中文全角冒号/句点、补齐 https:// 协议头
 */
export function sanitizeBaseUrl(rawUrl = '') {
  let clean = String(rawUrl || '')
    .replace(ZERO_WIDTH_AND_SPACE_RE, '')
    .replace(/：/g, ':')
    .replace(/。/g, '.')
    .replace(/／/g, '/');

  if (!clean) return '';

  // 修复缺少冒号或斜杠的常见粘贴错误（如 https// 或 http//）
  clean = clean.replace(/^(https?)\/\//i, '$1://');

  if (!/^https?:\/\//i.test(clean) && !clean.startsWith('/')) {
    clean = `https://${clean}`;
  }

  return clean.replace(/\/+$/, '');
}

/**
 * 清洗 API Key：去除首尾与内部误粘贴空格、换行与不可见零宽字符
 */
export function sanitizeApiKey(rawKey = '') {
  return String(rawKey || '').replace(ZERO_WIDTH_AND_SPACE_RE, '');
}

/**
 * 判断是否为需要更大思考 Token 预算且不建议强制 temperature: 0 的推理模型
 */
export function isReasoningModel(modelId = '') {
  return REASONING_MODEL_HINT_RE.test(String(modelId || '').trim());
}

/**
 * 剥离模型正文中可能夹带的 <think>...</think> 思考块
 */
export function stripThinkBlocks(text = '') {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

/**
 * 解析包含千分位逗号、货币符号、正负号的金额数字（如 "¥318,156.85" -> 318156.85）
 */
export function parseMoneyNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw ?? '')
    .replace(/[¥￥元,\s]/g, '')
    .replace(/^\+/, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim();
  if (!str) return 0;
  const num = parseFloat(str);
  return Number.isFinite(num) ? num : 0;
}

/**
 * 从 OpenAI 兼容或 Anthropic 协议响应中提取正文与思考内容
 */
export function extractAssistantPayload(data, protocol = 'openai') {
  if (protocol === 'anthropic') {
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const content = blocks
      .filter((b) => b?.type === 'text')
      .map((b) => b.text || '')
      .join('');
    const reasoning = blocks
      .filter((b) => b?.type === 'thinking')
      .map((b) => b.thinking || '')
      .join('');
    return { content, reasoning };
  }

  const msg = data?.choices?.[0]?.message || {};
  let content = '';
  if (typeof msg.content === 'string') {
    content = msg.content;
  } else if (Array.isArray(msg.content)) {
    content = msg.content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('');
  }
  const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
  return { content, reasoning };
}

function tryParseJsonCandidate(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    // 尝试修复尾逗号等轻微格式问题
    try {
      const fixed = str.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(fixed);
    } catch {
      return null;
    }
  }
}

function unwrapHoldingsArray(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    for (const key of ['items', 'holdings', 'funds', 'positions', 'data', 'list', 'result']) {
      if (Array.isArray(parsed[key])) return parsed[key];
    }
  }
  return null;
}

/**
 * 解析持仓截图识别的模型回复（容忍 <think>、代码块、对象包装、千分位逗号、字段别名）
 */
export function parseOcrHoldingsResponse(rawContent = '', reasoningContent = '') {
  const cleanedText = stripThinkBlocks(rawContent);
  const candidates = [];

  if (cleanedText) {
    // 1. 优先提取 ```json ... ``` 或 ``` ... ``` 代码块
    const fenceMatches = cleanedText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
    for (const m of fenceMatches) {
      if (m[1]) candidates.push(m[1].trim());
    }
    candidates.push(cleanedText);
    const arrMatch = cleanedText.match(/\[[\s\S]*\]/);
    if (arrMatch) candidates.push(arrMatch[0]);
    const objMatch = cleanedText.match(/\{[\s\S]*\}/);
    if (objMatch) candidates.push(objMatch[0]);
  }

  // 若正文为空但思考流里给出了 JSON 数组，作为最后兜底尝试提取
  if (!cleanedText && reasoningContent) {
    const rArr = String(reasoningContent).match(/\[[\s\S]*\]/);
    if (rArr) candidates.push(rArr[0]);
  }

  let rawArray = null;
  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand);
    const arr = unwrapHoldingsArray(parsed);
    if (arr) {
      rawArray = arr;
      break;
    }
  }

  if (!rawArray) {
    if (!cleanedText && reasoningContent) {
      return {
        ok: false,
        items: [],
        message: '模型思考耗时较长未输出最终结果，请重试或换更轻量的视觉模型',
      };
    }
    const snippet = cleanedText.slice(0, 60).replace(/\s+/g, ' ');
    return {
      ok: false,
      items: [],
      message: snippet
        ? `模型未返回标准 JSON 持仓列表（返回摘要：${snippet}${cleanedText.length > 60 ? '...' : ''}）`
        : '模型返回为空，请确认当前所选模型支持图片识别后重试',
    };
  }

  const items = rawArray
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const name = String(
        item.name ?? item.fundName ?? item.fund_name ?? item.title ?? ''
      ).trim();
      const rawCode = String(item.code ?? item.fundCode ?? item.fund_code ?? '');
      const codeMatch = rawCode.match(/\d{6}/);
      const code = codeMatch ? codeMatch[0] : rawCode.replace(/\D/g, '').slice(0, 6);
      const amount = parseMoneyNumber(
        item.amount ?? item.holdingAmount ?? item.marketValue ?? item.value ?? item.money
      );
      const profit = parseMoneyNumber(
        item.profit ?? item.holdingProfit ?? item.totalProfit ?? item.income ?? 0
      );
      return { name, code, amount, profit };
    })
    .filter((item) => item.name && item.amount > 0);

  if (items.length === 0) {
    return {
      ok: false,
      items: [],
      emptyArray: true,
      message: '模型返回空列表（可能当前模型不支持直接看图，或图中未检测到基金持仓行）',
    };
  }

  return {
    ok: true,
    items,
    message: `成功识别 ${items.length} 只基金`,
  };
}

function normalizeFundKey(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/[()（）【】[\]·\s.…\-_]/g, '')
    .slice(0, 12);
}

/**
 * 合并长截屏多个重叠切片的识别结果并智能去重
 * - 若同一基金出现在上下切片的重叠区，优先保留名称更完整、带 6 位代码或有收益数字的记录
 */
export function mergeOcrHoldingItems(listOfItemArrays = []) {
  const merged = [];

  for (const arr of listOfItemArrays) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || !item.name || !(Number(item.amount) > 0)) continue;
      const key = normalizeFundKey(item.name);
      const code = String(item.code || '').trim();
      const amount = Number(item.amount) || 0;

      const existingIdx = merged.findIndex((prev) => {
        if (code && prev.code && code === prev.code) return true;
        const prevKey = normalizeFundKey(prev.name);
        const nameSimilar =
          key &&
          prevKey &&
          (key === prevKey ||
            (key.length >= 4 && prevKey.startsWith(key)) ||
            (prevKey.length >= 4 && key.startsWith(prevKey)));
        if (!nameSimilar) return false;
        // 金额误差在 1% 或 1 元以内视为重叠区同一行
        const diff = Math.abs(prev.amount - amount);
        return diff <= Math.max(1, amount * 0.01);
      });

      if (existingIdx < 0) {
        merged.push({ ...item });
      } else {
        const prev = merged[existingIdx];
        const cleanLen = (s) => String(s || '').replace(/[.…]+$/g, '').trim().length;
        const betterName = cleanLen(item.name) > cleanLen(prev.name) ? item.name : prev.name;
        const betterCode = prev.code || item.code || '';
        const betterProfit =
          Math.abs(Number(prev.profit) || 0) > 0 ? prev.profit : item.profit;
        merged[existingIdx] = {
          ...prev,
          name: betterName,
          code: betterCode,
          profit: betterProfit,
        };
      }
    }
  }

  return merged;
}

function normalizeTradeType(raw = '') {
  const s = String(raw || '').toLowerCase().trim();
  if (/sell|赎回|卖出|减仓|转出/.test(s)) return 'sell';
  if (/convert|转换/.test(s)) return 'convert';
  return 'buy';
}

function normalizeTradeDate(raw = '') {
  const s = String(raw || '').trim();
  const full = s.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (full) {
    return `${full[1]}-${full[2].padStart(2, '0')}-${full[3].padStart(2, '0')}`;
  }
  const md = s.match(/(\d{1,2})[-/.月](\d{1,2})/);
  if (md) {
    const yr = new Date().getFullYear();
    return `${yr}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
  }
  return '';
}

/**
 * 校验单条识图交易记录（三元交叉验算：amount ≈ shares × nav）
 */
export function crossCheckTradeRecord(rec) {
  const amount = Math.abs(parseMoneyNumber(rec?.amount));
  const shares = Math.abs(parseMoneyNumber(rec?.shares));
  const nav = Math.abs(parseMoneyNumber(rec?.nav));
  const fee = Math.abs(parseMoneyNumber(rec?.fee));
  const warnings = [];

  if (amount <= 0 && shares <= 0) {
    warnings.push('缺少金额与份额');
  }
  if (amount > 0 && shares > 0 && nav > 0) {
    const expected = shares * nav;
    const relErr = Math.abs(amount - expected) / Math.max(1, amount);
    // 容忍手续费与四舍五入差异（<= 5%），超过 8% 标黄提醒小数点错位风险
    if (relErr > 0.08) {
      warnings.push(`金额与份额×净值偏差 ${(relErr * 100).toFixed(1)}%，请核对小数点`);
    }
  }
  if (fee > 0 && amount > 0 && fee / amount > 0.03) {
    warnings.push('手续费占比偏高（>3%），请确认是否为 7 天短期惩罚费或识别偏差');
  }

  return {
    ...rec,
    amount,
    shares,
    nav,
    fee,
    hasWarning: warnings.length > 0,
    warnings,
  };
}

/**
 * 解析支付宝/天天基金/理财通「交易记录 / 加减仓 / 定投 / 转换」截图的 AI 识图 JSON
 */
export function parseOcrTradeRecordsResponse(rawContent = '', reasoningContent = '') {
  const cleanedText = stripThinkBlocks(rawContent);
  const candidates = [];

  if (cleanedText) {
    const fenceMatches = cleanedText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
    for (const m of fenceMatches) {
      if (m[1]) candidates.push(m[1].trim());
    }
    candidates.push(cleanedText);
    const arrMatch = cleanedText.match(/\[[\s\S]*\]/);
    if (arrMatch) candidates.push(arrMatch[0]);
    const objMatch = cleanedText.match(/\{[\s\S]*\}/);
    if (objMatch) candidates.push(objMatch[0]);
  }
  if (!cleanedText && reasoningContent) {
    const rArr = String(reasoningContent).match(/\[[\s\S]*\]/);
    if (rArr) candidates.push(rArr[0]);
  }

  let rawArray = null;
  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand);
    if (Array.isArray(parsed)) {
      rawArray = parsed;
      break;
    }
    if (parsed && typeof parsed === 'object') {
      for (const k of ['records', 'trades', 'transactions', 'items', 'list', 'data']) {
        if (Array.isArray(parsed[k])) {
          rawArray = parsed[k];
          break;
        }
      }
      if (rawArray) break;
    }
  }

  if (!Array.isArray(rawArray)) {
    return {
      ok: false,
      items: [],
      message: '模型未返回标准交易记录 JSON，请上传清晰的加减仓/交易记录截图',
    };
  }
  if (rawArray.length === 0) {
    return { ok: true, emptyArray: true, items: [], message: '当前切片无交易记录' };
  }

  const items = rawArray
    .map((it) => {
      const name = String(it?.name || it?.fundName || it?.title || it?.基金名称 || '').trim();
      const rawCode = String(it?.code || it?.fundCode || it?.基金代码 || '').trim();
      const codeMatch = rawCode.match(/\d{6}/) || name.match(/\b(\d{6})\b/);
      const type = normalizeTradeType(it?.type || it?.direction || it?.action || it?.交易类型);
      const isDca = /定投|dca/i.test(String(it?.type || it?.method || it?.note || it?.交易类型 || ''));
      const date = normalizeTradeDate(it?.date || it?.confirmDate || it?.orderTime || it?.日期 || '');
      return crossCheckTradeRecord({
        name,
        code: codeMatch ? codeMatch[0] : '',
        type: type === 'convert' ? 'sell' : type,
        isDca,
        date,
        amount: it?.amount ?? it?.tradeAmount ?? it?.金额 ?? 0,
        shares: it?.shares ?? it?.confirmShares ?? it?.份额 ?? 0,
        nav: it?.nav ?? it?.confirmNav ?? it?.净值 ?? 0,
        fee: it?.fee ?? it?.手续费 ?? 0,
        note: String(it?.note || (isDca ? '定投截图同步' : '')).trim(),
      });
    })
    .filter((it) => (it.name || it.code) && (it.amount > 0 || it.shares > 0));

  return {
    ok: items.length > 0,
    items,
    message: items.length > 0 ? `成功识别 ${items.length} 笔交易流水` : '未提取到有效金额或份额的交易流水',
  };
}

/**
 * 合并长截屏交易记录多切片并去重（名称+方向+日期+金额/份额）
 */
export function mergeOcrTradeRecords(listOfArrays = []) {
  const merged = [];
  for (const arr of listOfArrays) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || (!item.name && !item.code)) continue;
      const key = normalizeFundKey(item.name || item.code);
      const dupIdx = merged.findIndex((prev) => {
        if (prev.type !== item.type) return false;
        if (prev.date && item.date && prev.date !== item.date) return false;
        const sameCode = item.code && prev.code && item.code === prev.code;
        const prevKey = normalizeFundKey(prev.name || prev.code);
        const sameName =
          sameCode ||
          (key && prevKey && (key === prevKey || (key.length >= 4 && (prevKey.startsWith(key) || key.startsWith(prevKey)))));
        if (!sameName) return false;
        const diffAmt = Math.abs((prev.amount || 0) - (item.amount || 0));
        const diffSh = Math.abs((prev.shares || 0) - (item.shares || 0));
        return diffAmt <= Math.max(0.5, (item.amount || 0) * 0.01) && diffSh <= Math.max(0.5, (item.shares || 0) * 0.01);
      });
      if (dupIdx < 0) {
        merged.push({ ...item });
      } else {
        const prev = merged[dupIdx];
        merged[dupIdx] = {
          ...prev,
          name: (item.name || '').length > (prev.name || '').length ? item.name : prev.name,
          code: prev.code || item.code,
          date: prev.date || item.date,
          nav: prev.nav || item.nav,
          shares: prev.shares || item.shares,
          amount: prev.amount || item.amount,
          fee: prev.fee || item.fee,
        };
      }
    }
  }
  return merged;
}
