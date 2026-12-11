import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
};

const ROOT = path.resolve(import.meta.dirname, '..');

const {
  INDEX_GUBA_BAR_MAP,
  MAX_DANMAKU_CHARS,
  resolveDanmakuTarget,
  matchSectorBoardCode,
  sanitizeDanmakuText,
  classifyDanmakuSentiment,
  parseGbapiDanmakuJson,
  parseGubaDanmakuHtml,
} = await import('../src/services/danmakuService.js');
const { CORE_INDICES } = await import('../src/services/marketDataService.js');
const { NATIVE_PROXY_ROUTES } = await import('../src/services/httpClient.js');

test('v5.6.3 不变量 1（全量大盘、基金与行业/概念板块精准映射）：12 指数全覆盖，板块支持静态+动态目录+热门基金兜底', () => {
  for (const idx of CORE_INDICES) {
    assert.ok(INDEX_GUBA_BAR_MAP[idx.id], `核心指数 ${idx.id} (${idx.name}) 必须具备明确讨论吧映射`);
    const resolved = resolveDanmakuTarget({ kind: 'index', id: idx.id, code: idx.code, name: idx.name });
    assert.ok(resolved?.barCode, `指数 ${idx.id} 必须解析出有效 barCode`);
    assert.match(resolved.sourceName, /东方财富/);
  }

  const fundTarget = resolveDanmakuTarget({ kind: 'fund', code: '005827', name: '易方达蓝筹精选混合' });
  assert.equal(fundTarget?.barCode, 'of005827');
  assert.equal(fundTarget?.sourceName, '东方财富 · 易方达蓝筹精选基金吧');
  assert.equal(resolveDanmakuTarget({ kind: 'fund', code: 'abc' }), null, '非法基金代码必须安全返回 null');

  // 行业与概念板块映射：静态高频表 + 动态东财目录 + 冷门概念热门基金兜底
  const semi = resolveDanmakuTarget({ kind: 'sector', name: '半导体及元件' });
  assert.equal(semi?.barCode, 'bk1036');
  const ai = resolveDanmakuTarget({ kind: 'sector', name: '人工智能概念' });
  assert.equal(ai?.barCode, 'bk0800');

  const dynamicCatalog = [
    { code: 'BK1562', name: '人工景区' },
    { code: 'BK1185', name: '冰雪经济' },
  ];
  const dynamicHit = matchSectorBoardCode('冰雪经济概念', dynamicCatalog);
  assert.equal(dynamicHit?.barCode, 'bk1185');

  const nicheFallback = resolveDanmakuTarget({
    kind: 'sector',
    name: '超冷门自造细分概念XYZ',
    boardCatalog: dynamicCatalog,
    fallbackFundCode: '014854',
    fallbackFundName: '嘉实中证半导体指数增强A',
  });
  assert.equal(nicheFallback?.barCode, 'of014854', '冷门概念无独立板块吧时应平滑兜底至该板块热门基金吧');
});

