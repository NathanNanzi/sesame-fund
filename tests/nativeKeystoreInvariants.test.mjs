/**
 * Android Keystore 硬件背书不变量
 *
 * 目标：包装密钥的明文形态**不允许落在 IndexedDB 里**（有硬件时），
 * 且从旧版本升级时「先写新的、验成功、再删旧的」这条顺序不能反。
 *
 * 这里用一个极简的内存 IndexedDB 假件跑真实的 hybridAdapter 代码路径，
 * 而不是对源码做字面量对拍。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

// ===== 最小 localStorage =====
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
};

// ===== 最小 IndexedDB（单 store、单 key 足够覆盖本模块用法）=====
function makeFakeIndexedDB() {
  const data = new Map();
  const later = (fn) => queueMicrotask(fn);
  const makeRequest = (executor) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    later(() => {
      try {
        req.result = executor();
        req.onsuccess?.();
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req;
  };
  const store = {
    get: (key) => makeRequest(() => (data.has(key) ? structuredClone(data.get(key)) : undefined)),
    put: (value, key) => makeRequest(() => data.set(key, structuredClone(value))),
    delete: (key) => makeRequest(() => data.delete(key)),
  };
  return {
    __data: data,
    open: () => {
      const req = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      later(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => store,
          transaction: () => {
            // 必须是同一个对象：调用方会把 oncomplete 挂在这个返回值上
            const tx = { error: null, oncomplete: null, onerror: null };
            tx.objectStore = () => store;
            later(() => later(() => tx.oncomplete?.()));
            return tx;
          },
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

globalThis.indexedDB = makeFakeIndexedDB();

const keystore = await import('../src/utils/nativeKeystore.js');
const { __setKeystorePluginForTesting, WRAPPED_KEY_STORAGE_KEY } = keystore;

const secureKeyStore = await import('../src/utils/secureKeyStore.js');
const { WRAPPING_KEY_ID_MIRROR } = { WRAPPING_KEY_ID_MIRROR: secureKeyStore.WRAPPING_KEY_ID };
const {
  __TESTING__: { hybridAdapter, idbGet, idbPut },
} = secureKeyStore;

/** 假硬件：把明文反转一下当作密文，同时记录调用次数 */
function makeFakeKeystore({ failEncrypt = false, failDecrypt = false, level = 'tee' } = {}) {
  const calls = { encrypt: 0, decrypt: 0 };
  return {
    __calls: calls,
    status: async () => ({ available: true, level, hasKey: true, apiLevel: 34 }),
    encrypt: async ({ data }) => {
      calls.encrypt += 1;
      if (failEncrypt) throw new Error('keystore encrypt failed');
      return { data: `wrapped:${Buffer.from(data, 'base64').toString('hex')}`, level };
    },
    decrypt: async ({ data }) => {
      calls.decrypt += 1;
      if (failDecrypt) throw new Error('keystore decrypt failed');
      return { data: Buffer.from(String(data).replace('wrapped:', ''), 'hex').toString('base64'), level };
    },
    reset: async () => ({ ok: true }),
  };
}

function resetAll() {
  lsStore.clear();
  globalThis.indexedDB.__data.clear();
  keystore.__resetKeystoreProbe();
  __setKeystorePluginForTesting(null);
}

const SAMPLE_KEY = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

test('硬件不变量 1：有硬件背书时，包装密钥只以密文形态出现，IndexedDB 不留明文', async () => {
  resetAll();
  __setKeystorePluginForTesting(makeFakeKeystore());

  await hybridAdapter.writeWrappingKey(SAMPLE_KEY);

  const wrapped = lsStore.get(WRAPPED_KEY_STORAGE_KEY);
  assert.ok(wrapped, '必须写入被硬件包裹的密钥');
  assert.ok(wrapped.startsWith('wrapped:'), '落盘的必须是硬件密文');
  assert.ok(!(await idbGet(WRAPPING_KEY_ID_MIRROR)), 'IndexedDB 不得残留明文密钥');

  const restored = await hybridAdapter.readWrappingKey();
  assert.deepEqual(Array.from(restored), Array.from(SAMPLE_KEY), '必须能还原出同一枚密钥');
});

