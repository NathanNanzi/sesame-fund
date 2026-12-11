/**
 * httpClient — 统一 Web 与 Capacitor 原生网络请求层
 * Web 端走浏览器 fetch（开发模式由 Vite proxy 转发 /api/*）
 * 原生 Android 端将 /api/* 代理路径改写为真实上游地址，并由 CapacitorHttp 绕过 WebView CORS 与补充 Referer
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export const NATIVE_PROXY_ROUTES = [
  {
    prefix: '/api/fundsuggest',
    target: 'https://fundsuggest.eastmoney.com',
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/eastmoney',
    target: 'https://api.fund.eastmoney.com',
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/fundgz',
    target: 'https://fundgz.1234567.com.cn',
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/push2his',
    target: 'https://push2his.eastmoney.com',
    headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/push2',
    target: 'https://push2.eastmoney.com',
    headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/pingzhong',
    target: 'https://fund.eastmoney.com',
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/fundf10',
    target: 'https://fundf10.eastmoney.com',
    headers: { Referer: 'https://fundf10.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/fundmob',
    target: 'https://fundmobapi.eastmoney.com',
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/qqrank',
    target: 'https://proxy.finance.qq.com',
    headers: { Referer: 'https://gu.qq.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/qqkline',
    target: 'https://web.ifzq.gtimg.cn',
    headers: { Referer: 'https://gu.qq.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/qqqt',
    target: 'https://qt.gtimg.cn',
    headers: { Referer: 'https://gu.qq.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/emnotice',
    target: 'https://np-anotice-stock.eastmoney.com',
    headers: { Referer: 'https://data.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/emfast',
    target: 'https://np-weblist.eastmoney.com',
    headers: { Referer: 'https://kuaixun.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/sinazhibo',
    target: 'https://zhibo.sina.com.cn',
    headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/gbapi',
    target: 'https://gbapi.eastmoney.com',
    headers: { Referer: 'https://guba.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/guba',
    target: 'https://guba.eastmoney.com',
    headers: { Referer: 'https://guba.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
  {
    prefix: '/api/emsearch',
    target: 'https://searchapi.eastmoney.com',
    headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': MOBILE_UA },
  },
];

export function resolveNativeRequest(url, extraHeaders = {}) {
  for (const route of NATIVE_PROXY_ROUTES) {
    if (url.startsWith(route.prefix)) {
      return {
        url: `${route.target}${url.slice(route.prefix.length)}`,
        headers: { ...route.headers, ...extraHeaders },
      };
    }
  }
  return {
    url,
    headers: { ...extraHeaders },
  };
}

function safeJsonParse(text) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function decodeBase64ToBytes(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  return new Uint8Array(0);
}

/**
 * 将 iOS CapacitorHttp (responseType: 'arraybuffer') 返回的 Base64 原始字节无损解码为文本
 * 解决 iOS 原生 String(data:encoding:.utf8) 遇到 GBK（如腾讯 qt.gtimg.cn）返回 nil 的问题
 */
export function decodeNativeBytesToText(base64Data, contentType = '') {
  if (typeof base64Data !== 'string') {
    return base64Data == null ? '' : JSON.stringify(base64Data);
  }
  const bytes = decodeBase64ToBytes(base64Data);
  if (bytes.length === 0) return '';

  const ct = String(contentType || '').toLowerCase();
  const isGbHint = /charset\s*=\s*(gbk|gb2312|gb18030)/i.test(ct);

  if (typeof TextDecoder === 'function') {
    if (isGbHint) {
      try {
        return new TextDecoder('gb18030').decode(bytes);
      } catch {}
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        return new TextDecoder('gb18030').decode(bytes);
      } catch {
        return new TextDecoder('utf-8').decode(bytes);
      }
    }
  }

  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('utf8');
  }
  return '';
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === target) {
      return Array.isArray(v) ? v.join('; ') : String(v ?? '');
    }
  }
  return '';
}

export async function httpGetText(url, headers = {}) {
  if (Capacitor.isNativePlatform()) {
    const resolved = resolveNativeRequest(url, headers);
    const isIos = Capacitor.getPlatform?.() === 'ios';
    const res = await CapacitorHttp.request({
      url: resolved.url,
      method: 'GET',
      headers: resolved.headers,
      // iOS 走 arraybuffer 获取原始字节再按 UTF-8 / GB18030 智能解码，避免 GBK 响应被 Swift 丢弃为 nil
      responseType: isIos ? 'arraybuffer' : 'text',
      connectTimeout: 15000,
      readTimeout: 25000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    if (isIos) {
      const ct = getHeaderCaseInsensitive(res.headers, 'content-type');
      // 若上游声明 application/json，iOS CapacitorHttp 会先解析成对象，直接序列化回文本
      if (res.data && typeof res.data !== 'string') {
        return JSON.stringify(res.data);
      }
      return decodeNativeBytesToText(res.data, ct);
    }
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}

export async function httpGetJson(url, headers = {}) {
  if (Capacitor.isNativePlatform()) {
    const resolved = resolveNativeRequest(url, headers);
    const res = await CapacitorHttp.request({
      url: resolved.url,
      method: 'GET',
      headers: resolved.headers,
      connectTimeout: 15000,
      readTimeout: 25000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    if (typeof res.data === 'string') {
      const parsed = safeJsonParse(res.data);
      if (parsed === null) throw new Error('Invalid JSON response');
      return parsed;
    }
    return res.data;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function httpGetJsonResult(url, headers = {}) {
  if (Capacitor.isNativePlatform()) {
    const resolved = resolveNativeRequest(url, headers);
    const res = await CapacitorHttp.request({
      url: resolved.url,
      method: 'GET',
      headers: resolved.headers,
      connectTimeout: 15000,
      readTimeout: 25000,
    });
    const parsed = typeof res.data === 'string' ? safeJsonParse(res.data) : res.data;
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      data: parsed,
      text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''),
    };
  }

  const res = await fetch(url, { headers });
  const text = await res.text();
  const data = safeJsonParse(text);
  return {
    ok: res.ok,
    status: res.status,
    data,
    text,
  };
}

function raceWithTimeoutAndSignal(promise, timeoutMs = 45000, signal = null) {
  if (signal?.aborted) {
    const abortErr = new Error('请求已取消');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const abortErr = new Error('请求已取消');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        const timeoutErr = new Error(`请求超时（>${Math.round(timeoutMs / 1000)}秒）`);
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    }
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function httpPostJson(url, body, headers = {}, options = {}) {
  const { timeoutMs = 48000, signal = null } = options || {};

  if (Capacitor.isNativePlatform()) {
    const resolved = resolveNativeRequest(url, {
      'Content-Type': 'application/json',
      ...headers,
    });
    const res = await raceWithTimeoutAndSignal(
      CapacitorHttp.request({
        url: resolved.url,
        method: 'POST',
        headers: resolved.headers,
        data: body,
        connectTimeout: Math.min(20000, timeoutMs),
        readTimeout: timeoutMs,
      }),
      timeoutMs + 2000,
      signal
    );
    const parsed = typeof res.data === 'string' ? safeJsonParse(res.data) : res.data;
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      data: parsed,
      text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''),
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('请求已取消');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const text = await res.text();
    const data = safeJsonParse(text);
    return {
      ok: res.ok,
      status: res.status,
      data,
      text,
    };
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`请求超时（>${Math.round(timeoutMs / 1000)}秒）`);
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}
