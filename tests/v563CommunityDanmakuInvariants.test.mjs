import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

const {
  INDEX_GUBA_BAR_MAP,
  resolveDanmakuTarget,
  sanitizeDanmakuText,
  classifyDanmakuSentiment,
  parseGubaDanmakuHtml,
} = await import('../src/services/danmakuService.js');
const { CORE_INDICES } = await import('../src/services/marketDataService.js');
const { NATIVE_PROXY_ROUTES } = await import('../src/services/httpClient.js');

test('v5.6.3 不变量 1（全量大盘与基金吧映射）：12 只核心指数 100% 覆盖且基金映射精准安全', () => {
  for (const idx of CORE_INDICES) {
    assert.ok(INDEX_GUBA_BAR_MAP[idx.id], `核心指数 ${idx.id} (${idx.name}) 必须具备明确讨论吧映射`);
    const resolved = resolveDanmakuTarget({ kind: 'index', id: idx.id, code: idx.code, name: idx.name });
    assert.ok(resolved?.barCode, `指数 ${idx.id} 必须解析出有效 barCode`);
    assert.match(resolved.sourceName, /东方财富/);
  }

  const fundTarget = resolveDanmakuTarget({ kind: 'fund', code: '005827', name: '易方达蓝筹精选' });
  assert.equal(fundTarget?.barCode, 'of005827');
  assert.match(fundTarget?.sourceName || '', /易方达蓝筹精选/);

  assert.equal(resolveDanmakuTarget({ kind: 'fund', code: 'abc' }), null, '非法基金代码必须安全返回 null');
});

test('v5.6.3 不变量 2（双模式解析与强清洗）：剔除置顶/活动/公告/引流广告，保留真基友发言并准确分类情绪', () => {
  // 1) 单条清洗与情绪分类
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

  // 超长标题自动截断 ≤ 32 字符
  const longText = sanitizeDanmakuText('这是一条非常非常长非常非常长非常非常长非常非常长的真实基民讨论发言用来测试自动截断上限保护');
  assert.ok(longText.length <= 32 && longText.endsWith('…'));

  // 2) SSR JSON 模板解析（大盘股吧）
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

  // 3) 纯 HTML 列表模板解析（基金吧）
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

test('v5.6.3 不变量 3（默认关闭、双页面接入、120Hz 全穿透样式与 HTTPS ATS 合规）', () => {
  // 1) 代理路由严格 HTTPS
  const gubaRoute = NATIVE_PROXY_ROUTES.find((r) => r.prefix === '/api/guba');
  assert.ok(gubaRoute, 'httpClient 必须注册 /api/guba 原生路由');
  assert.equal(gubaRoute.target, 'https://guba.eastmoney.com');
  assert.ok(gubaRoute.headers?.Referer?.startsWith('https://'));

  // 2) 基金详情页与大盘指数页默认关闭并挂载弹幕开关与覆盖层
  const fundChartSrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/FundChart.jsx'), 'utf8');
  const idxPageSrc = fs.readFileSync(path.join(ROOT, 'src/components/market/IndexDetailPage.jsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/CommunityDanmakuOverlay.jsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');

  assert.match(fundChartSrc, /useState\(false\).*默认关闭/);
  assert.match(fundChartSrc, /<DanmakuToggleButton/);
  assert.match(fundChartSrc, /<CommunityDanmakuOverlay/);

  assert.match(idxPageSrc, /useState\(false\).*默认关闭/);
  assert.match(idxPageSrc, /<DanmakuToggleButton/);
  assert.match(idxPageSrc, /<CommunityDanmakuOverlay/);

  // 3) 弹幕组件在关闭时直接短路，0 静默网络请求
  assert.match(overlaySrc, /if\s*\(!enabled\)\s*\{[\s\S]*?return undefined;/);
  assert.match(overlaySrc, /if\s*\(!enabled\)\s*return null;/);

  // 4) CSS 全穿透、纯 GPU translate3d 与 prefers-reduced-motion 降级
  assert.match(cssSrc, /\.danmaku-overlay-stage\s*\{[\s\S]*?pointer-events:\s*none/);
  assert.match(cssSrc, /@keyframes danmaku-glide[\s\S]*?translate3d/);
  assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.danmaku-flying/);
});
