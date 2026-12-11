import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { decodeNativeBytesToText } from '../src/services/httpClient.js';
import {
  shouldTriggerEdgeSwipeBack,
  resolveEdgeSwipeBackAction,
  registerIosEdgeSwipeBack,
  pushBackHandler,
  popBackHandler,
  dispatchTopBackHandler,
  getBackStackIds,
} from '../src/utils/mobileInit.js';

const ROOT = process.cwd();

test('不变量 1（iOS GBK 指数解码）：decodeNativeBytesToText 必须无损解码腾讯 qt.gtimg.cn 的 GBK 与 UTF-8 字节流', () => {
  // “上证指数” 的 GBK 十六进制字节：C9 CF D6 A4 D6 B8 CA FD
  const gbkPrefix = Buffer.from('v_sh000001="1~', 'ascii');
  const gbkName = Buffer.from([0xc9, 0xcf, 0xd6, 0xa4, 0xd6, 0xb8, 0xca, 0xfd]);
  const gbkSuffix = Buffer.from('~000001~3412.56~3398.10";', 'ascii');
  const gbkB64 = Buffer.concat([gbkPrefix, gbkName, gbkSuffix]).toString('base64');

  // 1a) 显式带 charset=GBK 响应头
  const decodedWithHint = decodeNativeBytesToText(gbkB64, 'text/html; charset=GBK');
  assert.equal(decodedWithHint, 'v_sh000001="1~上证指数~000001~3412.56~3398.10";');

  // 1b) 无 charset 提示时，UTF-8 fatal 失败后自动回落 GB18030
  const decodedAuto = decodeNativeBytesToText(gbkB64, 'text/plain');
  assert.equal(decodedAuto, 'v_sh000001="1~上证指数~000001~3412.56~3398.10";');

  // 1c) 标准 UTF-8 中文文本无损解码
  const utf8Sample = '{"name":"汇安核心成长混合C","nav":1.4078}';
  const utf8B64 = Buffer.from(utf8Sample, 'utf8').toString('base64');
  assert.equal(decodeNativeBytesToText(utf8B64, 'text/plain; charset=utf-8'), utf8Sample);

  // 1d) httpClient.js iOS 端必须对 httpGetText 走 arraybuffer 绕过 Swift 写死 UTF-8 丢弃 GBK 的缺陷
  const httpSrc = fs.readFileSync(path.join(ROOT, 'src/services/httpClient.js'), 'utf8');
  assert.ok(
    httpSrc.includes("responseType: isIos ? 'arraybuffer' : 'text'"),
    'iOS httpGetText 必须使用 arraybuffer 读取原始字节再解码'
  );
});

test('不变量 2（iOS 基金净值拉取与识图导入）：东财 lsjz 严禁携带 callback= JSONP 参数，且具备联想净值兜底与精准报错', () => {
  const fundSrc = fs.readFileSync(path.join(ROOT, 'src/services/fundService.js'), 'utf8');
  assert.ok(
    !/[?&]callback=/.test(fundSrc),
    'fundService.js 请求东财 lsjz 严禁携带 callback= 查询参数，避免 iOS CapacitorHttp 对 application/json 强制 JSONSerialization 失败'
  );
  assert.ok(
    fundSrc.includes('/api/eastmoney/f10/lsjz?fundCode=') && fundSrc.includes('httpGetJson(url)'),
    'fetchRealHistory 必须直接请求标准 JSON 接口并走 httpGetJson'
  );
  assert.ok(
    fundSrc.includes('const suggests = await fetchOnlineSuggest(code);'),
    'fetchFundInfo 必须保留 fetchOnlineSuggest 净值兜底链路'
  );

  const modalSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/portfolio/ImportPositionModal.jsx'),
    'utf8'
  );
  assert.ok(
    modalSrc.includes('missingNavCodes'),
    'ImportPositionModal 批量导入必须区分缺失净值与金额异常并给出明确提示'
  );
  assert.ok(
    modalSrc.includes('handleRefreshOcrRowNav'),
    'ImportPositionModal 修改 6 位基金代码失焦后必须支持自动补查净值'
  );
});

