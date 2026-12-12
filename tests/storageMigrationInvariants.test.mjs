/**
 * 本地存储版本化与升级前快照不变量测试
 * 永久锁定（本地优先产品的数据命门）：
 * 1. 所有持久化 store 的读取都必须经过 loadWithMigration，写入都必须带 schema 版本
 * 2. 版本落后 → 先落快照再迁移，且快照数量有上限
 * 3. 版本超前（用户降级 App）→ 只读，绝不覆盖新数据
 * 4. JSON 损坏 → 返回 null 且保留原始字符串
 * 5. 可从快照恢复
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

// 带 length/key 的完整 localStorage mock（storageMigration 会用它们遍历快照）
function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _dump: () => Object.fromEntries(map),
  };
}

globalThis.localStorage = makeStorage();

const {
  SCHEMA_VERSION,
  BACKUP_KEY_PREFIX,
  VERSIONED_STORAGE_KEYS,
  loadWithMigration,
  withSchemaVersion,
  snapshotBeforeMigrate,
  listMigrationBackups,
  restoreFromBackup,
} = await import('../src/utils/storageMigration.js');

test('存储不变量 1：版本落后时先落快照再迁移，并回写新版本号', () => {
  const store = makeStorage({ 'fund-pool': JSON.stringify({ funds: [{ code: '005827' }], groups: ['a'] }) });
  globalThis.localStorage = store;

  const loaded = loadWithMigration('fund-pool');
  assert.equal(loaded._v, SCHEMA_VERSION, '必须回写当前 schema 版本');
  assert.equal(loaded.funds[0].code, '005827', '业务数据必须原样保留');

  const backups = listMigrationBackups();
  assert.equal(backups.length, 1, '升级前必须产生 1 份快照');
  assert.equal(backups[0].fromVersion, 0, '旧数据视为版本 0');
  assert.match(backups[0].raw, /005827/, '快照必须保留原始字符串');
});

test('存储不变量 2：版本一致时直通，不产生多余快照', () => {
  const store = makeStorage();
  globalThis.localStorage = store;
  store.setItem('fund-pool', JSON.stringify({ funds: [], _v: SCHEMA_VERSION }));

  loadWithMigration('fund-pool');
  assert.equal(listMigrationBackups().length, 0, '版本一致时不应产生快照');
});

test('存储不变量 3：版本超前（用户降级 App）时只读，绝不覆盖新数据', () => {
  const future = { funds: [{ code: 'N' }], _v: SCHEMA_VERSION + 5 };
  const store = makeStorage({ 'fund-pool': JSON.stringify(future) });
  globalThis.localStorage = store;

  const loaded = loadWithMigration('fund-pool');
  assert.equal(loaded._v, SCHEMA_VERSION + 5, '返回值必须保留未来版本号');
  assert.equal(JSON.parse(store.getItem('fund-pool'))._v, SCHEMA_VERSION + 5, '磁盘数据不得被降级覆盖');
  assert.equal(listMigrationBackups().length, 0, '超前版本不应触发快照（无写入）');
});

test('存储不变量 4：JSON 损坏时返回 null，且原始字符串不被删除或覆盖', () => {
  const broken = '{"funds": [1,2,';
  const store = makeStorage({ 'fund-pool': broken });
  globalThis.localStorage = store;

  assert.equal(loadWithMigration('fund-pool'), null, '损坏数据必须返回 null 交给默认值兜底');
  assert.equal(store.getItem('fund-pool'), broken, '损坏原始数据必须原样保留供用户手动恢复');
});

test('存储不变量 5：快照数量有上限，不会无限膨胀', () => {
  const store = makeStorage();
  globalThis.localStorage = store;
  for (let i = 0; i < 6; i++) {
    snapshotBeforeMigrate('fund-pool', `{"i":${i}}`, 0, 1);
  }
  const backups = listMigrationBackups().filter((b) => b.key === 'fund-pool');
  assert.ok(backups.length <= 2, `每个 key 最多保留 2 份快照，实测 ${backups.length} 份`);
});

test('存储不变量 6：可从快照恢复到原始数据', () => {
  const original = JSON.stringify({ funds: [{ code: '110022' }] });
  const store = makeStorage({ 'fund-pool': original });
  globalThis.localStorage = store;

  loadWithMigration('fund-pool');
  const backup = listMigrationBackups()[0];
  assert.ok(backup, '应存在快照');

  store.setItem('fund-pool', JSON.stringify({ funds: [], _v: SCHEMA_VERSION }));
  assert.equal(restoreFromBackup(backup.storageKey), true, '恢复应成功');
  assert.equal(store.getItem('fund-pool'), original, '恢复后必须与原始字符串完全一致');
});

test('存储不变量 7：withSchemaVersion 只给对象打版本，不改业务字段', () => {
  const printed = withSchemaVersion({ a: 1, b: 'x' });
  assert.equal(printed._v, SCHEMA_VERSION);
  assert.equal(printed.a, 1);
  assert.equal(printed.b, 'x');
});

test('存储不变量 8：所有持久化 store 的读取必须走 loadWithMigration，写入必须带 schema 版本', () => {
  // 源码级防回归：任何一个 store 绕过统一入口，都会让该 store 失去「升级前可回滚」保障
  for (const key of VERSIONED_STORAGE_KEYS) {
    assert.ok(key && typeof key === 'string', 'VERSIONED_STORAGE_KEYS 必须是字符串列表');
  }

  const mustUse = [
    'src/store/useFundStore.js',
    'src/store/useTradeStore.js',
    'src/store/useAccountStore.js',
    'src/store/useProactiveStore.js',
    'src/store/useStrategyStore.js',
    'src/store/useChatStore.js',
    'src/store/useSettingsStore.js',
  ];

  for (const rel of mustUse) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(
      src,
      /loadWithMigration/,
      `${rel} 的读取必须经过 loadWithMigration（否则升级丢数据无法回滚）`
    );
    assert.match(
      src,
      /withSchemaVersion/,
      `${rel} 的写入必须带 withSchemaVersion（否则版本无法观测）`
    );
  }

});

test('存储不变量 9：快照 key 有统一前缀，便于用户与调试工具识别', () => {
  const store = makeStorage({ 'fund-pool': JSON.stringify({ funds: [] }) });
  globalThis.localStorage = store;
  loadWithMigration('fund-pool');
  const keys = Object.keys(store._dump()).filter((k) => k.startsWith(BACKUP_KEY_PREFIX));
  assert.equal(keys.length, 1, '快照必须使用统一前缀');
});
