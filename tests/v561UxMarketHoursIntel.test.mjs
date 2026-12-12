import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getChinaTimeParts,
  getMarketEstimationPhase,
  isIntradayEstimationAllowed,
  isValidLiveEstimation,
} from '../src/utils/marketHours.js';
import { computeHoldingRow, summarizePortfolio } from '../src/utils/portfolioMetrics.js';
import { buildDailyPortfolioSeries } from '../src/utils/profitAnalysisCore.js';
import {
  shouldShowIdleSuggestions,
  IDLE_SUGGESTIONS_THRESHOLD_MS,
} from '../src/utils/sesameSuggestionsEngine.js';

// 构造东八区精确时间戳（例如 '2026-12-11T01:06:00+08:00'）
const cnTime = (isoWithOffset) => new Date(isoWithOffset).getTime();

// 模拟 localStorage 以便直接测试 useChatStore
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
};

const { default: useChatStore } = await import('../src/store/useChatStore.js');

test('不变量 1：A股交易时段与盘中估算时间边界（00:00–09:29盘前、09:30–15:00盘中、15:01–23:59盘后、周末休盘）', () => {
  // 2026-12-11 是周五
  const t0000 = cnTime('2026-12-11T00:00:00+08:00');
  const t0106 = cnTime('2026-12-11T01:06:00+08:00'); // 线上截图真实现场
  const t0929 = cnTime('2026-12-11T09:29:59+08:00');
  const t0930 = cnTime('2026-12-11T09:30:00+08:00');
  const t1500 = cnTime('2026-12-11T15:00:00+08:00');
  const t1501 = cnTime('2026-12-11T15:01:00+08:00');
  const t2359 = cnTime('2026-12-11T23:59:00+08:00');
  const tSat = cnTime('2026-12-12T10:30:00+08:00');
  const tSun = cnTime('2026-12-13T14:00:00+08:00');

  assert.equal(getChinaTimeParts(t0106).dateStr, '2026-12-11');
  assert.equal(getMarketEstimationPhase(t0000), 'pre_open');
  assert.equal(getMarketEstimationPhase(t0106), 'pre_open');
  assert.equal(getMarketEstimationPhase(t0929), 'pre_open');
  assert.equal(getMarketEstimationPhase(t0930), 'intraday');
  assert.equal(getMarketEstimationPhase(t1500), 'intraday');
  assert.equal(getMarketEstimationPhase(t1501), 'post_close');
  assert.equal(getMarketEstimationPhase(t2359), 'post_close');
  assert.equal(getMarketEstimationPhase(tSat), 'closed_holiday');
  assert.equal(getMarketEstimationPhase(tSun), 'closed_holiday');

  assert.equal(isIntradayEstimationAllowed(t0000), false);
  assert.equal(isIntradayEstimationAllowed(t0106), false);
  assert.equal(isIntradayEstimationAllowed(t0929), false);
  assert.equal(isIntradayEstimationAllowed(t0930), true);
  assert.equal(isIntradayEstimationAllowed(t1500), true);
  assert.equal(isIntradayEstimationAllowed(t1501), true);
  assert.equal(isIntradayEstimationAllowed(t2359), true);
  assert.equal(isIntradayEstimationAllowed(tSat), false);
  assert.equal(isIntradayEstimationAllowed(tSun), false);

  const staleEst = { estChangePercent: 0.36, estNav: 1.5054, isOfficialUpdated: false };
  assert.equal(isValidLiveEstimation(staleEst, '2026-12-10', t0106), false);
  assert.equal(isValidLiveEstimation(staleEst, '2026-12-10', t0929), false);
  assert.equal(isValidLiveEstimation(staleEst, '2026-12-10', tSat), false);
  assert.equal(isValidLiveEstimation(staleEst, '2026-12-10', t0930), true);
  // 若当日官方净值已出，则不得再标盘中估算
  assert.equal(isValidLiveEstimation(staleEst, '2026-12-11', t1501), false);
  // 若估算携带的是昨日 forDate，今日盘中也绝不得复用
  assert.equal(
    isValidLiveEstimation({ ...staleEst, forDate: '2026-12-10' }, '2026-12-10', t0930),
    false
  );
});

