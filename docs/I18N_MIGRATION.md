# 国际化迁移指南 / i18n Migration Guide

芝麻养基的界面文案正在从「硬编码中文」逐步迁到 `src/i18n/`。**迁移是增量的**：翻一条生效一条，未翻的部分保持中文，不影响使用，也不会阻塞发版。

这份文档写给要帮忙迁移的人。按它做，一个文件通常 10~20 分钟。

---

## 一、这套 i18n 是什么

零依赖，只有约 130 行（`src/i18n/index.js`）：

| API | 作用 |
| :--- | :--- |
| `t(key, vars)` | 取文案，支持 `{name}` 插值。回退顺序：当前语言 → 中文 → key 本身（**永不返回 `undefined`**） |
| `useI18n()` | React hook，返回 `{ t, locale, setLocale }`，切换语言时自动重渲染 |
| `setLocale` / `getLocale` | 改语言 / 读语言，选择会持久化到 `localStorage` |
| `subscribeLocale` | 非 React 场景订阅语言变化 |

词典在 `src/i18n/messages/`：`zh-CN.js` 与 `en-US.js`。

**为什么不用 i18next**：本项目文案内联在 JSX 里，引进重库仍然要逐条抽取，收益为零、成本更高。等文案规模真正上来了再换不迟。

---

## 二、迁移一个文件的标准动作

### 1. 先看这个文件还剩多少中文

```bash
node --test tests/i18nMigrationRatchet.test.mjs
```

基线在 `tests/fixtures/i18n-cjk-baseline.json`，记录了每个文件允许残留的数量。

### 2. 加 import 与订阅

```jsx
import { t, useI18n } from '../../i18n';

function MyPanel(props) {
  // 必须调用：否则用户切换语言时本组件不会重渲染
  useI18n();
  ...
}
```

> 如果组件里用了 `useMemo` 缓存含文案的结构，**把 `locale` 放进依赖数组**，否则文案不会刷新。参考 `src/components/layout/BottomNav.jsx`。

### 3. 把文案换成 `t('key')`

```jsx
// 之前
<div className="trade-label">弹幕密度</div>

// 之后
<div className="trade-label">{t('settings.danmaku.density')}</div>
```

带变量的：

```jsx
// 之前
<span>管理 ({selectedIndexIds.length}/9)</span>

// 之后
<span>{t('market.indices.manage', { count: selectedIndexIds.length })}</span>
```

`aria-label`、`title` 这类属性：

```jsx
aria-label="刷新基金涨跌分布"
// →
{...{ 'aria-label': t('market.dist.ariaRefresh') }}
```

### 4. 中英词典同时补齐

**两个文件都要加，key 完全一致**，否则 `tests/i18nInvariants.test.mjs` 会失败（这是有意的：少一个 key 在英文环境下就会露出中文或 key 名）。

```js
// src/i18n/messages/zh-CN.js
'settings.danmaku.density': '弹幕密度',

// src/i18n/messages/en-US.js
'settings.danmaku.density': 'Density',
```

> **变量占位符必须两边一致**：中文写 `{count}`，英文也必须是 `{count}`。测试会检查。

### 5. 收紧棘轮

文件迁完之后，把基线里对应的数字**删掉**（或调小）：

```bash
# 迁移完成后重新生成基线
node --test tests/i18nMigrationRatchet.test.mjs   # 会提示哪些文件已全部迁移
```

然后从 `tests/fixtures/i18n-cjk-baseline.json` 里删掉那个文件。

**基线数字只许降，不许升。** 调大基线会被 `i18n 棘轮 2` 拦下——这是防止「改不动代码就改测试」的护栏。

---

## 三、key 命名约定

两级（必要时三级），域在前：

```text
nav.portfolio                 底栏导航
app.name                      应用名
settings.danmaku.title        设置 > 弹幕 卡片标题
settings.danmaku.notifyOn     设置 > 弹幕 开关提示
market.dist.updated           行情页 > 涨跌分布 > 更新时间
danmaku.density.sparse        弹幕密度档位名
locale.zh-CN                  语言名
```

约定：

- 全小写 + 点分，不用下划线、不用驼峰；
- `aria` 前缀给无障碍标签：`market.dist.ariaRefresh`；
- `notify*` 给提示类文案（toast/通知）：`settings.privacy.notifyOn`；
- 一个 key 只放一句完整的话，不要把半句拆成两个 key（语序在不同语言里会变）。

---

## 四、不要迁的东西

| 内容 | 原因 |
| :--- | :--- |
| 代码注释 | 不是界面文案 |
| `console.*` 的技术日志 | 只给开发者看 |
| 基金名称、板块名、股票名等**数据** | 本身就是中文数据，来自接口 |
| 已由上游提供的机构名、产品名 | 强翻反而错 |
| 正则/匹配用的中文串（如弹幕过滤词） | 属于业务规则，不是文案 |

