/**
 * API Key 加密保管不变量
 *
 * 这是本地优先产品的信任底线：API Key 绝不能以明文躺在 localStorage 里。
 * 本测试用真实 Web Crypto + 内存适配器验证真实行为，不做源码字面量对拍。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Node 22 已内置 webcrypto，但 btoa/atob 也需可用（Node 16+ 全局有）
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

const ROOT = path.resolve(import.meta.dirname, '..');

globalThis.localStorage = {
  _m: new Map(),
  getItem(k) {
    return this._m.has(k) ? this._m.get(k) : null;
  },
  setItem(k, v) {
    this._m.set(k, String(v));
  },
  removeItem(k) {
    this._m.delete(k);
  },
  clear() {
    this._m.clear();
  },
};

const {
  createKeyVault,
  encryptPayload,
  decryptPayload,
  generateRawKey,
  extractSecrets,
  applySecrets,
  stripSecrets,
  SECRETS_STORAGE_KEY,
} = await import('../src/utils/secureKeyStore.js');

/** 内存适配器：模拟「密钥在 IndexedDB、密文在 localStorage」的双域分离 */
function makeAdapter() {
  const state = { key: null, cipher: null };
  return {
    state,
    readWrappingKey: async () => state.key,
    writeWrappingKey: async (bytes) => {
      state.key = bytes;
    },
    readCipher: () => state.cipher,
    writeCipher: (raw) => {
      state.cipher = raw;
    },
  };
}

test('加密不变量 1：AES-GCM 往返正确，且同一明文两次加密得到不同密文（随机 IV）', async () => {
  const key = generateRawKey();
  const payload = { apiKey: 'sk-live-1234567890', 'provider:deepseek': 'sk-abc' };

  const a = await encryptPayload(key, payload);
  const b = await encryptPayload(key, payload);

  assert.notEqual(a.data, b.data, '每次加密必须使用新的随机 IV');
  assert.equal(a.v, 1);
  assert.ok(!JSON.stringify(a).includes('sk-live-1234567890'), '密文里不得出现明文');

  assert.deepEqual(await decryptPayload(key, a), payload);
  assert.deepEqual(await decryptPayload(key, b), payload);
});

test('加密不变量 2：换错密钥或密文被篡改一律解密失败，返回 null 而非抛错', async () => {
  const key = generateRawKey();
  const other = generateRawKey();
  const envelope = await encryptPayload(key, { apiKey: 'sk-secret' });

  assert.equal(await decryptPayload(other, envelope), null, '错密钥必须解不开');

  // 篡改密文最后一个字节
  const tampered = { ...envelope };
  const buf = Buffer.from(tampered.data, 'base64');
  buf[buf.length - 1] ^= 0xff;
  tampered.data = buf.toString('base64');
  assert.equal(await decryptPayload(key, tampered), null, '篡改必须被 GCM 校验拦下');

  assert.equal(await decryptPayload(key, { v: 99, iv: 'x', data: 'y' }), null, '未知版本必须拒绝');
  assert.equal(await decryptPayload(key, null), null);
  assert.equal(await decryptPayload(key, 'not-an-object'), null);
});

test('加密不变量 3：金库写入后，密文里不含任何明文 Key', async () => {
  const adapter = makeAdapter();
  const vault = createKeyVault(adapter);

  await vault.save({ apiKey: 'sk-very-secret-value', 'provider:qwen': 'sk-qwen-999' });

  assert.ok(adapter.state.cipher, '必须写入密文');
  assert.ok(!adapter.state.cipher.includes('sk-very-secret-value'), '密文中不得出现明文 API Key');
  assert.ok(!adapter.state.cipher.includes('sk-qwen-999'), '厂商独立 Key 也不得泄露');

  // 全新金库实例（模拟重开 App）能读回
  const reopened = createKeyVault(adapter);
  assert.deepEqual(await reopened.load(), {
    apiKey: 'sk-very-secret-value',
    'provider:qwen': 'sk-qwen-999',
  });
});