test('不变量 2：凌晨 01:06 首页绝不标盘中估算、收益日历绝不提前画出当日估格；09:30 开盘后才切入当日估算', () => {
  const preOpenNow = cnTime('2026-12-11T01:06:00+08:00');
  const openNow = cnTime('2026-12-11T09:35:00+08:00');
  const weekendNow = cnTime('2026-12-12T11:00:00+08:00');

  const meta = { fundCode: '005827', fundName: '易方达蓝筹精选' };
  const fund = {
    code: '005827',
    name: '易方达蓝筹精选',
    nav: 2.0,
    dailyChange: 1.2,
    navDate: '2026-12-10',
  };
  const position = {
    totalShares: 10000,
    costPrice: 1.8,
    totalInvested: 18000,
    currentValue: 20000,
    todayProfit: 237.15,
    holdingProfit: 2000,
  };
  const fakeEst = {
    estChangePercent: 0.5,
    estNav: 2.01,
    isOfficialUpdated: false,
    forDate: '2026-12-11',
  };

  // 凌晨 01:06：首页必须关闭估算态，展示昨日官方净值
  const rowPreOpen = computeHoldingRow({
    meta,
    fund,
    estimation: fakeEst,
    position,
    now: preOpenNow,
  });
  assert.equal(rowPreOpen.isEstimated, false);
  assert.equal(rowPreOpen.displayChangePercent, 1.2);
  assert.equal(rowPreOpen.todayProfit, 237.15);
  const sumPreOpen = summarizePortfolio([rowPreOpen]);
  assert.equal(sumPreOpen.hasEst, false);
  assert.equal(sumPreOpen.estCount, 0);

  // 周末：同样关闭估算态
  const rowWeekend = computeHoldingRow({
    meta,
    fund,
    estimation: fakeEst,
    position,
    now: weekendNow,
  });
  assert.equal(rowWeekend.isEstimated, false);

  // 09:35 正式开盘后：切换为盘中估算
  const rowOpen = computeHoldingRow({
    meta,
    fund,
    estimation: fakeEst,
    position,
    now: openNow,
  });
  assert.equal(rowOpen.isEstimated, true);
  assert.equal(rowOpen.displayChangePercent, 0.5);

  // 收益日历/盈亏分析：凌晨 01:06 绝不生成 2026-12-11 的估算格
  const txs = [
    {
      id: 'tx-1',
      fundCode: '005827',
      fundName: '易方达蓝筹精选',
      accountId: 'alipay',
      type: 'buy',
      shares: 10000,
      amount: 18000,
      confirmDate: '2026-12-01',
      status: 'confirmed',
    },
  ];
  const histories = {
    '005827': [
      { date: '2026-12-09', nav: 1.9763, dailyChange: 0.4 },
      { date: '2026-12-10', nav: 2.0, dailyChange: 1.2 },
    ],
  };
  const fundMap = new Map([['005827', fund]]);

  const seriesPreOpen = buildDailyPortfolioSeries({
    transactions: txs,
    fundMap,
    histories,
    estimations: { '005827': fakeEst },
    todayStr: '2026-12-11',
    now: preOpenNow,
  });
  assert.equal(seriesPreOpen.byDate['2026-12-11'], undefined);
  assert.ok(seriesPreOpen.byDate['2026-12-10']);
  assert.equal(seriesPreOpen.byDate['2026-12-10'].isEstimated, false);

  const seriesOpen = buildDailyPortfolioSeries({
    transactions: txs,
    fundMap,
    histories,
    estimations: { '005827': fakeEst },
    todayStr: '2026-12-11',
    now: openNow,
  });
  assert.ok(seriesOpen.byDate['2026-12-11']);
  assert.equal(seriesOpen.byDate['2026-12-11'].isEstimated, true);
});

test('不变量 3：日常聊天静默复现「猜你想问」状态机（零态不重复、间隔≥30分钟或跨时段复现、收起与发送自动隐藏）', () => {
  const baseTs = cnTime('2026-12-11T10:00:00+08:00');
  const msgs = [
    { id: 'u1', role: 'user', content: '看看持仓', createdAt: baseTs - 60_000 },
    { id: 'a1', role: 'assistant', content: '持仓稳健', createdAt: baseTs },
  ];

  // 零态不显示（零态页面本身已有）
  assert.equal(shouldShowIdleSuggestions({ messages: [], nowMs: baseTs + IDLE_SUGGESTIONS_THRESHOLD_MS }), false);
  // 正在输出时不显示
  assert.equal(
    shouldShowIdleSuggestions({ messages: msgs, nowMs: baseTs + IDLE_SUGGESTIONS_THRESHOLD_MS, streaming: true }),
    false
  );
  // 刚聊完 5 分钟不弹出打扰
  assert.equal(shouldShowIdleSuggestions({ messages: msgs, nowMs: baseTs + 5 * 60_000 }), false);
  // 间隔 ≥ 30 分钟自动复现
  assert.equal(shouldShowIdleSuggestions({ messages: msgs, nowMs: baseTs + IDLE_SUGGESTIONS_THRESHOLD_MS }), true);
  // 跨时段（早盘 11:25 -> 午休 11:40，间隔 15 分钟）自动复现
  const amEnd = cnTime('2026-12-11T11:25:00+08:00');
  const noon = cnTime('2026-12-11T11:40:00+08:00');
  assert.equal(
    shouldShowIdleSuggestions({
      messages: [{ id: 'a2', role: 'assistant', content: 'ok', createdAt: amEnd }],
      nowMs: noon,
    }),
    true
  );
  // 用户手动收起后，针对同一最后消息不再弹出
  assert.equal(
    shouldShowIdleSuggestions({
      messages: msgs,
      nowMs: baseTs + 60 * 60_000,
      dismissedForLastTs: baseTs,
    }),
    false
  );
});

