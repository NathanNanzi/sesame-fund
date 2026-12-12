/**
 * nativeKeystore — Android Keystore 硬件背书的 JS 侧封装
 *
 * 目标：让「保管密钥的密钥」不再以原始字节躺在 IndexedDB 里。
 * 原生侧（SesameKeystorePlugin）用 AndroidKeyStore 生成的 AES-256 密钥做包裹，
 * 私钥材料由 TEE / StrongBox 持有，JS 永远读不到它的字节。
 *
 * 平台差异照实说：
 *   - Android 原生：走硬件（StrongBox 优先，回退 TEE）
 *   - Web / iOS：没有这个能力，回落到原来的 IndexedDB 方案（行为不变）
 *
 * 所有函数在不可用时返回 null / 抛错由调用方兜住，绝不阻塞启动。
 */

import { Capacitor } from '@capacitor/core';

export const KEYSTORE_PLUGIN = 'SesameKeystore';
/** 被硬件加密后的包装密钥存放处（与密文、配置分属不同 key） */
export const WRAPPED_KEY_STORAGE_KEY = 'yangji-vault-wrapped-key-v1';
/** 硬件背书等级：strongbox / tee / software / unavailable */
export const KEYSTORE_LEVEL_STORAGE_KEY = 'yangji-keyvault-hardware';

let availabilityPromise = null;
let injectedPlugin = null;

/** 测试专用：注入一个假的 Keystore 插件，绕过 Capacitor 桥 */
export function __setKeystorePluginForTesting(api) {
  injectedPlugin = api;
  availabilityPromise = null;
}

function plugin() {
  if (injectedPlugin) return injectedPlugin;
  try {
    if (!Capacitor?.isNativePlatform?.()) return null;
    if (!Capacitor?.isPluginAvailable?.(KEYSTORE_PLUGIN)) return null;
    const api = Capacitor.Plugins?.[KEYSTORE_PLUGIN];
    return api && typeof api.encrypt === 'function' ? api : null;
  } catch {
    return null;
  }
}

function markLevel(level) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(KEYSTORE_LEVEL_STORAGE_KEY, level);
    }
  } catch {
    // ignore
  }
}

export function readKeystoreLevel() {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(KEYSTORE_LEVEL_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

/**
 * 当前设备是否具备硬件背书能力（结果缓存，避免每次读写都跨桥调用）。
 * @returns {Promise<boolean>}
 */
export function isNativeKeystoreAvailable() {
  if (availabilityPromise) return availabilityPromise;
  availabilityPromise = (async () => {
    const api = plugin();
    if (!api || typeof api.status !== 'function') {
      markLevel('unavailable');
      return false;
    }
    try {
      const res = await api.status();
      const level = res?.level || 'unavailable';
      markLevel(level);
      return Boolean(res?.available);
    } catch {
      markLevel('unavailable');
      return false;
    }
  })();
  return availabilityPromise;
}

/** 测试用：清掉可用性缓存 */
export function __resetKeystoreProbe() {
  availabilityPromise = null;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  if (typeof btoa === 'function') return btoa(bin);
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** 用硬件密钥加密一段字节，返回 base64 密文；不可用或失败返回 null */
export async function nativeEncrypt(bytes) {
  const api = plugin();
  if (!api) return null;
  try {
    const res = await api.encrypt({ data: bytesToBase64(bytes) });
    if (res?.level) markLevel(res.level);
    return typeof res?.data === 'string' ? res.data : null;
  } catch {
    return null;
  }
}

/** 用硬件密钥解密；不可用或失败返回 null（由上层走「重新填写」） */
export async function nativeDecrypt(wrappedBase64) {
  const api = plugin();
  if (!api) return null;
  try {
    const res = await api.decrypt({ data: wrappedBase64 });
    if (res?.level) markLevel(res.level);
    if (typeof res?.data !== 'string') return null;
    return base64ToBytes(res.data);
  } catch {
    return null;
  }
}

/** 清空硬件密钥（显式「彻底清除本机密钥」时调用） */
export async function nativeReset() {
  const api = plugin();
  if (!api || typeof api.reset !== 'function') return false;
  try {
    await api.reset();
    markLevel('unavailable');
    return true;
  } catch {
    return false;
  }
}

export const __TESTING__ = { bytesToBase64, base64ToBytes };
