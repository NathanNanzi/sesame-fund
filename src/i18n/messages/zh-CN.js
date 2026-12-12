/**
 * zh-CN 词典 — 中文（默认语言，单一真源）
 *
 * 约定：
 * 1. key 使用「域.语义」两级命名（nav.portfolio / settings.title）；
 * 2. 变量插值用 `{name}` 占位，由 t() 替换；
 * 3. 新增任何 key 必须同时在 en-US.js 补齐，否则 tests/i18nInvariants 会失败。
 */

export default {
  // ===== 应用壳层 =====
  'app.name': '芝麻养基',

  // ===== 底栏导航 =====
  'nav.portfolio': '持有',
  'nav.watchlist': '自选',
  'nav.advisor': '芝麻',
  'nav.market': '行情',
  'nav.calendar': '日历',
  'nav.aria.main': '主功能导航',
  'nav.advisor.thinking': '芝麻正在思考回复中',
  'nav.advisor.unread': '芝麻有新的主动简报',
  'nav.advisor.idle': '打开芝麻',

  // ===== 语言设置 =====
  'locale.zh-CN': '简体中文',
  'locale.en-US': 'English',
  'locale.switch': '切换语言',
};