test('不变量 3（行情大盘指数双源容灾）：fetchAllMarketIndices 具备腾讯主源 + 东财 push2 备源兜底', () => {
  const mktSrc = fs.readFileSync(path.join(ROOT, 'src/services/marketDataService.js'), 'utf8');
  assert.ok(mktSrc.includes('/api/qqqt/q='), '大盘指数主源应走腾讯 qt.gtimg.cn');
  assert.ok(
    mktSrc.includes('/api/push2/api/qt/ulist.np/get'),
    '大盘指数必须具备东财 push2 批量备源兜底，防止单源异常时全显 --'
  );
});

test('不变量 4（快捷录持仓弹窗零横向溢出）：抽屉容器与日期/三列输入框必须锁死纵向滚动且防撑宽', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('.yangji-glisse-sheet .lg-sheet-body') &&
      css.includes('overflow-x: hidden !important;') &&
      css.includes('overscroll-behavior-x: none;'),
    'Glisse Sheet 内容滚动容器必须强制 overflow-x: hidden 与 overscroll-behavior-x: none'
  );
  assert.ok(
    css.includes('.yangji-glisse-sheet .settings-body'),
    '抽屉内 .settings-body 必须收口为单层纵向滚动，避免双层滚动与横向橡皮筋拖动'
  );
  assert.ok(
    css.includes('input[type="date"].settings-input') && css.includes('-webkit-appearance: none;'),
    'iOS date 输入框必须约束宽度并取消默认拉伸外观'
  );
  assert.ok(
    css.includes('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);'),
    '.import-common-row 必须使用 minmax(0, 1fr) 双列网格防止 iOS 日期控件撑破容器'
  );
  assert.ok(
    css.includes('grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.15fr) minmax(0, 1fr);'),
    '.ocr-row-inputs 必须使用 minmax(0, ...) 三列网格防止 390px 视口横向溢出'
  );
});

test('不变量 5（iOS 渐进模糊与底栏/聊天框安全区下移，零破坏 Android）：多阶 mask 渐进模糊 + 平台隔离偏移', () => {
  const pbSrc = fs.readFileSync(path.join(ROOT, 'src/components/ui/ProgressiveBlur.jsx'), 'utf8');
  for (const band of ['pb-band-1', 'pb-band-2', 'pb-band-3', 'pb-band-4']) {
    assert.ok(pbSrc.includes(band), `ProgressiveBlur 必须渲染 ${band} 以支持 iOS 多阶渐进模糊`);
  }

  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.jsx'), 'utf8');
  assert.ok(
    mainSrc.includes('applyPlatformDataset()'),
    '应用入口必须写入 document.documentElement.dataset.platform 以区分 iOS 与 Android 样式'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('.progressive-blur-top .pb-band-4') &&
      css.includes('-webkit-mask-image: linear-gradient(to bottom'),
    'iOS/Web 顶部渐进模糊必须使用多阶 -webkit-mask-image 平滑过渡'
  );
  assert.ok(
    css.includes('html[data-platform="android"] .progressive-blur .pb-band-2'),
    'Android 端必须隐藏额外模糊层，保持单窄带 120Hz 性能预算不退化'
  );
  assert.ok(
    css.includes('html[data-platform="ios"] .floating-dock-wrap') &&
      css.includes('html[data-platform="ios"] .advisor-composer-wrap') &&
      css.includes('html[data-platform="ios"] .advisor-bottom-mask'),
    'iOS 端底栏与聊天框下移必须通过 html[data-platform="ios"] 精确隔离，绝不影响 Android 端间距'
  );
});