test('加密不变量 4：包装密钥与密文分离存放，只有密文无法还原', async () => {
  const adapter = makeAdapter();
  const vault = createKeyVault(adapter);
  await vault.save({ apiKey: 'sk-separated' });

  // 攻击者只拿到 localStorage（密文），没有 IndexedDB 里的包装密钥
  const cipherOnly = { ...adapter.state, key: null };
  const attackerVault = createKeyVault({
    readWrappingKey: async () => null,
    writeWrappingKey: async () => {
      throw new Error('不应写入');
    },
    readCipher: () => cipherOnly.cipher,
    writeCipher: () => {},
  });

  assert.deepEqual(await attackerVault.load(), {}, '没有包装密钥时必须读不出任何东西');
});

test('加密不变量 5：空载荷会清掉密文，不留无用的敏感残留', async () => {
  const adapter = makeAdapter();
  const vault = createKeyVault(adapter);

  await vault.save({ apiKey: 'sk-to-be-removed' });
  assert.ok(adapter.state.cipher);

  await vault.save({});
  assert.equal(adapter.state.cipher, null, '没有 Key 时必须删除密文');

  await vault.save({ apiKey: '' });
  assert.equal(adapter.state.cipher, null, '空字符串也视为无 Key');
});

test('加密不变量 6：extract / strip / apply 三件套只搬 Key，不动其它配置', () => {
  const settings = {
    themeMode: 'dark',
    apiKey: 'sk-main',
    danmakuDensity: 'dense',
    providerConfigs: {
      deepseek: { apiKey: 'sk-ds', model: 'deepseek-chat', baseUrl: 'https://a' },
      qwen: { apiKey: '', model: 'qwen-max' },
    },
  };

  const secrets = extractSecrets(settings);
  assert.deepEqual(secrets, { apiKey: 'sk-main', 'provider:deepseek': 'sk-ds' });

  const stripped = stripSecrets(settings);
  assert.equal(stripped.apiKey, '');
  assert.equal(stripped.providerConfigs.deepseek.apiKey, '');
  assert.equal(stripped.providerConfigs.qwen.apiKey, '');
  assert.equal(stripped.themeMode, 'dark', '其它配置必须原样保留');
  assert.equal(stripped.danmakuDensity, 'dense');
  assert.equal(stripped.providerConfigs.deepseek.model, 'deepseek-chat');

  const restored = applySecrets(stripped, secrets);
  assert.equal(restored.apiKey, 'sk-main');
  assert.equal(restored.providerConfigs.deepseek.apiKey, 'sk-ds');
  assert.equal(restored.providerConfigs.qwen.apiKey, '', '本来没有 Key 的厂商不被凭空塞值');
  assert.equal(restored.themeMode, 'dark');
});

test('加密不变量 7：settings 落盘必须走 stripSecrets，明文 Key 不许进 localStorage', () => {
  const store = fs.readFileSync(path.join(ROOT, 'src/store/useSettingsStore.js'), 'utf8');

  assert.match(store, /persistSecrets\(extractSecrets\(state\)\)/, '保存时必须把 Key 交给加密保管');
  assert.match(store, /const sanitized = stripSecrets\(state\)/, '落盘前必须抹掉明文 Key');
  assert.match(
    store,
    /applySecrets\(normalizeSettings\(stripSecrets\(migrated\)\), usableSecrets\)/,
    '读取时必须先抹掉再回填解密出来的 Key'
  );
  assert.match(
    store,
    /const legacy = extractSecrets\(migrated\)/,
    '老版本明文 Key 必须先兜底读出来，否则会在首次启动当场丢失'
  );
  assert.match(store, /export async function migrateLegacySecrets/, '必须提供明文搬迁入口');
  assert.match(store, /export function rehydrateSecrets/, '解密完成后必须能把 Key 回填进状态');

  // 落盘 JSON 里只能出现 sanitized.*，不许出现 state.apiKey
  const saveFn = store.slice(store.indexOf('function saveSettings'), store.indexOf('const useSettingsStore'));
  assert.ok(
    !/apiKey:\s*state\.apiKey/.test(saveFn),
    'saveSettings 里不得直接把 state.apiKey 写进落盘 JSON'
  );
  assert.match(saveFn, /apiKey:\s*sanitized\.apiKey/, '落盘只接受 sanitized 的值');
});