test('v5.6.3 不变量 2（长弹幕完整不截断 + 强清洗）：3–56 字原样完整保留零省略号，超长小作文与广告直接过滤', () => {
  assert.equal(sanitizeDanmakuText('【瓜分好礼】参与活动瓜分3000元奖励'), '');
  assert.equal(sanitizeDanmakuText('易方达蓝筹更新招募说明书(2026年12月更新)'), '');
  assert.equal(sanitizeDanmakuText('加我微信免费领牛股群'), '');
  assert.equal(sanitizeDanmakuText('$恒生科技ETF华夏(SH513180)$'), '');
  assert.equal(sanitizeDanmakuText('基金'), '');

  const bullLine = sanitizeDanmakuText('今天半导体大涨吃肉，准备逢跌再加仓！');
  const bearLine = sanitizeDanmakuText('死基今天又跌创新低，被套麻了想割肉');
  assert.equal(classifyDanmakuSentiment(bullLine), 'bull');
  assert.equal(classifyDanmakuSentiment(bearLine), 'bear');
  assert.equal(classifyDanmakuSentiment('大家下午准备怎么操作呢'), 'neutral');

  // 42 字中长真人弹幕必须完整保留，绝不可截断加省略号
  const midLong = '定投消费等回暖结果消费启动了经理又偷偷换成科技股，这波操作真把老基民看傻眼了';
  assert.ok(midLong.length > 32 && midLong.length <= MAX_DANMAKU_CHARS);
  assert.equal(sanitizeDanmakuText(midLong), midLong, '3–56 字弹幕必须 100% 完整保留，不得截断省略');

  // 超过 MAX_DANMAKU_CHARS (56 字) 的长篇小作文直接过滤丢弃，绝不半截上屏
  const essay = '这是一篇超过五十六个字的超长篇小作文复盘分析文章，用来严格验证我们绝对不会把长弹幕硬生生截成半截带省略号飘过去吊人胃口，而是直接过滤掉';
  assert.ok(essay.length > MAX_DANMAKU_CHARS);
  assert.equal(sanitizeDanmakuText(essay), '', '超过字数上限的长文必须直接过滤而非截断半截');

  // gbapi 纯 JSON 主源解析 + 滑块验证页安全识别拦截
  const gbapiItems = parseGbapiDanmakuJson({
    re: [
      { post_id: 101, post_top_status: 2, user_nickname: '官方', post_title: '置顶活动', post_publish_time: '2026-12-11 10:00:00' },
      { post_id: 102, post_top_status: 0, user_nickname: '基友甲', post_title: '今天半导体大涨吃肉，准备继续格局！', post_publish_time: '2026-12-11 14:22:20' },
      { post_id: 103, post_top_status: 0, user_nickname: '基友乙', post_title: '下周有可能回落5毛啊', post_publish_time: '2026-12-11 17:21:00' },
    ],
  });
  assert.equal(gbapiItems.length, 2, 'gbapi JSON 必须精准剔除 post_top_status=2 置顶帖并保留今日留存发言');
  assert.equal(gbapiItems[0].sentiment, 'bull');
  assert.equal(gbapiItems[1].sentiment, 'bear');
  assert.deepEqual(
    parseGubaDanmakuHtml('<!DOCTYPE html><html><head><title>身份核实</title></head><body></body></html>'),
    [],
    'HTML 备源遇到东财滑块验证页必须安全识别并返回空数组'
  );

  // SSR JSON 模板解析（大盘股吧/板块吧）
  const mockJsonHtml = `<script>var article_list={"re":[
    {"post_id":1,"post_top_status":1,"user_nickname":"官方","post_title":"置顶活动帖不应该出现","post_publish_time":"2026-12-12 01:00:00"},
    {"post_id":2,"post_top_status":0,"user_nickname":"基友A","post_title":"底部确立，下周起飞吃肉！","post_publish_time":"2026-12-12 01:14:26"},
    {"post_id":3,"post_top_status":0,"user_nickname":"基友B","post_title":"底部确立，下周起飞吃肉！","post_publish_time":"2026-12-12 01:14:28"},
    {"post_id":4,"post_top_status":0,"user_nickname":"广告号","post_title":"加微进群免费领内部策略","post_publish_time":"2026-12-12 01:14:30"},
    {"post_id":5,"post_top_status":0,"user_nickname":"基友C","post_title":"尾盘又跳水了，这波真的绿了","post_publish_time":"2026-12-12 01:15:00"}
  ]};</script>`;
  const jsonItems = parseGubaDanmakuHtml(mockJsonHtml);
  assert.equal(jsonItems.length, 2, '应剔除置顶、广告并去重同义复读');
  assert.equal(jsonItems[0].sentiment, 'bull');
  assert.equal(jsonItems[1].sentiment, 'bear');

  // 纯 HTML 列表模板解析（基金吧）
  const mockFundHtml = `
    <a href="/news,of005827,1.html" title="【瓜分好礼】观星辨时序">...</a>
    <a href="/news,of005827,2.html" title="定投消费等回暖，换科技什么操作">...</a>
    <a href="/news,of005827,3.html" title="死基今天又跌，肯定又创新低">...</a>
    <a href="/news,of005827,4.html" title="天天基金社区管理规则">...</a>
  `;
  const htmlItems = parseGubaDanmakuHtml(mockFundHtml);
  assert.equal(htmlItems.length, 2);
  assert.match(htmlItems[0].text, /定投消费/);
  assert.equal(htmlItems[1].sentiment, 'bear');
});

