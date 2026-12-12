/**
 * secureKeyStore — 大模型 API Key 的本地加密保管
 *
 * 威胁模型（诚实说明，不含糊）：
 *   ✅ 防住：localStorage 整体导出 / 备份还原 / DevTools 里一眼看到明文 / 把 localStorage 交给别人排查
 *   ✅ 防住：只拿到 yangji-settings 这份 JSON 时无法还原 Key（密文在另一个存储域、密钥在第三个域）
 *   ✅ 防住：密文被篡改 → 解密失败 → 要求重新填写，而不是把坏数据当 Key 发出去
 *   ❌ 防不住：设备被完全控制、或本 App 同源下执行了恶意脚本（它同样能读 IndexedDB 与内存）
 *
 * 所以这不叫「绝对安全」，叫「把明文从最容易泄露的地方搬走」。真正的硬件背书要靠
 * Android Keystore / iOS Keychain（原生侧），这是已知的下一步，不在本模块假装解决。
 *
 * 三层分离：
 *   1. 密钥（256bit 随机）：IndexedDB —— 不在 localStorage 里
 *   2. 密文（AES-GCM + 每次随机 IV）：localStorage `yangji-secrets-v1`
 *   3. 业务配置（不含任何 Key）：localStorage `yangji-settings`
 */

import {
  WRAPPED_KEY_STORAGE_KEY,
  isNativeKeystoreAvailable,
  nativeDecrypt,
  nativeEncrypt,
} from './nativeKeystore.js';

export const SECRETS_STORAGE_KEY = 'yangji-secrets-v1';
export const VAULT_STATUS_KEY = 'yangji-keyvault-status';
export const IDB_NAME = 'yangji-keyvault';
export const IDB_STORE = 'wrapping-key';
export const WRAPPING_KEY_ID = 'v1';
export const CIPHER_VERSION = 1;

const IV_BYTES = 12;
const TAG_BITS = 128;

// ===== 纯密码学（可注入 subtle，便于在 Node 里测试） =====

function toBase64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  if (typeof btoa === 'function') return btoa(bin);
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(str) {
  if (typeof atob === 'function') {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(str, 'base64'));
}

function getSubtle() {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) return globalThis.crypto.subtle;
  return null;
}

/** 生成一把 256bit 随机原始密钥（不是给人读的口令，只做本地包装密钥） */
export function generateRawKey() {
  const bytes = new Uint8Array(32);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('crypto.getRandomValues unavailable');
  }
  return bytes;
}

async function importAesKey(rawKeyBytes, subtle = getSubtle()) {
  if (!subtle) throw new Error('Web Crypto unavailable');
  return subtle.importKey('raw', rawKeyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * 加密任意可 JSON 序列化的载荷。
 * @returns {Promise<{v:number, iv:string, data:string}>} 可直接 JSON.stringify 落盘的结构
 */
export async function encryptPayload(rawKeyBytes, payload, subtle = getSubtle()) {
  const key = await importAesKey(rawKeyBytes, subtle);
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(payload ?? {}));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv, tagLength: TAG_BITS }, key, encoded);
  return { v: CIPHER_VERSION, iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) };
}

/**
 * 解密。任何异常（密钥不对、密文被篡改、结构非法）都返回 null，
 * 由调用方走「要求用户重新填写」，绝不把坏数据当 Key 用。
 */
