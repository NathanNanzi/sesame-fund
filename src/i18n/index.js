/**
 * i18n — 零依赖的轻量国际化内核
 *
 * 设计取舍（为什么不用 i18next / react-intl）：
 * 本项目的 UI 文案全部内联在 JSX 里，引进重库仍需逐条抽取，收益为零、成本更高。
 * 所以这里只用 ~80 行提供真正需要的四件事：
 *   1. t(key, vars) 取值 + `{name}` 插值，缺失时安全回退（绝不抛错、绝不显示 undefined）；
 *   2. 语言持久化（localStorage）+ 浏览器语言自动探测；
 *   3. useI18n() 基于 React 19 内置 useSyncExternalStore，切换语言自动重渲染，零额外依赖；
 *   4. 渐进迁移：未抽取的文案保持原样中文，抽取一条生效一条，不阻塞发版。
 */

import { useSyncExternalStore } from 'react';
import zhCN from './messages/zh-CN.js';

export const DEFAULT_LOCALE = 'zh-CN';
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'];
export const LOCALE_STORAGE_KEY = 'yangji-locale';

/**
 * 语言包按需加载：中文是默认语言、也是绝大多数用户（首屏只带它），
 * 英文词典走动态 import，切到英文或系统是英文时才拉取。
 * 这样首屏 JS 不会随语言数量线性增长——加第三门语言也只是一条 lazy import。
 */
const DICTS = {
  'zh-CN': zhCN,
};

const LAZY_DICTS = {
  'en-US': () => import('./messages/en-US.js').then((m) => m.default),
};

let lazyLoading = null;

/**
 * 确保当前语言的词典已就绪。bootstrap 里 await 一次，之后 t() 全是同步调用。
 * 失败不阻塞启动：缺词典时回退中文，界面不会崩。
 */
export async function ensureLocaleLoaded(locale = getLocale()) {
  if (DICTS[locale]) return true;
  const loader = LAZY_DICTS[locale];
  if (!loader) return false;
  if (!lazyLoading) {
    lazyLoading = loader()
      .then((dict) => {
        DICTS[locale] = dict;
        return true;
      })
      .catch(() => false)
      .finally(() => {
        lazyLoading = null;
      });
  }
  const ok = await lazyLoading;
  if (ok) for (const fn of listeners) fn();
  return ok;
}

/** 周一为起点的星期 key（中文「一二三…日」、英文「Mon…Sun」由词典给出） */
export const WEEKDAY_KEYS = [
  'pa.wd.mon',
  'pa.wd.tue',
  'pa.wd.wed',
  'pa.wd.thu',
  'pa.wd.fri',
  'pa.wd.sat',
  'pa.wd.sun',
];

const listeners = new Set();
let currentLocale = null;

function normalizeLocale(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (SUPPORTED_LOCALES.includes(s)) return s;
  // 'en-GB' / 'en' / 'zh-Hant' 等一律归并到最接近的受支持语言
  const lower = s.toLowerCase();
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('en')) return 'en-US';
  return '';
}

/** 探测语言：用户显式选择 > 浏览器偏好 > 默认中文 */
export function detectLocale() {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = normalizeLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
      if (saved) return saved;
    }
  } catch {
    // ignore
  }
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const candidates = [nav?.language, ...(nav?.languages || [])].filter(Boolean);
    for (const c of candidates) {
      const n = normalizeLocale(c);
      if (n) return n;
    }
  } catch {
    // ignore
  }
  return DEFAULT_LOCALE;
}

export function getLocale() {
  if (currentLocale == null) currentLocale = detectLocale();
  return currentLocale;
}

export function setLocale(locale) {
  const next = normalizeLocale(locale) || DEFAULT_LOCALE;
  if (next === getLocale()) return next;
  currentLocale = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    }
  } catch {
    // ignore
  }
  for (const fn of listeners) fn();
  return next;
}

/** 订阅语言变化（React 之外也可用） */
export function subscribeLocale(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * 取文案。回退顺序：当前语言 → 默认中文 → key 本身
 * 变量插值：t('x.y', { n: 3 }) 会把 `{n}` 替换为 3。
 */
export function t(key, vars) {
  if (!key) return '';
  const locale = getLocale();
  const dict = DICTS[locale] || DICTS[DEFAULT_LOCALE];
  let out = dict[key];
  if (out === undefined) out = DICTS[DEFAULT_LOCALE][key];
  if (out === undefined) {
    // 缺失 key 用 key 本身顶替保证界面不崩；词条完整性由 tests/i18nInvariants 在 CI 拦下
    return key;
  }
  if (vars && typeof vars === 'object') {
    out = String(out).replace(/\{(\w+)\}/g, (m, name) =>
      vars[name] === undefined || vars[name] === null ? m : String(vars[name])
    );
  }
  return out;
}

/** React hook：语言变化时自动重渲染，并返回 { t, locale, setLocale } */
export function useI18n() {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => DEFAULT_LOCALE);
  return { t, locale, setLocale };
}
