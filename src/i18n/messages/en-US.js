/**
 * en-US 词典 — 英文
 *
 * 必须与 zh-CN.js 的 key 集合完全一致（由 tests/i18nInvariants 强制）。
 */

export default {
  // ===== App shell =====
  'app.name': 'Sesame Fund',

  // ===== Bottom navigation =====
  'nav.portfolio': 'Holdings',
  'nav.watchlist': 'Watchlist',
  'nav.advisor': 'Sesame',
  'nav.market': 'Market',
  'nav.calendar': 'Calendar',
  'nav.aria.main': 'Main navigation',
  'nav.advisor.thinking': 'Sesame is thinking',
  'nav.advisor.unread': 'Sesame has a new proactive brief',
  'nav.advisor.idle': 'Open Sesame',

  // ===== Locale settings =====
  'locale.zh-CN': '简体中文',
  'locale.en-US': 'English',
  'locale.switch': 'Language',

  // ===== Settings · display preferences =====
  'settings.danmaku.title': 'Live community danmaku',
  'settings.danmaku.statusOn': 'On · {density}',
  'settings.danmaku.statusOff': 'Off',
  'settings.danmaku.toggleLabel': 'Show real community comments on fund, index and sector charts',
  'settings.danmaku.ariaToggle': 'Enable community danmaku',
  'settings.danmaku.density': 'Density',
  'settings.danmaku.notifyOn': 'Community danmaku enabled',
  'settings.danmaku.notifyOff': 'Community danmaku disabled',
  'settings.privacy.title': 'Holdings & privacy',
  'settings.privacy.masked': 'Masked',
  'settings.privacy.normal': 'Visible',
  'settings.privacy.toggleLabel': 'Hide total assets and holding amounts by default',
  'settings.privacy.ariaToggle': 'Hide holding amounts by default',
  'settings.privacy.notifyOn': 'Privacy mode on — amounts hidden',
  'settings.privacy.notifyOff': 'Holding amounts shown normally',
  'settings.indices.title': 'Indices on the market tab',
  'settings.indices.reset': 'Reset',
  'settings.indices.notifyReset': 'Restored the default 8 indices',
  'settings.indices.notifyMin': 'Keep at least 1 index',
  'settings.indices.notifyMax': 'At most 9 indices (3 pages × 3)',

  // ===== Market page =====
  'market.error.indices': 'Failed to load market indices',
  'market.indices.aria': 'Global and A-share core indices',
  'market.indices.edit': 'Edit indices',
  'market.indices.manage': 'Manage ({count}/9)',
  'market.indices.notifyMin': 'Keep at least 1 index',
  'market.indices.notifyMax': 'Up to 9 indices (3 pages × 3)',
  'market.indices.sheetTitle': 'Customize indices',
  'market.dist.title': 'Fund up/down distribution',
  'market.dist.updated': 'Updated {date}',
  'market.dist.summarizing': 'Aggregating…',
  'market.dist.ariaRefresh': 'Refresh fund distribution',
  'market.dist.ariaChart': 'Market-wide fund change distribution',
  'market.sector.industry': 'Industries',
  'market.sector.concept': 'Themes',
  'market.rank.gainers': 'Gainers',
  'market.rank.losers': 'Losers',
  'market.sector.loadingMore': 'Loading more sectors…',
  'market.sector.allShown': 'All {count} {suffix} sectors shown',
  'market.sector.suffixIndustry': 'industry',
  'market.sector.suffixConcept': 'theme',
  'market.indices.pageAria': 'Go to index page {page}',
  'market.dist.fall': 'Falling',
  'market.dist.rise': 'Rising',
  'market.dist.firstLoadHint':
    'First run is aggregating the NAV distribution of 20,000+ public funds; later visits open instantly.',
  'market.sector.turnover': 'Turnover {rate}',
  'market.indices.pickerHint': '3 full indices per page, up to 9 in total ({count}/9 selected)',
  'market.indices.pagesBefore': 'Will be shown on',
  'market.indices.pagesAfter': 'page(s)',
  'market.indices.done': 'Done',
  'settings.danmaku.hint':
    'The toggle is remembered across the app. Comments come from public Eastmoney community threads; they keep updating even when the market is closed.',
  'settings.privacy.hint':
    'Masks amounts with **** when the app is opened in public. You can still reveal them any time from the eye icon on the Holdings page.',
  'settings.indices.hint': '3 index cards per page, up to 9 in total ({count}/9 selected).',
  'danmaku.density.sparse': 'Calm',
  'danmaku.density.balanced': 'Balanced',
  'danmaku.density.dense': 'Lively',
  'settings.danmaku.notifyDensity': 'Danmaku density set to {density}',
  'settings.locale.notifySwitched': 'Language switched to {language}',
  'header.title.portfolio': 'Holdings',
  'header.title.watchlist': 'Watchlist',
  'header.title.advisor': 'Sesame',
  'header.title.market': 'Market',
  'header.title.calendar': 'Returns',
  'header.refreshing': 'Refreshing market data',
  'header.refresh': 'Refresh market data',
  'header.ariaRefreshing': 'Refreshing',
  'header.settings': 'Settings',
  'header.updating': 'Updating',
  'header.ariaToolbar': 'Top actions',
};
