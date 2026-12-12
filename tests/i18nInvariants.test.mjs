/**
 * i18n 不变量测试
 * 永久锁定：词典 key 中英完全对齐、t() 回退安全、语言切换持久化、
 * 且已迁移的界面确实走 t() 而不是硬编码中文。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

// i18n 内核会读 localStorage / navigator，测试里给出最小 mock
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const zhCN = (await import('../src/i18n/messages/zh-CN.js')).default;
const enUS = (await import('../src/i18n/messages/en-US.js')).default;
const {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  LOCALE_STORAGE_KEY,
  detectLocale,
  setLocale,
  t,
  subscribeLocale,
  ensureLocaleLoaded,
} = await import('../src/i18n/index.js');

test('i18n 不变量 1：中文与英文字典 key 必须完全一致（不多不少）', () => {
  const zhKeys = Object.keys(zhCN).sort();
  const enKeys = Object.keys(enUS).sort();

  const missingInEn = zhKeys.filter((k) => !enKeys.includes(k));
  const extraInEn = enKeys.filter((k) => !zhKeys.includes(k));

  assert.deepEqual(missingInEn, [], `英文词典缺少 key：${missingInEn.join(', ')}`);
  assert.deepEqual(extraInEn, [], `英文词典存在多余 key：${extraInEn.join(', ')}`);
  assert.ok(zhKeys.length > 0, '词典不能为空');
});

test('i18n 不变量 2：每个词条都不能是空字符串，且变量占位符中英一致', () => {
  const placeholders = (s) => (String(s).match(/\{(\w+)\}/g) || []).sort();

  for (const key of Object.keys(zhCN)) {
    assert.ok(String(zhCN[key]).trim().length > 0, `zh-CN「${key}」不能为空`);
    assert.ok(String(enUS[key]).trim().length > 0, `en-US「${key}」不能为空`);
    assert.deepEqual(
      placeholders(zhCN[key]),
      placeholders(enUS[key]),
      `「${key}」中英变量占位符必须一致，否则插值会丢字段`
    );
  }
});

test('i18n 不变量 3：t() 按语言取值，缺失 key 安全回退不抛错', async () => {
  setLocale('zh-CN');
  assert.equal(t('nav.portfolio'), '持有');

  // 英文词典按需加载：先 await，再断言取到英文
  setLocale('en-US');
  assert.equal(await ensureLocaleLoaded(), true, '英文词典必须能按需加载');
  assert.equal(t('nav.portfolio'), 'Holdings');

  // 缺 key：回退到 key 本身，绝不放 undefined 到界面上
  const missing = t('nav.__definitely_missing__');
  assert.equal(missing, 'nav.__definitely_missing__');
  assert.equal(t(''), '');
  assert.equal(t(null), '');
});

test('i18n 不变量 4：语言选择持久化，且非法语言归并到最接近的受支持语言', () => {
  setLocale('en-US');
  assert.equal(store.get(LOCALE_STORAGE_KEY), 'en-US', '语言选择必须落盘');

  // 非法/区域变体归一化
  assert.equal(setLocale('en-GB'), 'en-US');
  assert.equal(setLocale('zh-Hant'), 'zh-CN');
  assert.equal(setLocale('klingon'), DEFAULT_LOCALE, '未知语言必须回退到默认语言');

  store.clear();
  // 清空用户选择后，探测结果必须是受支持语言之一
  assert.ok(
    SUPPORTED_LOCALES.includes(detectLocale()),
    `探测语言必须在受支持列表内，实测 ${detectLocale()}`
  );
});

test('i18n 不变量 5：语言变化会通知订阅者（保证界面能即时刷新）', () => {
  setLocale('zh-CN');
  let fired = 0;
  const off = subscribeLocale(() => {
    fired += 1;
  });
  setLocale('en-US');
  assert.equal(fired, 1, '切换语言必须通知订阅者');
  setLocale('en-US');
  assert.equal(fired, 1, '重复设置同一语言不应重复通知');
  off();
  setLocale('zh-CN');
  assert.equal(fired, 1, '退订后不得再收到通知');
});

test('i18n 不变量 6：已迁移的界面必须走 t() 而不是硬编码中文', () => {
  // 底栏是 i18n 样板层：五个导航名与 aria-label 必须全部走词典
  const navSrc = fs.readFileSync(path.join(ROOT, 'src/components/layout/BottomNav.jsx'), 'utf8');
  assert.match(navSrc, /from '\.\.\/\.\.\/i18n'/, 'BottomNav 必须引入 i18n');
  assert.match(navSrc, /useI18n\(\)/, 'BottomNav 必须订阅语言变化');

  for (const key of ['nav.portfolio', 'nav.watchlist', 'nav.advisor', 'nav.market', 'nav.calendar']) {
    assert.ok(navSrc.includes(`t('${key}')`), `底栏必须用 t('${key}') 取文案`);
  }
  assert.ok(navSrc.includes("t('nav.aria.main')"), '底栏容器 aria-label 必须走词典');

  // 禁止底栏里再出现硬编码的中文标签
  for (const cn of ['持有', '自选', '行情', '日历']) {
    assert.ok(
      !navSrc.includes(`label: '${cn}'`),
      `底栏 label 不得再硬编码中文「${cn}」`
    );
  }
});

test('i18n 不变量 7：项目必须提供英文 README 且包含关键声明', () => {
  const enReadmePath = path.join(ROOT, 'README.en.md');
  assert.ok(fs.existsSync(enReadmePath), '缺少 README.en.md');

  const en = fs.readFileSync(enReadmePath, 'utf8');
  assert.match(
    en,
    /not\**\s*investment advice/i,
    '英文 README 必须包含非投顾声明'
  );
  assert.match(en, /Commercial use is prohibited/i, '英文 README 必须包含禁商用声明');
  assert.match(en, /local-first|Local-first/i, '英文 README 必须说明本地优先定位');
  assert.match(en, /npm ci/, '英文 README 必须给出可执行的安装命令');
  assert.match(en, /MIT/, '英文 README 必须说明许可证');

  // 中文 README 必须有指向英文版的入口
  const zh = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(zh, /README\.en\.md/, '中文 README 必须提供英文版入口');
});

test('i18n 不变量 8：受支持语言列表与词典文件一一对应', () => {
  for (const locale of SUPPORTED_LOCALES) {
    assert.match(locale, /^[a-z]{2}-[A-Z]{2}$/, `语言码格式非法：${locale}`);
    const file = path.join(ROOT, `src/i18n/messages/${locale}.js`);
    assert.ok(fs.existsSync(file), `缺少词典文件：${locale}.js`);
  }
  assert.ok(SUPPORTED_LOCALES.includes(DEFAULT_LOCALE), '默认语言必须在受支持列表内');
});

test('i18n 不变量 9：非默认语言必须按需加载，不许把每门语言都打进首屏', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/i18n/index.js'), 'utf8');
  assert.match(
    src,
    /LAZY_DICTS/,
    '非默认语言必须走 LAZY_DICTS，否则首屏 JS 会随语言数量线性增长'
  );
  assert.match(src, /import\('\.\/messages\/en-US\.js'\)/, '英文词典必须是动态 import');
  assert.ok(
    !/^import enUS from/m.test(src),
    '英文词典不得静态 import 进内核（会被打进首屏）'
  );
});