test('不变量 6（iOS 状态栏/灵动岛 Toast 避让 + 弹键盘防卡顿 + 账户日期等高对齐）', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(
    html.includes('maximum-scale=1.0, user-scalable=no'),
    'index.html viewport 必须禁止 iOS 点击输入框触发意外缩放回弹'
  );

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.ok(
    appSrc.includes('offset="calc(12px + env(safe-area-inset-top))"') &&
      appSrc.includes('mobileOffset="calc(12px + env(safe-area-inset-top))"'),
    'Sonner Toaster 顶部提示必须避开 env(safe-area-inset-top)，防止与 iOS 状态栏时间或灵动岛重合'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('[data-sonner-toaster][data-y-position="top"]') &&
      css.includes('top: calc(12px + env(safe-area-inset-top)) !important;'),
    'CSS 层必须对顶部 Toaster 兜底 env(safe-area-inset-top)'
  );
  assert.ok(
    css.includes('html[data-platform="ios"] .yangji-glisse-sheet:focus-within .lg-sheet-panel.lg-glass'),
    'iOS 抽屉聚焦输入弹键盘时必须暂停重型 backdrop-filter 重采样以防掉帧卡顿'
  );
  assert.ok(
    css.includes('.import-common-row .settings-input') && css.includes('height: 44px;'),
    '快捷录持仓「所属账户」与「持仓基准日」控件必须统一等高 44px 并顶对齐'
  );
});

test('不变量 7（双端行业/概念板块全量涨跌幅榜分页）：支持 offset 分页拉取全量板块并自动续载', () => {
  const mktSvc = fs.readFileSync(path.join(ROOT, 'src/services/marketDataService.js'), 'utf8');
  assert.ok(
    mktSvc.includes('export async function fetchSectorRankPage(') &&
      mktSvc.includes('offset=${safeOffset}&count=${safeCount}'),
    'marketDataService 必须支持带 offset 与 total 的分页排行接口 fetchSectorRankPage'
  );

  const mktView = fs.readFileSync(path.join(ROOT, 'src/components/market/MarketView.jsx'), 'utf8');
  assert.ok(
    mktView.includes('fetchSectorRankPage') &&
      mktView.includes('loadMoreSectors') &&
      mktView.includes('IntersectionObserver'),
    'MarketView 必须支持行业/概念板块全量分页续载与滚底自动加载'
  );
});

test('不变量 8（账户管理打开防自动拉键盘抽搐 + 芝麻页上下渐进模糊 + 输入框与底栏等宽对齐）', () => {
  const accSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/portfolio/AccountManageSheet.jsx'),
    'utf8'
  );
  assert.ok(
    accSrc.includes('tabIndex={-1}') && accSrc.includes('autoFocus'),
    'AccountManageSheet 容器必须接管 <dialog>.showModal() 初始焦点，防止打开瞬间自动聚焦输入框拉起 iOS 键盘与弹簧动画冲突'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('.app-main-stage[data-active-tab="advisor"] .progressive-blur-bottom') &&
      css.includes('html[data-platform="ios"] .app-main-stage[data-active-tab="advisor"] .progressive-blur-bottom'),
    '芝麻页底部必须加高渐进模糊层完整覆盖聊天输入框与底栏区域'
  );
  assert.ok(
    css.includes('width: calc(clamp(56px, calc((100vw - 44px) / 5), 72px) * 5 + 8px);'),
    '芝麻页聊天输入框宽度必须与五宫格底栏精确同源对齐'
  );
});

test('不变量 9（iOS 键盘不缩放 WebView 防抽屉卡顿）：Keyboard.resize 必须为 none，聊天框改用纯 GPU 变量平移', () => {
  const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  assert.equal(
    capCfg?.plugins?.Keyboard?.resize,
    'none',
    'capacitor.config.json 必须设置 plugins.Keyboard.resize = "none"，禁止 iOS 键盘弹出时强行压缩 WebView 高度引发抽屉重排卡顿'
  );

  const initSrc = fs.readFileSync(path.join(ROOT, 'src/utils/mobileInit.js'), 'utf8');
  assert.ok(
    initSrc.includes('export function initIosKeyboardOffset()') &&
      initSrc.includes('--ios-kb-height'),
    'mobileInit 必须同步 iOS 键盘高度到 --ios-kb-height 以供底部聊天输入框纯 GPU 上浮'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('var(--ios-kb-height, 0px)'),
    'iOS 底部聊天框必须通过 --ios-kb-height 做 GPU transform 平移，避免被键盘遮挡'
  );
});

