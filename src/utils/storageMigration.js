/**
 * storageMigration — 本地数据存储的 schema 版本化与升级前自动快照
 *
 * 为什么需要它（本地优先开源产品最贵的失败）：
 * 用户升级 App 后若解析逻辑变化而本地数据没有版本标记，会出现「持仓变空 / 账本错乱 / 聊天记录丢失」。
 * 本地优先产品没有服务端兜底，数据丢了就是永久丢失，因此必须在任何解析之前：
 *   1. 读取并记录 schema 版本（`_v`）；
 *   2. 版本落后时，先把**原始字符串快照**落盘（保留最近 N 份），再交给各 store 的宽松 normalize 迁移；
 *   3. 版本超前（用户装了旧版 App）时**只读不写**，绝不把新数据降级覆盖；
 *   4. JSON 损坏时返回 null 且**不覆盖原始数据**，让调用方走默认值，用户仍可从备份恢复。
 *
 * 设计取舍（最小变更）：
 * 不重写 8 个 store 各自的 normalize 逻辑——它们本来就是「宽松解析 + 默认值兜底」，
 * 天然等价于一次自动迁移。这里只补齐缺失的两件事：**版本可观测** 与 **升级前可回滚**。
 */

/** 当前全局存储 schema 版本。任何存储结构变更都要 +1。 */
export const SCHEMA_VERSION = 1;

/** 每个 key 最多保留几份升级前快照（磁盘占用很小，2 份足够回滚一次事故） */
const MAX_BACKUPS_PER_KEY = 2;

export const BACKUP_KEY_PREFIX = 'yangji-migrate-backup:';

/** 受版本化管理的全部本地存储 key（新增持久化 key 时必须同步登记） */
export const VERSIONED_STORAGE_KEYS = [
  'fund-pool',
  'fund-trades',
  'yangji-accounts',
  'yangji-advisor-chats-v1',
  'yangji-sesame-hub-v560',
  'yangji-proactive-v1',
  'yangji-strategy-skills-v1',
  'yangji-settings',
];

function safeStorage() {
  if (typeof localStorage === 'undefined') return null;
  return localStorage;
}

/**
 * 升级前把原始字符串快照存起来（同一 key 只留最近 N 份，按时间倒序裁剪）。
 * @returns {boolean} 是否成功落盘
 */
export function snapshotBeforeMigrate(storageKey, rawString, fromVersion, toVersion) {
  const ls = safeStorage();
  if (!ls || typeof rawString !== 'string' || !rawString) return false;
  try {
    const record = {
      key: storageKey,
      fromVersion: Number(fromVersion) || 0,
      toVersion: Number(toVersion) || SCHEMA_VERSION,
      savedAt: Date.now(),
      raw: rawString,
    };
    ls.setItem(`${BACKUP_KEY_PREFIX}${storageKey}:${Date.now()}`, JSON.stringify(record));
    pruneBackups(storageKey);
    return true;
  } catch {
    // 配额不足等异常不得阻断启动流程
    return false;
  }
}

/** 只保留最近 MAX_BACKUPS_PER_KEY 份快照 */
function pruneBackups(storageKey) {
  const ls = safeStorage();
  if (!ls) return;
  try {
    const prefix = `${BACKUP_KEY_PREFIX}${storageKey}:`;
    const stamps = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(prefix)) {
        stamps.push(Number(k.slice(prefix.length)) || 0);
      }
    }
    stamps.sort((a, b) => b - a);
    for (const ts of stamps.slice(MAX_BACKUPS_PER_KEY)) {
      ls.removeItem(`${prefix}${ts}`);
    }
  } catch {
    // ignore
  }
}

/** 列出全部升级前快照（按时间倒序），供「从备份恢复」入口使用 */
export function listMigrationBackups() {
  const ls = safeStorage();
  if (!ls) return [];
  const out = [];
  try {
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k || !k.startsWith(BACKUP_KEY_PREFIX)) continue;
      try {
        const rec = JSON.parse(ls.getItem(k) || 'null');
        if (rec && rec.key) out.push({ storageKey: k, ...rec });
      } catch {
        // skip broken record
      }
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

/**
 * 用指定快照恢复某个 key 的原始数据。
 * @param {string} backupStorageKey 快照自身的 localStorage key
 * @returns {boolean} 是否恢复成功
 */
export function restoreFromBackup(backupStorageKey) {
  const ls = safeStorage();
  if (!ls || !backupStorageKey) return false;
  try {
    const rec = JSON.parse(ls.getItem(backupStorageKey) || 'null');
    if (!rec?.key || typeof rec.raw !== 'string') return false;
    ls.setItem(rec.key, rec.raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * 带版本化与升级前快照的读取入口。**所有 store 的 loadXxx 都应走这里。**
 *
 * @param {string} storageKey localStorage key
 * @param {{currentVersion?: number}} [options]
 * @returns {object|null} 解析后的对象（可能含 `_v`）；无数据或损坏时返回 null
 */
export function loadWithMigration(storageKey, { currentVersion = SCHEMA_VERSION } = {}) {
  const ls = safeStorage();
  if (!ls || !storageKey) return null;

  let raw = null;
  try {
    raw = ls.getItem(storageKey);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // 损坏数据：不覆盖、不删除，保留原文供用户手动恢复
    console.error(`[storageMigration] ${storageKey} 数据损坏，已保留原始内容未覆盖`);
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed;

  const storedVersion = Number(parsed._v ?? 0);
  const target = Number(currentVersion) || SCHEMA_VERSION;

  // 版本超前：用户装了旧版 App。只读返回，绝不 downgrade 覆盖新数据。
  if (storedVersion > target) {
    console.error(
      `[storageMigration] ${storageKey} 数据版本(${storedVersion}) 高于当前 App(${target})，保持只读以保护数据`
    );
    return parsed;
  }

  // 版本一致：直通
  if (storedVersion === target) return parsed;

  // 版本落后：先快照，再交给调用方的宽松 normalize 迁移，最后回写版本号
  snapshotBeforeMigrate(storageKey, raw, storedVersion, target);
  const next = { ...parsed, _v: target };
  try {
    ls.setItem(storageKey, JSON.stringify(next));
  } catch {
    // 写回失败（配额）不影响本次使用，下次启动会重试
  }
  return next;
}

/**
 * 给即将落盘的对象补上 schema 版本号。所有 saveXxx 都应使用它包装。
 */
export function withSchemaVersion(payload, { currentVersion = SCHEMA_VERSION } = {}) {
  const target = Number(currentVersion) || SCHEMA_VERSION;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return { ...payload, _v: target };
  }
  return payload;
}