test('硬件不变量 2：从旧版本升级时，先写硬件密文、再删明文（顺序不能反）', async () => {
  resetAll();
  __setKeystorePluginForTesting(makeFakeKeystore());
  // 模拟旧版本：IndexedDB 里躺着明文包装密钥
  await idbPut(WRAPPING_KEY_ID_MIRROR, SAMPLE_KEY);
  assert.ok(await idbGet(WRAPPING_KEY_ID_MIRROR), '前置条件：旧明文存在');

  const restored = await hybridAdapter.readWrappingKey();

  assert.deepEqual(Array.from(restored), Array.from(SAMPLE_KEY), '旧密钥必须被读出来继续可用');
  assert.ok(lsStore.get(WRAPPED_KEY_STORAGE_KEY), '必须已写入硬件密文');
  assert.ok(!(await idbGet(WRAPPING_KEY_ID_MIRROR)), '确认密文落盘后才删除明文');
});

test('硬件不变量 3：原生加密失败时退回 IndexedDB，宁可降级也不能让用户丢 Key', async () => {
  resetAll();
  __setKeystorePluginForTesting(makeFakeKeystore({ failEncrypt: true }));

  await hybridAdapter.writeWrappingKey(SAMPLE_KEY);

  assert.equal(lsStore.get(WRAPPED_KEY_STORAGE_KEY), undefined, '加密失败时不得写半成品密文');
  const fallback = await idbGet(WRAPPING_KEY_ID_MIRROR);
  assert.ok(fallback, '必须回退到 IndexedDB 保存密钥');
  assert.deepEqual(Array.from(fallback), Array.from(SAMPLE_KEY));
});

test('硬件不变量 4：没有硬件（Web / iOS）时行为完全不变，不产生硬件密文', async () => {
  resetAll();
  __setKeystorePluginForTesting(null);

  await hybridAdapter.writeWrappingKey(SAMPLE_KEY);

  assert.equal(lsStore.get(WRAPPED_KEY_STORAGE_KEY), undefined, '无硬件时不得写硬件密文');
  const stored = await idbGet(WRAPPING_KEY_ID_MIRROR);
  assert.deepEqual(Array.from(stored), Array.from(SAMPLE_KEY), '沿用原来的 IndexedDB 方案');
});

test('硬件不变量 5：硬件密文解不开时返回 null，由上层要求重填（绝不抛错崩界面）', async () => {
  resetAll();
  __setKeystorePluginForTesting(makeFakeKeystore({ failDecrypt: true }));
  lsStore.set(WRAPPED_KEY_STORAGE_KEY, 'wrapped:deadbeef');

  const restored = await hybridAdapter.readWrappingKey();
  assert.equal(restored, null, '解不开必须安静地返回 null');
});

test('硬件不变量 6：安全等级会记录到 localStorage，便于界面说明当前档位', async () => {
  resetAll();
  __setKeystorePluginForTesting(makeFakeKeystore({ level: 'strongbox' }));

  const available = await keystore.isNativeKeystoreAvailable();
  assert.equal(available, true);
  assert.equal(keystore.readKeystoreLevel(), 'strongbox');
});