test('不变量 10（iOS 左侧边缘滑动返回 + 防网页长按误选气泡）：边缘热区判定准确，非聊天区禁选字', () => {
  // 10a) 屏幕左边缘起手并右滑超过阈值 -> 触发返回
  assert.equal(
    shouldTriggerEdgeSwipeBack({ startX: 12, dx: 110, dy: 8, durationMs: 260, viewportWidth: 390 }),
    true
  );
  // 10b) 屏幕左边缘快速轻滑（高瞬时速度）-> 触发返回
  assert.equal(
    shouldTriggerEdgeSwipeBack({ startX: 16, dx: 52, dy: 4, durationMs: 90, viewportWidth: 390 }),
    true
  );
  // 10c) 屏幕中部起手右滑 -> 绝不误触发（保护指数横向翻页/图表拖动）
  assert.equal(
    shouldTriggerEdgeSwipeBack({ startX: 120, dx: 140, dy: 5, durationMs: 200, viewportWidth: 390 }),
    false
  );
  // 10d) 纵向滚动为主 -> 绝不误触发
  assert.equal(
    shouldTriggerEdgeSwipeBack({ startX: 10, dx: 40, dy: 90, durationMs: 200, viewportWidth: 390 }),
    false
  );

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.ok(
    appSrc.includes('registerIosEdgeSwipeBack('),
    'App.jsx 必须接入 iOS 左侧边缘滑动返回手势'
  );
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bhapticSelection\b[^}]*\}\s*from\s*['"]\.\/utils\/haptics['"]/,
    'App.jsx 调用 hapticSelection 必须显式导入，防止松手抛 ReferenceError 阻断 onBack()'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.ok(
    css.includes('html[data-platform="ios"] body') &&
      css.includes('-webkit-user-select: none;') &&
      css.includes('-webkit-touch-callout: none;'),
    'iOS 端非输入/非聊天区域必须禁用网页长按选字气泡，防止边缘滑动误弹拷贝/翻译菜单'
  );

  const swift = fs.readFileSync(
    path.join(ROOT, 'ios/App/App/NativeHapticsPlugin.swift'),
    'utf8'
  );
  assert.ok(
    swift.includes('UIScreenEdgePanGestureRecognizer') &&
      swift.includes('window.__iosNativeEdgeSwipe') &&
      swift.includes('scrollPan.require(toFail: edgePan)'),
    'iOS 原生桥接层必须挂载 UIScreenEdgePanGestureRecognizer 且让滚动容器让位，防止滑到一半被 cancel 弹回'
  );

  const mobileInitSrc = fs.readFileSync(path.join(ROOT, 'src/utils/mobileInit.js'), 'utf8');
  assert.ok(
    mobileInitSrc.includes('const commitLayerExit =') &&
      mobileInitSrc.includes("el.classList.add('is-edge-swiped-out');"),
    '左滑返回松手提交时必须滑出视口(+48px带走阴影)并加 is-edge-swiped-out 彻底移出渲染树防右侧闪烁'
  );
  assert.ok(
    css.includes('.apple-subpage-layer.is-edge-swiped-out') &&
      css.includes('html[data-platform="ios"] *::-webkit-scrollbar'),
    '必须隐藏移动端灰色滚动条并定义 is-edge-swiped-out 防闪烁类'
  );
});

test('不变量 11（列表缩略图与详情页分时单一真源实时同步）：详情拉出分时曲线必须回写并广播到列表', () => {
  const sparkSrc = fs.readFileSync(path.join(ROOT, 'src/services/sparklineService.js'), 'utf8');
  assert.ok(
    sparkSrc.includes('export function subscribeFundSparklines(') &&
      sparkSrc.includes('export function syncFundSparklineFromCurve(') &&
      sparkSrc.includes('notifyFundSparkListeners('),
    'sparklineService 必须提供 syncFundSparklineFromCurve 与 subscribeFundSparklines 单一真源同步能力'
  );

  const chartSrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/FundChart.jsx'), 'utf8');
  assert.ok(
    chartSrc.includes('syncFundSparklineFromCurve(fundCode, curve)'),
    'FundChart 拉出真实分时曲线后必须立即同步回写缩略图缓存'
  );

  const homeSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/portfolio/PortfolioHomeView.jsx'),
    'utf8'
  );
  assert.ok(
    homeSrc.includes('subscribeFundSparklines('),
    'PortfolioHomeView 必须订阅缩略图更新事件以与详情页保持实时同步'
  );
});