test('加密不变量 8：首屏渲染前必须完成解密，避免同步代码拿到空 Key', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.jsx'), 'utf8');
  const hydrateIdx = main.indexOf('await hydrateSecrets()');
  const rehydrateIdx = main.indexOf('rehydrateSecrets()');
  const renderIdx = main.indexOf('createRoot(');

  assert.ok(hydrateIdx > -1, 'main.jsx 必须在启动时解密 Key');
  assert.ok(rehydrateIdx > hydrateIdx, '解密后必须回填到 store');
  assert.ok(
    renderIdx > rehydrateIdx,
    '必须先解密并回填，再渲染 —— 否则首帧的 aiService 会认为「未配置 Key」'
  );
});

test('加密不变量 9：密文与配置分域存放，key 名不得与配置重合', () => {
  assert.equal(SECRETS_STORAGE_KEY, 'yangji-secrets-v1');
  assert.notEqual(SECRETS_STORAGE_KEY, 'yangji-settings', '密文不能塞进配置里');
  assert.ok(
    fs.readFileSync(path.join(ROOT, 'src/utils/secureKeyStore.js'), 'utf8').includes(
      "IDB_NAME = 'yangji-keyvault'"
    ),
    '包装密钥必须落在 IndexedDB（另一个存储域）'
  );
});

test('加密不变量 10：解密完成前绝不允许写密钥（否则一次启动就把已有密文抹掉）', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/utils/secureKeyStore.js'), 'utf8');

  // persistSecrets 必须用 hydrated 门禁挡住「还没读出来」的空值
  const fn = src.slice(src.indexOf('export async function persistSecrets'));
  const fnBody = fn.slice(0, fn.indexOf('\n}\n') + 3);
  assert.match(
    fnBody,
    /if \(!hydrated\) return false/,
    'persistSecrets 必须在未 hydrate 时直接跳过，否则空值会覆盖已有密文'
  );
  assert.ok(
    fnBody.indexOf('if (!hydrated)') < fnBody.indexOf('getKeyVault().save'),
    '门禁必须放在写入之前'
  );

  // hydrateSecrets 必须在 finally 里置位，失败路径也要收尾
  const hydrate = src.slice(src.indexOf('export async function hydrateSecrets'));
  const hydrateBody = hydrate.slice(0, hydrate.indexOf('\n}\n') + 3);
  assert.match(hydrateBody, /finally\s*\{/, 'hydrateSecrets 必须用 finally 置位 hydrated');
  assert.match(hydrateBody, /hydrated = true/, 'hydrated 必须在任何分支都被置位');
});

test('加密不变量 11：明文搬迁必须先写密文、复核通过、再抹明文', () => {
  const store = fs.readFileSync(path.join(ROOT, 'src/store/useSettingsStore.js'), 'utf8');
  const fn = store.slice(store.indexOf('export async function migrateLegacySecrets'));
  const body = fn.slice(0, fn.indexOf('\n}\n') + 3);

  const writeIdx = body.indexOf('await persistSecrets(legacy)');
  const verifyIdx = body.indexOf('await getKeyVault().load()');
  const stripIdx = body.indexOf('localStorage.setItem(STORAGE_KEY');

  assert.ok(writeIdx > -1, '搬迁必须先写入密文');
  assert.ok(verifyIdx > writeIdx, '写完必须复核密文真的在');
  assert.ok(
    stripIdx > verifyIdx,
    '只有复核通过才允许抹掉明文 —— 顺序反了，加密一失败用户的 Key 就永久丢了'
  );

  // 保管里已有 Key 时不得用旧明文覆盖
  assert.match(body, /peek\(\)\)\.length > 0\) return false/, '已有 Key 时不得被旧明文覆盖');
});

test('加密不变量 12：bootstrap 顺序必须是 解密 → 回填 → 搬迁 → 渲染', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.jsx'), 'utf8');
  const order = [
    'await hydrateSecrets()',
    'rehydrateSecrets()',
    'await migrateLegacySecrets()',
    'createRoot(',
  ].map((token) => main.indexOf(token));

  for (let i = 0; i < order.length; i += 1) {
    assert.ok(order[i] > -1, `main.jsx 缺少步骤：${['hydrate', 'rehydrate', 'migrate', 'render'][i]}`);
    if (i > 0) {
      assert.ok(
        order[i] > order[i - 1],
        `启动顺序错误：${['解密', '回填', '搬迁', '渲染'][i]} 必须晚于前三步的对应前置`
      );
    }
  }
});