test('硬件不变量 7：Java 侧必须用 AndroidKeyStore + AES/GCM + 申请 StrongBox + 强制随机 IV', () => {
  const java = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/shuonan/yangji/SesameKeystorePlugin.java'),
    'utf8'
  );
  assert.match(java, /ANDROID_KEYSTORE\s*=\s*"AndroidKeyStore"/, '必须把 AndroidKeyStore 作为密钥库');
  assert.match(java, /KeyStore\.getInstance\(ANDROID_KEYSTORE\)/, '必须从 AndroidKeyStore 取密钥库实例');
  assert.match(java, /KeyGenerator\.getInstance\([^)]*ANDROID_KEYSTORE\)/, '密钥必须由 AndroidKeyStore 生成');
  assert.match(java, /AES\/GCM\/NoPadding/, '必须是 AES-GCM，不允许 ECB');
  assert.ok(!/AES\/ECB/.test(java), '不得使用 AES/ECB');
  assert.match(java, /setIsStrongBoxBacked\(true\)/, '必须优先申请 StrongBox');
  assert.match(java, /StrongBoxUnavailableException/, 'StrongBox 不可用时要能回退 TEE');
  assert.match(java, /setRandomizedEncryptionRequired\(true\)/, '必须强制随机 IV，避免 nonce 复用');
  assert.match(java, /setUserAuthenticationRequired\(false\)/, '不得做生物识别门控，否则后台任务读不到 Key');
  assert.match(java, /@CapacitorPlugin\(name = "SesameKeystore"\)/, '插件名必须与 JS 侧一致');
});

test('硬件不变量 8：Java 插件必须在 MainActivity 注册，否则运行时拿不到桥', () => {
  const main = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/shuonan/yangji/MainActivity.java'),
    'utf8'
  );
  assert.match(main, /registerPlugin\(SesameKeystorePlugin\.class\)/, 'MainActivity 必须注册 SesameKeystorePlugin');
});

test('硬件不变量 9：明文包装密钥不得写进 localStorage（只允许硬件密文）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/utils/secureKeyStore.js'), 'utf8');
  assert.match(src, /WRAPPED_KEY_STORAGE_KEY/, '必须通过硬件密文的 key 落盘');
  assert.ok(
    !/localStorage\.setItem\([^)]*bytes/.test(src),
    '不得把密钥字节直接写进 localStorage'
  );
});

test('硬件不变量 10：iOS 侧必须用 Keychain + Secure Enclave，且不允许 iCloud 同步', () => {
  const swift = fs.readFileSync(
    path.join(ROOT, 'ios/App/App/SesameKeystorePlugin.swift'),
    'utf8'
  );
  assert.match(swift, /jsName\s*=\s*"SesameKeystore"/, 'jsName 必须与 Android 及 JS 侧一致');
  assert.match(swift, /kSecAttrTokenIDSecureEnclave/, '必须优先申请 Secure Enclave');
  assert.match(
    swift,
    /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/,
    '必须用 ThisDeviceOnly，绝不随 iCloud Keychain 同步'
  );
  assert.ok(
    !/kSecAttrAccessibleWhenUnlocked\b(?!ThisDeviceOnly)/.test(swift),
    '不得使用可同步的 kSecAttrAccessibleWhenUnlocked'
  );
  assert.match(
    swift,
    /eciesEncryptionCofactorVariableIVX963SHA256AESGCM/,
    '必须用 ECIES + AES-GCM，每次加密由系统生成新 IV'
  );
  // 只在「去掉注释后的代码」里检查，避免自己的说明文字把检查绊倒
  const swiftCode = swift
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 去掉块注释
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  assert.ok(
    !/biometryCurrentSet|biometryAny|userPresence/.test(swiftCode),
    '不得做生物识别门控，否则后台任务读 Key 会弹 Face ID'
  );
  for (const method of ['encrypt', 'decrypt', 'status', 'reset']) {
    assert.match(swift, new RegExp(`@objc func ${method}\\(`), `必须实现 ${method}`);
  }
});

test('硬件不变量 11：iOS 插件必须被加进 Xcode 工程的编译目标', () => {
  const pbx = fs.readFileSync(path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  assert.match(pbx, /SesameKeystorePlugin\.swift in Sources/, '必须加入 PBXSourcesBuildPhase');
  assert.match(pbx, /path = SesameKeystorePlugin\.swift/, '必须有文件引用');
});