test('v5.6.3 不变量 3（全局持久化开关、三页面联动接入、无截断 120Hz 全穿透样式与 HTTPS ATS 合规）', () => {
  // 1) 代理路由严格 HTTPS（含 gbapi 免滑块主源、emsearch 板块联想与 guba 备源）
  const gbapiRoute = NATIVE_PROXY_ROUTES.find((r) => r.prefix === '/api/gbapi');
  assert.ok(gbapiRoute, 'httpClient 必须注册 /api/gbapi 免滑块主源路由');
  assert.equal(gbapiRoute.target, 'https://gbapi.eastmoney.com');
  const gubaRoute = NATIVE_PROXY_ROUTES.find((r) => r.prefix === '/api/guba');
  assert.ok(gubaRoute, 'httpClient 必须注册 /api/guba 原生路由');
  assert.equal(gubaRoute.target, 'https://guba.eastmoney.com');
  assert.ok(gubaRoute.headers?.Referer?.startsWith('https://'));

  // 2) 全局持久化开关默认关闭，且基金详情、大盘指数、行业/概念板块三端共享 useSettingsStore.danmakuEnabled
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/store/useSettingsStore.js'), 'utf8');
  const fundChartSrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/FundChart.jsx'), 'utf8');
  const idxPageSrc = fs.readFileSync(path.join(ROOT, 'src/components/market/IndexDetailPage.jsx'), 'utf8');
  const secPageSrc = fs.readFileSync(path.join(ROOT, 'src/components/market/SectorDetailPage.jsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/CommunityDanmakuOverlay.jsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');

  assert.match(settingsSrc, /danmakuEnabled:\s*false/);
  assert.match(settingsSrc, /setDanmakuEnabled:/);

  for (const [label, src] of [
    ['FundChart', fundChartSrc],
    ['IndexDetailPage', idxPageSrc],
    ['SectorDetailPage', secPageSrc],
  ]) {
    assert.match(src, /s\.danmakuEnabled/, `${label} 必须绑定全局 useSettingsStore.danmakuEnabled`);
    assert.match(src, /s\.setDanmakuEnabled/, `${label} 必须绑定全局 useSettingsStore.setDanmakuEnabled`);
    assert.match(src, /<DanmakuToggleButton/, `${label} 必须挂载弹幕开关按钮`);
    assert.match(src, /<CommunityDanmakuOverlay/, `${label} 必须挂载弹幕覆盖层`);
  }
  assert.match(secPageSrc, /kind="sector"/, 'SectorDetailPage 必须以 kind="sector" 拉取板块弹幕');

  // 3) 关闭时短路零请求
  assert.match(overlaySrc, /if\s*\(!enabled\)\s*\{[\s\S]*?return undefined;/);
  assert.match(overlaySrc, /if\s*\(!enabled\)\s*return null;/);

  // 4) CSS 完整飘屏无截断、全穿透、纯 GPU translate3d 与 prefers-reduced-motion 降级
  assert.match(cssSrc, /\.danmaku-overlay-stage\s*\{[\s\S]*?pointer-events:\s*none/);
  assert.match(cssSrc, /\.danmaku-flying\s*\{[\s\S]*?width:\s*max-content;[\s\S]*?max-width:\s*none;[\s\S]*?overflow:\s*visible;/);
  assert.match(cssSrc, /@keyframes danmaku-glide[\s\S]*?translate3d/);
  assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.danmaku-flying/);
});