export async function decryptPayload(rawKeyBytes, envelope, subtle = getSubtle()) {
  try {
    if (!envelope || typeof envelope !== 'object') return null;
    if (envelope.v !== CIPHER_VERSION) return null;
    if (typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') return null;
    const key = await importAesKey(rawKeyBytes, subtle);
    const iv = fromBase64(envelope.iv);
    const data = fromBase64(envelope.data);
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv, tagLength: TAG_BITS }, key, data);
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// ===== 密钥保管（存储可注入，便于测试） =====

/**
 * @param {{
 *   readWrappingKey: () => Promise<Uint8Array|null>,
 *   writeWrappingKey: (bytes: Uint8Array) => Promise<void>,
 *   readCipher: () => string|null,
 *   writeCipher: (raw: string|null) => void,
 * }} adapter
 */
export function createKeyVault(adapter) {
  let rawKeyPromise = null;
  let cachedSecrets = null;

  /** 只读：拿到已有包装密钥，没有就返回 null（绝不顺手新建） */
  async function readRawKey() {
    if (rawKeyPromise) return rawKeyPromise;
    const existing = await adapter.readWrappingKey();
    if (existing) {
      rawKeyPromise = Promise.resolve(existing);
      return existing;
    }
    return null;
  }

  /** 读或建：首次写入密文时才创建包装密钥 */
  async function readOrCreateRawKey() {
    const existing = await readRawKey();
    if (existing) return existing;
    const fresh = generateRawKey();
    await adapter.writeWrappingKey(fresh);
    rawKeyPromise = Promise.resolve(fresh);
    return fresh;
  }

  return {
    /** 读取已保存的密钥集合；没有则返回空对象（不创建包装密钥） */
    async load() {
      if (cachedSecrets) return cachedSecrets;
      const rawCipher = adapter.readCipher();
      if (!rawCipher) {
        cachedSecrets = {};
        return cachedSecrets;
      }
      const key = await readRawKey();
      if (!key) {
        // 有密文但没有包装密钥：数据不可恢复，交给用户重填
        cachedSecrets = {};
        return cachedSecrets;
      }
      let envelope = null;
      try {
        envelope = JSON.parse(rawCipher);
      } catch {
        envelope = null;
      }
      const plain = await decryptPayload(key, envelope);
      cachedSecrets = plain || {};
      return cachedSecrets;
    },

    /** 覆盖写入；空载荷直接删掉密文，避免留下无用密文 */
    async save(secrets) {
      const payload = secrets && typeof secrets === 'object' ? secrets : {};
      const hasAny = Object.values(payload).some((v) => typeof v === 'string' && v.length > 0);
      if (!hasAny) {
        cachedSecrets = {};
        adapter.writeCipher(null);
        return;
      }
      const key = await readOrCreateRawKey();
      const envelope = await encryptPayload(key, payload);
      cachedSecrets = payload;
      adapter.writeCipher(JSON.stringify(envelope));
    },

    /** 只读缓存（同步），给首屏 bootstrap 之后使用 */
    peek() {
      return cachedSecrets || {};
    },

    /** 测试用 */
    __reset() {
      rawKeyPromise = null;
      cachedSecrets = null;
    },
  };
}

// ===== 浏览器真实适配器（IndexedDB + localStorage） =====

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(key) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // 清理失败不影响主流程
  }
}

function markStatus(status) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VAULT_STATUS_KEY, status);
  } catch {
    // ignore
  }
}

const browserAdapter = {
  readWrappingKey: async () => {
    try {
      const stored = await idbGet(WRAPPING_KEY_ID);
      if (!stored) return null;
      // 兼容存成数组或 Uint8Array 两种形态
      return stored instanceof Uint8Array ? stored : new Uint8Array(stored);
    } catch {
      return null;
    }
  },
  writeWrappingKey: async (bytes) => {
    await idbPut(WRAPPING_KEY_ID, bytes);
  },
  readCipher: () => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(SECRETS_STORAGE_KEY) : null;
    } catch {
      return null;
    }
  },
  writeCipher: (raw) => {
    try {
      if (typeof localStorage === 'undefined') return;
      if (raw === null) localStorage.removeItem(SECRETS_STORAGE_KEY);
      else localStorage.setItem(SECRETS_STORAGE_KEY, raw);
    } catch {
      // ignore
    }
  },
};

/**
 * 混合适配器：有硬件背书就交给 Android Keystore，否则保持原来的 IndexedDB 方案。
 *
 * 旧数据搬迁顺序（和 API Key 搬迁同一条纪律）：**先写新的、验成功，再删旧的**。
 * 顺序反了，一旦原生加密失败，用户唯一的那枚包装密钥就没了。
 */
const hybridAdapter = {
  readWrappingKey: async () => {
    const native = await isNativeKeystoreAvailable();
    if (native) {
      const wrapped =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(WRAPPED_KEY_STORAGE_KEY)
          : null;
      if (wrapped) {
        const bytes = await nativeDecrypt(wrapped);
        if (bytes) return bytes;
        // 硬件侧解不开（换机 / 清过 Keystore）→ 交给上层走「重新填写」
        return null;
      }
      // 升级路径：旧版本把原始密钥存在 IndexedDB，把它搬进硬件后再删掉旧值
      const legacy = await browserAdapter.readWrappingKey();
      if (legacy) {
        const encrypted = await nativeEncrypt(legacy);
        if (encrypted) {
          try {
            localStorage.setItem(WRAPPED_KEY_STORAGE_KEY, encrypted);
            await idbDelete(WRAPPING_KEY_ID);
          } catch {
            // 存储写失败就保持旧路径可用，下一次启动再试
          }
          return legacy;
        }
      }
      return null;
    }
    return browserAdapter.readWrappingKey();
  },

  writeWrappingKey: async (bytes) => {
    const native = await isNativeKeystoreAvailable();
    if (native) {
      const encrypted = await nativeEncrypt(bytes);
      if (encrypted) {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(WRAPPED_KEY_STORAGE_KEY, encrypted);
        }
        // 确认硬件侧已落盘，再清掉明文形态的旧副本
        await idbDelete(WRAPPING_KEY_ID);
        return;
      }
      // 原生加密失败：退回 IndexedDB，宁可降级也不能让用户丢 Key
    }
    await browserAdapter.writeWrappingKey(bytes);
  },

  readCipher: browserAdapter.readCipher,
  writeCipher: browserAdapter.writeCipher,
};