---

## 五、棘轮怎么工作

`tests/i18nMigrationRatchet.test.mjs` 五条规则：

1. **任何文件的残留中文数不许比基线更多**（新代码写死中文 → CI 红）；
2. **基线本身不许被调大**（防止放宽标准）；
3. 已完整迁移的文件必须保持 `0` 残留；
4. 已迁移文件必须真的接了 `t()` 与 `useI18n()`（不是把中文删掉蒙过去）；
5. 基线文件必须存在且带说明。

于是整体只会**单调收敛**：可以分很多小 PR 慢慢来，但不会来回震荡。

### 已完整迁移的文件

| 文件 | 说明 |
| :--- | :--- |
| `src/components/layout/BottomNav.jsx` | 底栏五项导航 + 无障碍标签（首个样板） |
| `src/components/settings/DisplayPrefsPanel.jsx` | 设置 · 行情与显示偏好（含语言切换入口） |
| `src/components/market/MarketView.jsx` | 行情页（指数分页、涨跌分布、行业/概念板块） |
| `src/components/portfolio/PortfolioHomeView.jsx` | 持仓主屏（账户切换、资产卡、待复核定时单、空状态、多周期表） |
| `src/components/portfolio/TransactionHistory.jsx` | 交易记录时间线 |
| `src/components/portfolio/ProfitAnalysisPage.jsx` | 盈亏分析（走势/分位/日历/榜单/持仓分布/重仓股穿透） |
| `src/components/portfolio/TradeModal.jsx` | 买入/卖出弹窗（含费率、T+1 说明、惩罚费率提示） |
| `src/components/portfolio/PortfolioPanel.jsx` | 基金详情内的持仓面板（市值卡、资金账务、定投计划、历史折叠） |
| `src/components/portfolio/HistoricalPnlModal.jsx` | 历史收益补录（日/月/年，含截图识别入口） |
| `src/components/portfolio/DCAConfigModal.jsx` | 定投 / 定时减仓配置 |
| `src/components/portfolio/AccountManageSheet.jsx` | 账户管理（新增、改名、换色、删除、实盘/模拟标注） |
| `src/components/portfolio/BatchTradeModal.jsx` | 批量加减仓 / 截图识单同步 |
| `src/components/portfolio/ModifyPositionModal.jsx` | 持仓校准（金额/份额双模式、加仓/减仓/定投/转换） |
| `src/components/portfolio/ImportPositionModal.jsx` | 持仓导入（快捷录入 / 截图识别 / 反算预览 / 批量确认） |
| `src/components/advisor/ProactiveIntelBubble.jsx` | 情报气泡（摘录、快照、穿透重仓、溯源） |
| `src/components/advisor/ProactiveBriefCard.jsx` | 主动建议卡（静默、稍后提醒、标注账户） |
| `src/components/advisor/SesameAvatar.jsx` | 芝麻形象与状态 |
| `src/components/advisor/ActionProposalCard.jsx` | 动作提案卡（执行 / 撤销 / 详情） |
| `src/components/advisor/MemoryManagerPanel.jsx` | 长期记忆库（新增、搜索、编辑、删除、撤销） |
| `src/components/advisor/SkillProposalCard.jsx` | Skill 提案卡（评级、落库位置、一键回滚） |
| `src/components/advisor/ProactiveFrequencyControl.jsx` | 主动交互频次、夜间免打扰、技术面引擎开关 |
| `src/components/advisor/StrategyLibraryPanel.jsx` | 策略库（导入、解析、启停、导出 SKILL.md） |
| `src/components/advisor/QuantBacktestCard.jsx` | 量化回测卡（策略 vs 基准、KPI、样本内外切分） |
| `src/components/advisor/SesameHubModal.jsx` | 芝麻控制中心（五栏：聊天历史 / 模型 / 人设记忆 / 快捷指令 / 策略任务） |
| `src/components/advisor/AdvisorView.jsx` | 芝麻对话主界面（2338 行：KPI、重仓穿透、消息流、快捷指令、洞察建议） |
| `src/components/settings/SettingsPage.jsx` | 设置主页（1513 行：AI 模型、外观性能、止盈止损、量化决策窗、导出导入） |
| `src/components/settings/AccountsSettingsPanel.jsx` | 账户管理面板 |
| `src/components/settings/SesameSettingsPanel.jsx` | 芝麻人设与主动交互面板 |
| `src/components/settings/HapticsSettingsPanel.jsx` | 触感反馈与震动面板 |
| `src/components/calendar/ProfitCalendarView.jsx` | 收益日历（日/月/年三维、KPI、图表 tooltip） |
| `src/components/detail/FundDetailPage.jsx` | 基金详情（四个分栏、重仓穿透、资产配置、经理、费率） |
| `src/components/market/SectorDetailPage.jsx` | 板块详情（分时/五日/K 线、OHLC、成分股、板块基金） |
| `src/components/market/IndexDetailPage.jsx` | 指数详情（走势、OHLC、成分股排行、上一个/下一个） |
| `src/components/watchlist/WatchlistView.jsx` | 自选页（搜索、分组、增删、排序） |
| `src/components/chart/FundChart.jsx` | 基金图表（七种周期、净值/对比双模式、估算对齐） |
| `src/components/strategy/StrategyPanel.jsx` | 策略面板（诊断、风控参考、止盈止损提醒） |
| `src/components/layout/Sidebar.jsx` | 侧边基金池（搜索、添加、移除、涨跌统计） |
| `src/components/detail/FundThresholdCard.jsx` | 单基独立止盈 / 止跌阈值 |
| `src/components/detail/FundDetailHeader.jsx` | 基金详情头（净值、涨跌、成本、收益率） |
| `src/components/chart/CommunityDanmakuOverlay.jsx` | 基友弹幕开关与来源标注 |
| `src/components/detail/QuantSignalPanel.jsx`、`market/GlobalTickerBar.jsx`、`ui/SwipeableRow.jsx`、`ui/SegmentedControl.jsx`、`App.jsx` | 收尾零头 |

