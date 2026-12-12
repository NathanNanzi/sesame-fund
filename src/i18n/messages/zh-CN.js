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

  // ===== 设置 · 行情与显示偏好 =====
  'settings.danmaku.title': '看盘实时弹幕设置',
  'settings.danmaku.statusOn': '已开启 · {density}',
  'settings.danmaku.statusOff': '已关闭',
  'settings.danmaku.toggleLabel': '开启基金 / 大盘 / 板块真实基友弹幕',
  'settings.danmaku.ariaToggle': '开启看盘真实基友弹幕',
  'settings.danmaku.density': '弹幕密度',
  'settings.danmaku.notifyOn': '已全局开启看盘弹幕',
  'settings.danmaku.notifyOff': '已全局关闭看盘弹幕',
  'settings.privacy.title': '持仓与资产隐私',
  'settings.privacy.masked': '已脱敏',
  'settings.privacy.normal': '正常显示',
  'settings.privacy.toggleLabel': '默认隐藏总资产与持仓金额',
  'settings.privacy.ariaToggle': '默认隐藏持仓金额',
  'settings.privacy.notifyOn': '已开启默认金额隐藏（隐私模式）',
  'settings.privacy.notifyOff': '已切回正常显示持仓金额',
  'settings.indices.title': '行情页关注大盘指数',
  'settings.indices.reset': '恢复默认',
  'settings.indices.notifyReset': '已恢复默认 8 个大盘指数',
  'settings.indices.notifyMin': '至少需保留 1 个大盘指数',
  'settings.indices.notifyMax': '最多展示 9 个大盘指数（3 页 × 3 个）',

  // ===== 行情页 =====
  'market.error.indices': '大盘指数获取失败',
  'market.indices.aria': '全球与A股核心指数',
  'market.indices.edit': '编辑指数',
  'market.indices.manage': '管理 ({count}/9)',
  'market.indices.notifyMin': '至少保留 1 个大盘指数',
  'market.indices.notifyMax': '最多支持选择 9 个大盘指数（3 页 × 3 个）',
  'market.indices.sheetTitle': '自定义大盘指数',
  'market.dist.title': '基金涨跌分布',
  'market.dist.updated': '更新 {date}',
  'market.dist.summarizing': '汇总中…',
  'market.dist.ariaRefresh': '刷新基金涨跌分布',
  'market.dist.ariaChart': '全市场基金涨跌幅分布',
  'market.sector.industry': '行业板块',
  'market.sector.concept': '概念板块',
  'market.rank.gainers': '涨幅榜',
  'market.rank.losers': '跌幅榜',
  'market.sector.loadingMore': '正在加载更多板块…',
  'market.sector.allShown': '已展示全部 {count} 个{suffix}板块',
  'market.sector.suffixIndustry': '行业',
  'market.sector.suffixConcept': '概念',
  'market.indices.pageAria': '切换到第 {page} 页大盘指数',
  'market.dist.fall': '下跌',
  'market.dist.rise': '上涨',
  'market.dist.firstLoadHint': '首次正在汇总全市场 20,000+ 只公募基金净值分布，完成后当日 0ms 秒开',
  'market.sector.turnover': '换手 {rate}',
  'market.indices.pickerHint': '每页展示 3 个完整指数，最多可选 9 个（已选 {count}/9）',
  'market.indices.pagesBefore': '当前将分为',
  'market.indices.pagesAfter': '页展示',
  'market.indices.done': '完成',
  'settings.danmaku.hint': '全站同步记住开关状态，优先展示东方财富公开社区热帖实时回复与普通散户短评，周末休盘照常更新。',
  'settings.privacy.hint': '在公共场合打开 App 时自动以 **** 遮挡金额，仍可随时点持有页小眼睛临时切换。',
  'settings.indices.hint': '每页展示 3 个完整指数卡片，最多可选 9 个（当前已选 {count}/9）。',
  'danmaku.density.sparse': '清爽',
  'danmaku.density.balanced': '适中',
  'danmaku.density.dense': '热闹',
  'settings.danmaku.notifyDensity': '弹幕密度已调为「{density}」',
  'settings.locale.notifySwitched': '语言已切换为 {language}',
  'header.title.portfolio': '持有',
  'header.title.watchlist': '自选',
  'header.title.advisor': '芝麻',
  'header.title.market': '行情',
  'header.title.calendar': '收益',
  'header.refreshing': '正在刷新行情',
  'header.refresh': '刷新行情',
  'header.ariaRefreshing': '刷新中',
  'header.settings': '设置',
  'header.updating': '更新中',
  'header.ariaToolbar': '顶部操作栏',
};
