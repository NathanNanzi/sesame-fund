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
  SECTOR_LEAD_STOCK_MAP,
  DANMAKU_SOURCE_PROVIDERS,
  isSameBarPost,
  isOfficialOrMarketingPost,
  resolveDanmakuTarget,
  matchSectorBoardCode,
  sanitizeDanmakuText,
  classifyDanmakuSentiment,
  parseGbapiDanmakuJson,
  parseGbapiRepliesJson,
  parseGubaDanmakuHtml,
} = await import('../src/services/danmakuService.js');
const {
  DANMAKU_DENSITY_PRESETS,
  computeNextPulseDelayMs,
  calcIntervalCV,
} = await import('../src/utils/danmakuPulse.js');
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

test('v5.6.3 不变量 4（去人机味双层提纯）：原生身份硬剔除大V/自媒体/媒体号 + 二级实时回复清理表情代码', () => {
  // 普通散户（v_user_code='0'）必须放行，不得误杀
  assert.equal(
    isOfficialOrMarketingPost({
      post_top_status: 0,
      zmt_article: null,
      institution: null,
      v_user_code: '0',
      spec_column: '',
      notice_type: null,
      media_type: 0,
      cms_media_type: 0,
    }),
    false,
    '普通散户 v_user_code="0" 必须放行'
  );

  // 机构大V、自媒体长文、媒体号、专栏、公告全部硬剔除
  assert.equal(isOfficialOrMarketingPost({ v_user_code: '20200' }), true);
  assert.equal(isOfficialOrMarketingPost({ v_user_code: '31000', zmt_article: { ZMTBizType: 0 } }), true);
  assert.equal(isOfficialOrMarketingPost({ media_type: 1, v_user_code: '0' }), true);
  assert.equal(isOfficialOrMarketingPost({ spec_column: '7948', v_user_code: '0' }), true);
  assert.equal(isOfficialOrMarketingPost({ notice_type: '招募说明书更新', v_user_code: '0' }), true);

  // 营销号栏目体 / 新闻播报体 100% 拦截
  for (const spam of [
    '【收评|中证主要消费】中证主要消费微跌0.03%',
    '12月11【债市2点半】下午股市回升，债市上涨',
    '[雅风周报] | 2026-12-11：创业板指领跌1.58%',
    '炸锅！晶华微财务造假实锤，拟启动退市',
    '12月11日盘后｜谁在砸谁在接·不慌日记（第34期）',
  ]) {
    assert.equal(sanitizeDanmakuText(spam, { isReply: false }), '', `必须拦截营销/栏目体：${spam}`);
  }

  // 热帖二级实时回复：清理论坛表情 [滴汗]/[大笑] 和 "回复 xxx:" 前缀，完整保留活人口语
  const replies = parseGbapiRepliesJson({
    re: [
      { reply_id: 1, reply_text: '回复 股友A：是蟑螂哥，还章盟主[滴汗]', reply_publish_time: '2026-12-12 00:22:00' },
      { reply_id: 2, reply_text: '好难得哦，居然低开高走了[大笑]', reply_publish_time: '2026-12-12 00:25:00' },
      { reply_id: 3, reply_text: '666', reply_publish_time: '2026-12-12 00:26:00' },
    ],
  });
  assert.equal(replies.length, 2, '应剔除无意义水词 666，保留 2 条活人口语');
  assert.equal(replies[0].text, '是蟑螂哥，还章盟主');
  assert.equal(replies[1].text, '好难得哦，居然低开高走了');
  assert.equal(replies[1].sentiment, 'bull');
});