let vaultInstance = null;
let hydrated = false;

export function getKeyVault() {
  if (!vaultInstance) vaultInstance = createKeyVault(hybridAdapter);
  return vaultInstance;
}

/**
 * 首屏 bootstrap 调用一次：把密钥读进内存，之后所有同步代码都能直接拿到明文。
 * 失败不得阻塞启动 —— 降级为空 Key，AI 功能会提示「未配置」，其余功能完全不受影响。
 */
export async function hydrateSecrets() {
  if (hydrated) return getKeyVault().peek();
  try {
    if (!getSubtle()) {
      markStatus('unavailable');
      return {};
    }
    const secrets = await getKeyVault().load();
    markStatus('ready');
    return secrets;
  } catch {
    markStatus('unavailable');
    return {};
  } finally {
    // 无论成功失败都置位：失败时后续 persistSecrets 会照常尝试并自行降级
    hydrated = true;
  }
}


/**
 * 落盘密钥。
 *
 * 关键防呆：**解密完成之前绝不写**。
 * 未 hydrate 时内存里的 apiKey 一律是空字符串，那不代表「用户删了 Key」，只代表「还没读出来」；
 * 此时若照常写入，就会把已有密文删掉 —— 一次启动就把用户的 Key 抹了。
 * 所以 hydrated 之前的调用直接跳过。
 */
export async function persistSecrets(secrets) {
  if (!hydrated) return false;
  try {
    await getKeyVault().save(secrets);
    markStatus('ready');
    return true;
  } catch {
    markStatus('unavailable');
    return false;
  }
}

export function readVaultStatus() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(VAULT_STATUS_KEY) : null;
  } catch {
    return null;
  }
}

/** 从一批配置里挑出需要加密的字段（apiKey 与各厂商独立 Key） */
export function extractSecrets(settings) {
  const out = {};
  if (!settings) return out;
  if (typeof settings.apiKey === 'string' && settings.apiKey) out.apiKey = settings.apiKey;
  const configs = settings.providerConfigs;
  if (configs && typeof configs === 'object') {
    for (const [pid, cfg] of Object.entries(configs)) {
      if (cfg && typeof cfg.apiKey === 'string' && cfg.apiKey) {
        out[`provider:${pid}`] = cfg.apiKey;
      }
    }
  }
  return out;
}

/** 把还原出来的密钥写回配置（不改动其它字段） */
export function applySecrets(settings, secrets) {
  if (!settings) return settings;
  const next = { ...settings };
  const map = secrets || {};
  if (map.apiKey) next.apiKey = map.apiKey;
  if (next.providerConfigs && typeof next.providerConfigs === 'object') {
    const configs = {};
    for (const [pid, cfg] of Object.entries(next.providerConfigs)) {
      const restored = map[`provider:${pid}`];
      configs[pid] = restored && cfg && !cfg.apiKey ? { ...cfg, apiKey: restored } : cfg;
    }
    next.providerConfigs = configs;
  }
  return next;
}

/** 抹掉配置里的明文 Key（落盘前必须调用） */
export function stripSecrets(settings) {
  if (!settings) return settings;
  const next = { ...settings, apiKey: '' };
  if (next.providerConfigs && typeof next.providerConfigs === 'object') {
    const configs = {};
    for (const [pid, cfg] of Object.entries(next.providerConfigs)) {
      configs[pid] = cfg && typeof cfg === 'object' ? { ...cfg, apiKey: '' } : cfg;
    }
    next.providerConfigs = configs;
  }
  return next;
}

export const __TESTING__ = { browserAdapter, hybridAdapter, idbGet, idbPut, idbDelete };