function createFakeSubpageLayer() {
  const classes = new Set(['apple-subpage-layer']);
  return {
    style: {
      transition: '',
      transform: '',
      pointerEvents: '',
    },
    classList: {
      add(cls) {
        classes.add(cls);
      },
      remove(cls) {
        classes.delete(cls);
      },
      contains(cls) {
        return classes.has(cls);
      },
    },
  };
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('不变量 12（R2 P0-1 回归锁）：设置二级页与详情页叠加 Modal 左滑绝不误挂 .is-edge-swiped-out 且二次返回闭环', async () => {
  // 12a) 正向白名单纯函数全矩阵验证
  assert.equal(
    resolveEdgeSwipeBackAction({
      backStackIds: [],
      settingsOpen: true,
      settingsSubPage: 'ai',
    }),
    'stay',
    '设置二级页退回首页必须返回 stay'
  );
  assert.equal(
    resolveEdgeSwipeBackAction({
      backStackIds: ['settings-page'],
      settingsOpen: true,
      settingsSubPage: 'alerts',
    }),
    'stay',
    '即使 modalBackStack 含 settings-page，设置二级页也必须返回 stay'
  );
  assert.equal(
    resolveEdgeSwipeBackAction({
      backStackIds: [],
      settingsOpen: true,
      settingsSubPage: 'root',
    }),
    'unmount',
    '设置首页且无上层模态时必须返回 unmount'
  );
  assert.equal(
    resolveEdgeSwipeBackAction({
      backStackIds: ['settings-page'],
      settingsOpen: true,
      settingsSubPage: 'root',
    }),
    'unmount',
    '设置首页且仅 settings-page 在栈中时必须返回 unmount'
  );
  for (const overlayCase of [
    { name: 'ImportPositionModal', patch: { hasImportModal: true } },
    { name: 'BatchTradeModal', patch: { hasBatchTrade: true } },
    { name: 'HistoricalPnlModal', patch: { hasHistoricalPnl: true } },
    { name: 'SesameHubModal', patch: { backStackIds: ['sesame-hub-modal'] } },
    { name: 'StrategySheet', patch: { backStackIds: ['advisor-strategy-sheet'] } },
  ]) {
    assert.equal(
      resolveEdgeSwipeBackAction({
        hasDetailFund: true,
        ...overlayCase.patch,
      }),
      'stay',
      `基金详情页上方叠加 ${overlayCase.name} 时必须返回 stay，禁止隐藏底层详情页`
    );
    assert.equal(
      resolveEdgeSwipeBackAction({
        settingsOpen: true,
        settingsSubPage: 'root',
        ...overlayCase.patch,
      }),
      'stay',
      `设置首页上方叠加 ${overlayCase.name} 时必须返回 stay，禁止隐藏底层设置页`
    );
  }
  assert.equal(
    resolveEdgeSwipeBackAction({ hasDetailFund: true }),
    'unmount',
    '基金详情页无叠加模态时必须返回 unmount'
  );
  assert.equal(
    resolveEdgeSwipeBackAction({}),
    'stay',
    '无任何可卸载子页时默认兜底返回 stay（正向白名单）'
  );

  // 12b) dispatchTopBackHandler 返回 true 时不提前 pop，确保连续返回有效
  const multiStepTrace = [];
  let stepStage = 'sub';
  const offMulti = pushBackHandler('multi-step-test', () => {
    if (stepStage === 'sub') {
      stepStage = 'root';
      multiStepTrace.push('back-to-root');
      return true;
    }
    multiStepTrace.push('close-root');
    offMulti();
    return true;
  });
  try {
    assert.equal(dispatchTopBackHandler(), true);
    assert.deepEqual(multiStepTrace, ['back-to-root']);
    assert.ok(getBackStackIds().includes('multi-step-test'), '返回 true 且未主动注销时不得提前 pop');
    assert.equal(dispatchTopBackHandler(), true);
    assert.deepEqual(multiStepTrace, ['back-to-root', 'close-root']);
    assert.equal(getBackStackIds().includes('multi-step-test'), false);
  } finally {
    popBackHandler('multi-step-test');
  }

  // 12c) 端到端行为回归：真实驱动 registerIosEdgeSwipeBack + window.__iosNativeEdgeSwipe
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  let layers = [];
  const listeners = new Map();
  globalThis.window = {
    innerWidth: 390,
    getSelection: () => ({ removeAllRanges() {} }),
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
  };
  globalThis.document = {
    querySelectorAll(selector) {
      return selector === '.apple-subpage-layer' ? layers : [];
    },
  };

  try {
    // 场景 A：设置二级页左滑退回首页（不位移、不挂 .is-edge-swiped-out）→ 二次左滑正常滑出关闭设置页
    const settingsLayer = createFakeSubpageLayer();
    layers = [settingsLayer];
    const stateA = { settingsOpen: true, settingsSubPage: 'ai' };
    const offSwipeA = registerIosEdgeSwipeBack({
      isIos: true,
      canGoBack: () => stateA.settingsOpen,
      onBack: (mode) => {
        if (mode === 'check') {
          return resolveEdgeSwipeBackAction({
            backStackIds: getBackStackIds(),
            settingsOpen: stateA.settingsOpen,
            settingsSubPage: stateA.settingsSubPage,
          });
        }
        if (stateA.settingsOpen) {
          if (stateA.settingsSubPage !== 'root') {
            stateA.settingsSubPage = 'root';
          } else {
            stateA.settingsOpen = false;
            layers = [];
          }
        }
      },
    });

    try {
      // 第一次左滑：二级页 -> 首页
      globalThis.window.__iosNativeEdgeSwipe.onStart();
      globalThis.window.__iosNativeEdgeSwipe.onMove(120);
      assert.equal(
        settingsLayer.style.transform,
        '',
        '设置二级页左滑过程中严禁把外层 .apple-subpage-layer 拖走'
      );
      globalThis.window.__iosNativeEdgeSwipe.onEnd(120, 500, false);
      await waitMs(220);

      assert.equal(stateA.settingsSubPage, 'root', '第一次左滑必须将设置页退回 root 首页');
      assert.equal(stateA.settingsOpen, true, '第一次左滑不得关闭设置页');
      assert.equal(
        settingsLayer.classList.contains('is-edge-swiped-out'),
        false,
        '设置二级页左滑退回首页后严禁给设置页外层挂 .is-edge-swiped-out 永久隐身'
      );
      assert.equal(settingsLayer.style.pointerEvents, '', '设置页外层必须保持可交互');

      // 第二次左滑：首页 -> 关闭设置页
      globalThis.window.__iosNativeEdgeSwipe.onStart();
      globalThis.window.__iosNativeEdgeSwipe.onMove(120);
      assert.equal(
        settingsLayer.style.transform,
        'translate3d(120px, 0, 0)',
        '设置首页左滑应正常跟手位移'
      );
      globalThis.window.__iosNativeEdgeSwipe.onEnd(120, 500, false);
      await waitMs(220);

      assert.equal(
        settingsLayer.classList.contains('is-edge-swiped-out'),
        true,
        '设置首页左滑关闭前应正常挂 .is-edge-swiped-out 防尾帧闪烁'
      );
      assert.equal(stateA.settingsOpen, false, '退回设置首页后再次左滑必须正常关闭设置页');
    } finally {
      offSwipeA();
    }

    // 场景 B：基金详情页叠加 ImportPositionModal 与 SesameHubModal 左滑，底层详情页绝不位移或隐身
    const fundLayer = createFakeSubpageLayer();
    layers = [fundLayer];
    const stateB = { detailFund: { code: '005827' }, importModal: { tab: 'manual' } };
    let sesameHubOpen = true;
    const offSesame = pushBackHandler('sesame-hub-modal', () => {
      sesameHubOpen = false;
      offSesame();
      return true;
    });

    const offSwipeB = registerIosEdgeSwipeBack({
      isIos: true,
      canGoBack: () =>
        getBackStackIds().length > 0 || Boolean(stateB.importModal || stateB.detailFund),
      onBack: (mode) => {
        if (mode === 'check') {
          return resolveEdgeSwipeBackAction({
            backStackIds: getBackStackIds(),
            hasImportModal: Boolean(stateB.importModal),
            hasDetailFund: Boolean(stateB.detailFund),
          });
        }
        if (dispatchTopBackHandler()) return;
        if (stateB.importModal) {
          stateB.importModal = null;
          return;
        }
        if (stateB.detailFund) {
          stateB.detailFund = null;
          layers = [];
        }
      },
    });

    try {
      // 第 1 次左滑：关闭顶层 SesameHubModal，底层基金详情页零位移、零隐身
      globalThis.window.__iosNativeEdgeSwipe.onStart();
      globalThis.window.__iosNativeEdgeSwipe.onMove(130);
      assert.equal(fundLayer.style.transform, '', '叠加 SesameHubModal 时不得拖动底层基金详情页');
      globalThis.window.__iosNativeEdgeSwipe.onEnd(130, 480, false);
      await waitMs(220);

      assert.equal(sesameHubOpen, false, '第 1 次左滑应关闭 SesameHubModal');
      assert.ok(stateB.detailFund, '底层基金详情页必须保持打开');
      assert.equal(
        fundLayer.classList.contains('is-edge-swiped-out'),
        false,
        '关闭 SesameHubModal 后严禁给底层基金详情页挂 .is-edge-swiped-out'
      );

      // 第 2 次左滑：关闭 ImportPositionModal，底层基金详情页仍零位移、零隐身
      globalThis.window.__iosNativeEdgeSwipe.onStart();
      globalThis.window.__iosNativeEdgeSwipe.onMove(130);
      assert.equal(fundLayer.style.transform, '', '叠加 ImportPositionModal 时不得拖动底层基金详情页');
      globalThis.window.__iosNativeEdgeSwipe.onEnd(130, 480, false);
      await waitMs(220);

      assert.equal(stateB.importModal, null, '第 2 次左滑应关闭 ImportPositionModal');
      assert.ok(stateB.detailFund, '底层基金详情页必须保持打开');
      assert.equal(
        fundLayer.classList.contains('is-edge-swiped-out'),
        false,
        '关闭 ImportPositionModal 后严禁给底层基金详情页挂 .is-edge-swiped-out'
      );
      assert.equal(fundLayer.style.pointerEvents, '', '底层基金详情页必须保持可交互');

      // 第 3 次左滑：已无上层 Modal，正常卸载基金详情页
      globalThis.window.__iosNativeEdgeSwipe.onStart();
      globalThis.window.__iosNativeEdgeSwipe.onMove(130);
      assert.equal(fundLayer.style.transform, 'translate3d(130px, 0, 0)');
      globalThis.window.__iosNativeEdgeSwipe.onEnd(130, 480, false);
      await waitMs(220);

      assert.equal(fundLayer.classList.contains('is-edge-swiped-out'), true);
      assert.equal(stateB.detailFund, null, '无叠加模态后左滑应正常关闭基金详情页');
    } finally {
      offSwipeB();
      popBackHandler('sesame-hub-modal');
    }
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }

  // 12d) 源码契约防退化断言
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.ok(
    appSrc.includes('resolveEdgeSwipeBackAction(') && appSrc.includes('getBackStackIds()'),
    'App.jsx onBack(check) 必须使用正向白名单 resolveEdgeSwipeBackAction 与 getBackStackIds()'
  );
  assert.equal(
    appSrc.includes('getBackStackSize() === 0 &&\n            settingsOpenRef.current'),
    false,
    'App.jsx 严禁退回 getBackStackSize() === 0 && settingsOpenRef.current 死分支'
  );

  const settingsSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/settings/SettingsPage.jsx'),
    'utf8'
  );
  assert.equal(
    settingsSrc.includes("pushBackHandler('settings-page'"),
    false,
    'SettingsPage.jsx 不得重复向全局模态栈注册 settings-page，设置页返回由 App.jsx 单一真源接管'
  );
});