test('不变量 4：输入框移除悬浮快捷胶囊与录音按钮、改为≥44px纯图标按钮，情报卡片支持展开全文与跳转原文', () => {
  const advisorSrc = fs.readFileSync(
    path.resolve('src/components/advisor/AdvisorView.jsx'),
    'utf8'
  );
  const hubSrc = fs.readFileSync(
    path.resolve('src/components/advisor/SesameHubModal.jsx'),
    'utf8'
  );
  const cssSrc = fs.readFileSync(path.resolve('src/styles/apple-stocks.css'), 'utf8');

  // 1) 聊天区不再渲染悬浮「快捷指令」胶囊，不再包含录音麦克风按钮
  assert.equal(advisorSrc.includes('sesame-shortcuts-trigger'), false);
  assert.equal(advisorSrc.includes('<Mic '), false);
  assert.equal(advisorSrc.includes('<MicOff '), false);
  // 2) 输入框内集成纯图标按钮 + 静默复现猜你想问
  assert.ok(advisorSrc.includes('sesame-composer-suggest-btn'));
  assert.ok(advisorSrc.includes('sesame-idle-suggest-card'));
  // 3) 44px 触控热区不变量
  assert.match(cssSrc, /\.advisor-mic-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  // 4) 情报卡片支持展开全文/收起 + 原文外链打开
  assert.ok(hubSrc.includes('expandedIntelIds'));
  // 文案已走 i18n：校验 key 被使用，且中英词典都补齐了对应词条
  assert.ok(hubSrc.includes("t('hub.expandFull')"));
  assert.ok(hubSrc.includes("t('hub.collapseFull')"));
  const zhHubDict = fs.readFileSync(path.join(process.cwd(), 'src/i18n/messages/zh-CN.js'), 'utf8');
  const enHubDict = fs.readFileSync(path.join(process.cwd(), 'src/i18n/messages/en-US.js'), 'utf8');
  assert.match(zhHubDict, /'hub\.expandFull':\s*'展开全文'/);
  assert.match(zhHubDict, /'hub\.collapseFull':\s*'收起全文'/);
  assert.match(enHubDict, /'hub\.expandFull':/);
  assert.match(enHubDict, /'hub\.collapseFull':/);
  assert.ok(hubSrc.includes('resolveIntelOfficialLinks'));
  assert.ok(hubSrc.includes('openExternalUrl'));
  assert.ok(hubSrc.includes("t('hub.viewSource')"));
  assert.match(zhHubDict, /'hub\.viewSource':\s*'查看原文'/);
  assert.match(enHubDict, /'hub\.viewSource':/);
  assert.ok(cssSrc.includes('.sesame-hub-v56-intel-summary.is-expanded'));
});

test('不变量 5：主动情报双轨推送（正常聊天窗 + 情报分类收件箱）保留原文链接且幂等不重复', () => {
  const store = useChatStore.getState();
  const sId = store.createSession('日常对话', { forceNew: true });
  store.selectSession(sId);

  const pushedId = store.appendProactiveMessage({
    content: '【研究员快评】美联储利率路径最新表态影响纳指与黄金仓位。',
    model: '芝麻主动简报 · 研究员',
    proactiveIntel: {
      id: 'sina_724:202612110019',
      sourceLabel: '新浪 7×24 快讯',
      noticeCategory: 'P0 重大宏观',
      title: '美联储传声筒：单月CPI数据不足以改变加息路径',
      rawSnippet: '完整一手新闻原文摘录内容……',
      sourceUrl: 'https://finance.sina.cn/7x24/doc-12345.d.html',
      matchedFunds: [{ code: '016453', name: '南方纳斯达克100指数发起(QDII)C', weightPct: 1.54 }],
    },
  });
  assert.ok(pushedId);

  const after = useChatStore.getState();
  const inboxItem = after.intelInbox.find((it) => it.id === pushedId);
  assert.ok(inboxItem);
  assert.equal(inboxItem.sourceUrl, 'https://finance.sina.cn/7x24/doc-12345.d.html');
  assert.equal(inboxItem.rawSnippet, '完整一手新闻原文摘录内容……');

  const activeSession = after.getActiveSession();
  const chatMessages = activeSession.messages.filter(
    (m) => m.proactiveDedupKey === 'sina_724:202612110019'
  );
  assert.equal(chatMessages.length, 1);
  assert.equal(chatMessages[0].proactiveIntel.sourceUrl, 'https://finance.sina.cn/7x24/doc-12345.d.html');

  // 重复推送同源事件必须幂等拦截
  const dupId = after.appendProactiveMessage({
    content: '重复推送',
    proactiveIntel: { id: 'sina_724:202612110019', title: '重复' },
  });
  assert.equal(dupId, null);
  assert.equal(
    useChatStore
      .getState()
      .getActiveSession()
      .messages.filter((m) => m.proactiveDedupKey === 'sina_724:202612110019').length,
    1
  );
});