test('v5.6.3 不变量 5（非均匀泊松脉冲 CV 门禁 + 3 档密度梯度 + 设置页弹幕控制 + 纯文字无徽标）', () => {
  // 确定性伪随机生成器（LCG），验证三档密度的脉冲节律变异系数 CV 均脱离机械节拍器
  function makeRng(seed = 42) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  }

  const means = {};
  for (const density of ['sparse', 'balanced', 'dense']) {
    const rng = makeRng(density === 'sparse' ? 11 : density === 'balanced' ? 22 : 33);
    const gaps = [];
    let burst = 0;
    for (let i = 0; i < 120; i++) {
      const step = computeNextPulseDelayMs(density, burst, rng);
      gaps.push(step.delayMs);
      burst = step.nextBurstRemaining;
    }
    const cv = calcIntervalCV(gaps);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    means[density] = mean;
    assert.ok(
      cv >= 0.42 && cv <= 0.98,
      `${density} 档脉冲节律 CV=${cv} 必须落在 [0.42, 0.98] 区间（拒绝机械节拍器）`
    );
  }
  assert.ok(means.sparse > means.balanced && means.balanced > means.dense, '平均间隔必须严格满足 清爽 > 适中 > 热闹');
  assert.equal(DANMAKU_DENSITY_PRESETS.sparse.lanes, 2);
  assert.equal(DANMAKU_DENSITY_PRESETS.balanced.lanes, 3);
  assert.equal(DANMAKU_DENSITY_PRESETS.dense.lanes, 4);

  // 设置页弹幕设置与纯文字无微标校验
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/store/useSettingsStore.js'), 'utf8');
  const displayPanelSrc = fs.readFileSync(path.join(ROOT, 'src/components/settings/DisplayPrefsPanel.jsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(ROOT, 'src/components/chart/CommunityDanmakuOverlay.jsx'), 'utf8');

  assert.match(settingsSrc, /danmakuDensity:\s*'balanced'/);
  assert.match(settingsSrc, /setDanmakuDensity:/);
  // 文案已走 i18n：校验 key 被使用，且中英词典都补齐了对应词条
  assert.match(displayPanelSrc, /t\('settings\.danmaku\.title'\)/);
  const zhDict = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/zh-CN.js'), 'utf8');
  const enDict = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/en-US.js'), 'utf8');
  assert.match(zhDict, /'settings\.danmaku\.title':\s*'看盘实时弹幕设置'/);
  assert.match(enDict, /'settings\.danmaku\.title':/);
  assert.match(displayPanelSrc, /setDanmakuDensity/);
  assert.doesNotMatch(overlaySrc, /post_ip|刚刚|分钟前/, '弹幕气泡不得附带属地/时间现场徽标，保持纯文字极简');
});

test('v5.6.3 不变量 6（本吧精确匹配 + 板块股吧补全 + 可插拔多源）：跨吧串帖与财富号聚合贴 100% 剔除', () => {
  // 1) stockbar_code 精确校验：只留本吧，跨吧串帖与 cfhpl 财富号一律拒绝
  assert.equal(isSameBarPost({ stockbar_code: 'of005827' }, 'of005827'), true);
  assert.equal(isSameBarPost({ stockbar_code: 'of110022' }, 'of005827'), false, '跨吧串帖必须剔除');
  assert.equal(isSameBarPost({ stockbar_code: 'cfhpl' }, 'of005827'), false, '财富号评论吧聚合贴必须剔除');
  assert.equal(isSameBarPost({ stockbar_code: 'bk1036' }, 'bk1036'), true);
  assert.equal(isSameBarPost({ stockbar_code: '688981' }, 'bk1036'), false, '板块吧不得混入个股吧串帖');
  assert.equal(isSameBarPost({ stockbar_code: '' }, 'bk1036'), false, '无归属字段的一律拒绝');

  // 2) 端到端解析：模拟东财真实混入 19 条跨吧、1 条本吧的场景
  const mixed = {
    re: [
      { post_top_status: 0, stockbar_code: '300345', stockbar_name: '华民股份吧', v_user_code: '0', post_title: '十月份改造十四台单晶硅炉后', post_id: 1 },
      { post_top_status: 0, stockbar_code: 'cfhpl', stockbar_name: '财富号评论吧', v_user_code: '0', post_title: '深夜三大反转事件', post_id: 2 },
      { post_top_status: 0, stockbar_code: 'bk1036', stockbar_name: '半导体吧', v_user_code: '0', post_title: '先砸1750，再砸1350附近，丢掉幻想吧', post_id: 3 },
    ],
  };
  const strict = parseGbapiDanmakuJson(mixed, { expectedBarCode: 'bk1036' });
  assert.equal(strict.length, 1, '严格本吧过滤后只能保留半导体吧那 1 条');
  assert.match(strict[0].text, /先砸1750/);

  const loose = parseGbapiDanmakuJson(mixed);
  assert.equal(loose.length, 2, '不传 expectedBarCode 时仍剔除 cfhpl，但会混入其他股票吧（旧 bug 复现对比）');

  // 3) 板块龙头股补全映射覆盖全部热门板块
  for (const code of ['bk1036', 'bk0800', 'bk0477', 'bk0473', 'bk0732', 'bk1033', 'bk0465', 'bk1090']) {
    assert.ok(SECTOR_LEAD_STOCK_MAP[code], `板块 ${code} 必须具备龙头股补全映射`);
    assert.match(SECTOR_LEAD_STOCK_MAP[code].code, /^\d{6}$/, '龙头股必须是 6 位代码');
  }

  // 4) 可插拔多源注册表：标准契约 + 优先级排序 + 当前双东财通道
  assert.ok(Array.isArray(DANMAKU_SOURCE_PROVIDERS) && DANMAKU_SOURCE_PROVIDERS.length >= 2);
  for (const p of DANMAKU_SOURCE_PROVIDERS) {
    assert.ok(p.id && p.label, '每个数据源必须有 id 与 label');
    assert.equal(typeof p.fetchBar, 'function', '每个数据源必须实现 fetchBar(barCode, opts)');
    assert.ok(Number.isFinite(p.priority), '每个数据源必须有数字 priority');
  }
  assert.equal(DANMAKU_SOURCE_PROVIDERS[0].id, 'eastmoney-gbapi', '首选必须是免滑块纯 JSON 主源');
  assert.ok(
    DANMAKU_SOURCE_PROVIDERS.some((p) => p.id === 'eastmoney-guba-html'),
    '必须保留 HTML 备源做第二层降级'
  );

  // 5) 源码级防回归：热帖回复只能从本吧贴子拉，杜绝跑题
  const svcSrc = fs.readFileSync(path.join(ROOT, 'src/services/danmakuService.js'), 'utf8');
  assert.match(svcSrc, /isSameBarPost\(p, barCode\)/, '热帖筛选必须带本吧校验');
  assert.match(svcSrc, /fillFromSectorStocks/, '板块冷清时必须走股吧补全');
  assert.match(svcSrc, /loadRetainedDanmaku/, '必须保留 24h 本地留存第三层兜底');
});

test('v5.6.3 不变量 7（供给覆盖铁律）：大盘 bar 前缀实测校正 + 标的族共享池 100% 覆盖空/冷标的', async () => {
  const { DANMAKU_FAMILY_GROUPS, DANMAKU_FAMILY_INDEX, getDanmakuFamilyPeers, resolveFundBarCode } =
    await import('../src/services/danmakuService.js');

  // 1) 港美股大盘必须用境内跟踪 ETF 裸码（实测 of 前缀回 0 条，是「纳指弹幕全没」的根因）
  for (const id of ['usIXIC', 'usNDX', 'usINX', 'usDJI', 'hkHSTECH', 'hkHSI']) {
    const bar = INDEX_GUBA_BAR_MAP[id].barCode;
    assert.doesNotMatch(bar, /^of/, `${id} 不得使用 of 前缀（场外基金空间，会拉回 0 条）`);
    assert.match(bar, /^\d{6}$/, `${id} 必须用 6 位境内 ETF 裸码`);
  }
  // A 股指数必须用 zssh/zssz 前缀
  for (const id of ['sh000001', 'sz399001', 'sz399006', 'sh000300', 'sh000688', 'sh000905']) {
    assert.match(INDEX_GUBA_BAR_MAP[id].barCode, /^zss[hz]/, `${id} 必须用 zssh/zssz 前缀`);
  }

  // 2) 6 位代码 → 讨论吧 解析规则：场内 ETF 用 sh/sz，场外基金用 of
  assert.equal(resolveFundBarCode('512480'), 'sh512480');
  assert.equal(resolveFundBarCode('588200'), 'sh588200');
  assert.equal(resolveFundBarCode('159920'), 'sz159920');
  assert.equal(resolveFundBarCode('005827'), 'of005827');
  assert.equal(resolveFundBarCode('abc'), '');

  // 3) 普查中实测空屏(0条)的 11 个标的，必须全部落在至少一个标的族里
  const emptyBars = [
    '513400', '513180', 'bk1037', 'bk0478', 'bk0800', 'bk1033',
    'bk0428', 'bk0448', 'bk0737', 'bk0437', 'bk1090',
  ];
  for (const bar of emptyBars) {
    assert.ok(
      getDanmakuFamilyPeers(bar).length > 0,
      `空屏标的 ${bar} 必须配置同族借量（否则该页面必然空屏）`
    );
  }

  // 4) 族成员不得互相污染：每个 bar 只能属于自己所属的族，peer 不含自身
  for (const [bar] of DANMAKU_FAMILY_INDEX) {
    const peers = getDanmakuFamilyPeers(bar);
    assert.equal(peers.includes(bar), false, `${bar} 的同族列表不得包含自身`);
  }

  // 5) 半导体族 / 白酒族 / 美股宽基族 必须按实测数据正确分组
  const findGroup = (id) => DANMAKU_FAMILY_GROUPS.find((g) => g.id === id);
  assert.ok(findGroup('semi').members.includes('bk1036'));
  assert.ok(findGroup('semi').members.includes('688981'), '半导体族必须含中芯国际（实测 12 条）');
  assert.ok(findGroup('liquor').members.includes('of161725'), '白酒族必须含招商白酒');
  assert.ok(findGroup('us_equity').members.includes('513100'), '美股宽基族必须含纳指ETF');
  assert.ok(findGroup('us_equity').members.includes('513400'), '道指(空屏)必须能向美股宽基族借量');

  // 6) 源码级防回归：分层召回三层必须齐全，且宽基层存在
  const svcSrc = fs.readFileSync(path.join(ROOT, 'src/services/danmakuService.js'), 'utf8');
  assert.match(svcSrc, /getDanmakuFamilyPeers/, '必须接入同族借量');
  assert.match(svcSrc, /大盘情绪/, '必须保留宽基市场氛围兜底层');
  assert.match(svcSrc, /同族共振/, '必须标记同族借量来源');
  assert.doesNotMatch(svcSrc, /of513100|of513180|of513500|of513400/, '禁止再出现港美股 of 前缀错误映射');
});
