/**
 * 首屏体积预算不变量
 *
 * 背景：千万级用户里大头是千元安卓机 + 弱网，首屏 JS 每多 100KB 都是真实流失。
 * 本测试把「首屏不许变胖」变成一条会失败的 CI 断言，防止后续 PR 悄悄把大库塞回首屏。
 *
 * 两种模式：
 *   - dist/ 已构建：直接量真实产物（首屏 JS/CSS 预算 + echarts 必须不在首屏）；
 *   - dist/ 未构建（CI 单测先于 build 执行）：退化为源码级断言，保证拆包结构不被改坏。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const INDEX_HTML = path.join(DIST, 'index.html');
const HAS_DIST = fs.existsSync(INDEX_HTML);

// 预算（留出约 15% 余量，超过即判定退化）
const BUDGET = {
  firstScreenJsGzip: 380 * 1024, // 实测 2025-12：316 KB
  firstScreenJsRaw: 1100 * 1024, // 实测 2025-12：966 KB
  firstScreenCssGzip: 70 * 1024, // 实测 2025-12：47 KB
  singleFirstScreenJs: 260 * 1024, // 实测 2025-12：204 KB（vendor-glisse）
  echartsChunk: 640 * 1024, // 实测 2025-12：567 KB
};

function firstScreenAssets() {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  return [...new Set(html.match(/assets\/[A-Za-z0-9_.-]+\.(?:js|css)/g) || [])];
}

test('拆包不变量 1：dist 已构建时，首屏 JS 体积必须在预算内', { skip: !HAS_DIST && 'dist 未构建，跳过产物测量' }, () => {
  const refs = firstScreenAssets();
  assert.ok(refs.length > 0, 'index.html 未引用任何资源');

  let jsRaw = 0;
  let jsGzip = 0;
  let maxJs = 0;
  let maxJsFile = '';

  for (const rel of refs) {
    if (!rel.endsWith('.js')) continue;
    const buf = fs.readFileSync(path.join(DIST, rel));
    jsRaw += buf.length;
    jsGzip += zlib.gzipSync(buf, { level: 9 }).length;
    if (buf.length > maxJs) {
      maxJs = buf.length;
      maxJsFile = rel;
    }
  }

  assert.ok(
    jsGzip <= BUDGET.firstScreenJsGzip,
    `首屏 JS gzip ${(jsGzip / 1024).toFixed(1)} KB 超出预算 ${(BUDGET.firstScreenJsGzip / 1024).toFixed(0)} KB`
  );
  assert.ok(
    jsRaw <= BUDGET.firstScreenJsRaw,
    `首屏 JS 原始 ${(jsRaw / 1024).toFixed(1)} KB 超出预算 ${(BUDGET.firstScreenJsRaw / 1024).toFixed(0)} KB`
  );
  assert.ok(
    maxJs <= BUDGET.singleFirstScreenJs,
    `首屏最大单 JS（${maxJsFile}）${(maxJs / 1024).toFixed(1)} KB 超出预算 ${(BUDGET.singleFirstScreenJs / 1024).toFixed(0)} KB`
  );
});

test('拆包不变量 2：dist 已构建时，首屏 CSS 体积必须在预算内', { skip: !HAS_DIST && 'dist 未构建，跳过产物测量' }, () => {
  let cssGzip = 0;
  for (const rel of firstScreenAssets()) {
    if (!rel.endsWith('.css')) continue;
    cssGzip += zlib.gzipSync(fs.readFileSync(path.join(DIST, rel)), { level: 9 }).length;
  }
  assert.ok(
    cssGzip <= BUDGET.firstScreenCssGzip,
    `首屏 CSS gzip ${(cssGzip / 1024).toFixed(1)} KB 超出预算 ${(BUDGET.firstScreenCssGzip / 1024).toFixed(0)} KB`
  );
});

test('拆包不变量 3：echarts 绝不允许回流到首屏', { skip: !HAS_DIST && 'dist 未构建，跳过产物测量' }, () => {
  const refs = firstScreenAssets();
  const echartsInFirstScreen = refs.filter((r) => /echarts|zrender/i.test(r));
  assert.deepEqual(
    echartsInFirstScreen,
    [],
    `echarts 出现在首屏资源里：${echartsInFirstScreen.join(', ')}（图表只在详情/行情页用，必须 lazy）`
  );

  // echarts 依然要被单独打成一个可用 chunk，且本身不超预算
  const echartsChunks = fs
    .readdirSync(path.join(DIST, 'assets'))
    .filter((f) => /^vendor-echarts.*\.js$/.test(f));
  assert.equal(echartsChunks.length, 1, 'echarts 必须独立成单个 vendor chunk');
  const size = fs.statSync(path.join(DIST, 'assets', echartsChunks[0])).size;
  assert.ok(
    size <= BUDGET.echartsChunk,
    `echarts chunk ${(size / 1024).toFixed(1)} KB 超出预算 ${(BUDGET.echartsChunk / 1024).toFixed(0)} KB`
  );
});

test('拆包不变量 4：重页面必须全部走 lazy，不许退回静态 import', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  const mustBeLazy = [
    'components/portfolio/ProfitAnalysisPage',
    'components/watchlist/WatchlistView',
    'components/advisor/AdvisorView',
    'components/market/MarketView',
    'components/calendar/ProfitCalendarView',
    'components/detail/FundDetailPage',
    'components/market/IndexDetailPage',
    'components/market/SectorDetailPage',
    'components/portfolio/ImportPositionModal',
    'components/portfolio/BatchTradeModal',
    'components/portfolio/HistoricalPnlModal',
    'components/settings/SettingsPage',
  ];

  for (const mod of mustBeLazy) {
    assert.ok(
      app.includes(`lazy(() => import('./${mod}'))`),
      `${mod} 必须使用 React.lazy 动态加载，否则会重新进入首屏`
    );
    assert.ok(
      !new RegExp(`^import\\s+\\w+\\s+from\\s+'\\./${mod.replace(/[/]/g, '\\/')}'`, 'm').test(app),
      `${mod} 不得再被静态 import 到 App.jsx`
    );
  }

  // 「持有」首页是首屏内容，必须保持静态 import（lazy 它只会多一次往返）
  assert.ok(
    app.includes("import PortfolioHomeView from './components/portfolio/PortfolioHomeView';"),
    'PortfolioHomeView 是首屏内容，必须静态 import'
  );

  // lazy 必须被 Suspense 接住，否则首次加载会白屏
  assert.ok(app.includes('<Suspense'), 'lazy 组件必须由 Suspense 包裹');
});

test('拆包不变量 5：vendor 必须按库分离，且 echarts 单独成 chunk', () => {
  const vite = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');

  assert.match(vite, /manualChunks/, 'vite 必须配置 manualChunks 做 vendor 分离');
  assert.match(vite, /vendor-echarts/, 'echarts 必须独立 chunk，避免回流首屏');
  assert.match(vite, /vendor-react/, 'react/react-dom 必须独立 chunk，保证长缓存命中');
  assert.match(
    vite,
    /chunkSizeWarningLimit:\s*600/,
    '单 chunk 警告阈值必须锁在 600KB，超过即视为退化'
  );
});

test('拆包不变量 6：必须存在首屏后的空闲预取，拆包不能以体验退化为代价', () => {
  const prefetchPath = path.join(ROOT, 'src/utils/prefetchTabs.js');
  assert.ok(fs.existsSync(prefetchPath), '缺少 src/utils/prefetchTabs.js');

  const prefetch = fs.readFileSync(prefetchPath, 'utf8');
  assert.match(prefetch, /requestIdleCallback/, '预取必须走空闲回调，不能和首屏抢带宽');
  assert.match(prefetch, /catch\(\(\)\s*=>\s*\{\}\)|catch\s*\{/, '预取失败必须静默，不能影响用户操作');

  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /prefetchDeferredChunks/, 'App 必须在首屏后调用空闲预取');
});