> **全站界面文案已 100% 迁移完成**：棘轮基线为空，`src/components/**/*.jsx` 与 `src/App.jsx` 里没有任何硬编码中文。任何新增中文都会被 CI 直接判为回归。

> **设置域（`src/components/settings/`）已 100% 迁移完成**，棘轮基线里该目录已无残留。

> **advisor 域（`src/components/advisor/`）已 100% 迁移完成**，棘轮基线里该目录已无残留。

> **持仓域（`src/components/portfolio/`）已 100% 迁移完成**，棘轮基线里该目录已无残留。

### 待迁移（按价值排序）

1. `src/components/settings/SettingsPage.jsx`（约 147 处，设置主页面）
2. 无 —— 全站已清零。后续只需在新增界面时按本文档走 `t()` 流程（CI 会强制）
3. `src/components/advisor/*`（芝麻对话域，体量最大）
4. `src/components/detail/*`、`src/components/market/IndexDetailPage.jsx` 等详情页

---

## 六、语言包按需加载

中文词典静态内联（默认语言，覆盖绝大多数用户），其他语言走动态 `import`：

```js
const DICTS = { 'zh-CN': zhCN };
const LAZY_DICTS = { 'en-US': () => import('./messages/en-US.js').then((m) => m.default) };
```

`main.jsx` 在首帧前 `await ensureLocaleLoaded()`，之后 `t()` 仍是同步调用。加第三门语言 = 加一条 lazy import，**首屏 JS 不会随语言数量线性增长**（这条由 `i18n 不变量 9` 锁死）。

## 七、加一门新语言

1. 复制 `src/i18n/messages/en-US.js` 为 `src/i18n/messages/<locale>.js` 并翻译；
2. 在 `src/i18n/index.js` 的 `SUPPORTED_LOCALES` 与 `DICTS` 里各加一条；
3. 若语言码是新的语系前缀，在 `normalizeLocale` 里补一条归并规则（如 `ja` → `ja-JP`）。

测试会校验 `SUPPORTED_LOCALES` 与词典文件一一对应。

---

## 七、常见坑

- **忘了 `useI18n()`**：文案抽了，但切换语言不刷新。棘轮测试 4 会拦。
- **只在中文词典加 key**：英文环境会回退成中文。测试 1 会拦。
- **中英占位符不一致**：英文会显示 `{count}` 字面量。测试 2 会拦。
- **`useMemo` 依赖里漏了 `locale`**：结构缓存住了，文案不更新。
- **把整句拆成多个 key**：中文能拼，英文语序会崩。一句一个 key。
- **翻译时改了占位符名字**：`{count}` 改成了 `{num}`，运行时直接露出花括号。
- **日期/数字直接拼字符串**：`${m}月${d}日` 这种写死格式在英文下没法看。用 `Intl.DateTimeFormat(locale, ...)`，参考 `Header.jsx` 的 `formatMarketDate`。
- **把月份/星期写成中文字面量数组**：`['1月','2月',…]`、`['一','二',…]` 这类必须换成 `Intl`（月份）或词典 key（星期），参考 `ProfitAnalysisPage.jsx` 的 `monthShortLabel` / `WEEKDAY_KEYS`。
