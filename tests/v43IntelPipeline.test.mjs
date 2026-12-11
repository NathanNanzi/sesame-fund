import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPortfolioExposureGraph,
  deduplicateIntelEvents,
  computePricedInVerdict,
  filterAndRankIntelEvents,
  composePersonaIntelBrief,
} from '../src/services/intelPipelineEngine.js';
import { ADVISOR_PERSONAS } from '../src/config/advisorPersonas.js';
import { executeSettingsAction, undoExecutedAction } from '../src/services/agentActionEngine.js';

function makeSampleGraph() {
  return buildPortfolioExposureGraph({
    funds: [
      { code: '014854', name: '嘉实中证半导体指数增强A', nav: 2.8, dailyChange: 2.5, type: '指数型-股票' },
      { code: '006271', name: '汇安核心成长混合C', nav: 1.4, dailyChange: 1.8, type: '混合型' },
    ],
    transactions: [
      { fundCode: '014854', fundName: '嘉实半导体', type: 'buy', amount: 120000, shares: 42857, nav: 2.8, status: 'confirmed', confirmDate: '2026-11-01', accountId: 'alipay' },
      { fundCode: '006271', fundName: '汇安核心成长', type: 'buy', amount: 80000, shares: 57142, nav: 1.4, status: 'confirmed', confirmDate: '2026-11-05', accountId: 'tiantian' },
    ],
    accounts: [
      { id: 'alipay', name: '支付宝', role: 'real' },
      { id: 'tiantian', name: '天天基金', role: 'sim' },
    ],
    holdingsByFund: {
      '014854': { items: [{ code: '688041', name: '海光信息', ratio: 9.0 }, { code: '688256', name: '寒武纪', ratio: 8.5 }] },
      '006271': { items: [{ code: '688041', name: '海光信息', ratio: 6.0 }] },
    },
  });
}

test('Exposure graph aggregates cross-fund top-10 stock weight and deduplicates across primary & wire sources', () => {
  const graph = makeSampleGraph();
  const hygon = graph.byStockCode.get('688041');
  // 60% * 9% + 40% * 6% = 5.4% + 2.4% = 7.8%
  assert.ok(hygon && Math.abs(hygon.totalEffectivePct - 7.8) < 0.05);
  assert.equal(hygon.hasRealAccount, true);
  assert.equal(hygon.funds.length, 2);

  const nowMs = Date.now();
  const deduped = deduplicateIntelEvents([
    {
      id: 'wire-reprint',
      primaryLevel: 'wire',
      publishedMs: nowMs - 1000,
      title: '海光信息2026年年度业绩预告大幅预增50%',
      linkedStockCodes: ['688041'],
      noticeCategory: '快讯',
    },
    {
      id: 'statutory-orig',
      primaryLevel: 'statutory',
      publishedMs: nowMs - 5000,
      title: '海光信息：2026年年度业绩预告大幅预增50%',
      linkedStockCodes: ['688041'],
      noticeCategory: '业绩预告/快报',
    },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'statutory-orig');
});

test('Priced-In cross-check detects bullish news with weak price action & bearish news with strong price action', () => {
  const v1 = computePricedInVerdict(
    { title: '海光信息业绩预告大幅预增50%', rawSnippet: '' },
    [],
    [{ code: '688041', name: '海光信息' }],
    { '688041': { code: '688041', name: '海光信息', changePct: -1.6 } }
  );
  assert.equal(v1.status, 'divergent_weak');
  assert.match(v1.label, /利好不涨/);

  const v2 = computePricedInVerdict(
    { title: '海光信息遭大股东减持预警', rawSnippet: '' },
    [],
    [{ code: '688041', name: '海光信息' }],
    { '688041': { code: '688041', name: '海光信息', changePct: 1.9 } }
  );
  assert.equal(v2.status, 'divergent_strong');
  assert.match(v2.label, /利空抗跌/);
});

test('Two-stage filter achieves >=95% noise rejection, 100% critical statutory recall & 3B off-hours flag', () => {
  const graph = makeSampleGraph();
  const nowMs = Date.now();
  const topics = [
    '咖啡期货', '澳大利亚铁矿', '北欧风电', '巴西大豆', '伦敦铜库存',
    '日经开盘', '瑞士央行', '沙特原油', '波罗的海干散货', '加拿大房屋开工',
  ];
  const noise = Array.from({ length: 40 }, (_, i) => ({
    id: `noise-${i}`,
    sourceId: 'sina_7x24',
    sourceLabel: '新浪7×24快讯',
    primaryLevel: 'wire',
    isCriticalStatutory: false,
    publishedAt: new Date(nowMs - i * 60000).toISOString(),
    publishedMs: nowMs - i * 60000,
    title: `${topics[i % topics.length]}观察${i * 17 + 3}：海外现货成交量录得平稳波动${i}`,
    rawSnippet: `与用户持仓完全无关的日常噪音信息 #${i}`,
    linkedFundCodes: [],
    linkedStockCodes: [],
    noticeCategory: '市场快讯',
  }));
  const criticalFundNotice = {
    id: 'crit-fn-1',
    sourceId: 'em_fund_notices',
    sourceLabel: '公募法定公告',
    primaryLevel: 'statutory',
    isCriticalStatutory: true,
    publishedAt: new Date(nowMs - 60000).toISOString(),
    publishedMs: nowMs - 60000,
    title: '嘉实中证半导体指数增强A关于基金经理变更及限购的公告',
    rawSnippet: '基金经理发生变更且单日限购 1 万元。',
    linkedFundCodes: ['014854'],
    linkedStockCodes: [],
    noticeCategory: '基金经理变动',
  };

  const res = filterAndRankIntelEvents({
    events: [...noise, criticalFundNotice],
    exposureGraph: graph,
    priceMap: {},
    nowMs,
  });

  assert.equal(res.accepted.length, 1);
  assert.equal(res.accepted[0].id, 'crit-fn-1');
  assert.equal(res.accepted[0].allowOffHoursNotify, true);
  assert.ok((res.totalRaw - res.accepted.length) / 40 >= 0.95);
});

test('All 4 personas render deterministic & budgeted LLM briefings and support settings Undo', async () => {
  const sampleItem = {
    sourceLabel: '公募法定公告',
    publishedAt: '2026-12-08 14:20',
    title: '嘉实半导体限购1万元',
    rawSnippet: '自明日起限购1万元',
    noticeCategory: '申购/限购变动',
    impactScore: 95,
    matchedFunds: [{ code: '014854', name: '嘉实半导体', weightPct: 60, avgDays: 20, hasRealAccount: true }],
    matchedStocks: [],
    pricedIn: { label: '盘面平稳定价中', detail: '嘉实半导体 +1.20%' },
    actionHint: '核对定投金额是否超过限购上限',
  };

  for (const p of ADVISOR_PERSONAS) {
    const det = await composePersonaIntelBrief(sampleItem, { personaId: p.id, allowAiPolish: false });
    assert.equal(det.usedLlm, false);
    assert.equal(det.personaId, p.id);
    assert.ok(det.text.length > 20);
  }

  // Budgeted 2B LLM polish path
  const aiRes = await composePersonaIntelBrief(sampleItem, {
    personaId: 'risk_guard',
    allowAiPolish: true,
    callLlmShort: async () => '先泼盆冷水：你 60% 仓位的嘉实半导体刚发限购公告，别借机情绪追高，先检查定投金额。',
  });
  assert.equal(aiRes.usedLlm, true);
  assert.match(aiRes.text, /先泼盆冷水/);

  // Agent settings tool persona switch + Undo
  const settingsStore = {
    themeMode: 'light',
    motionFps: '120',
    glassRefraction: true,
    showFpsHud: false,
    takeProfit: 10,
    stopLoss: -5,
    reminderEnabled: false,
    reminderTime: '14:40',
    updateSettings(patch) { Object.assign(this, patch); },
  };
  const proactiveStore = {
    personaId: 'researcher',
    setPersonaId(id) { this.personaId = id; },
  };
  const sw = await executeSettingsAction(
    { personaId: 'buddy' },
    { settingsStore, proactiveStore }
  );
  assert.equal(sw.ok, true);
  assert.equal(proactiveStore.personaId, 'buddy');
  const undone = undoExecutedAction(sw.receipt.undoKind, sw.receipt.undoSnapshot, {
    settingsStore,
    proactiveStore,
  });
  assert.equal(undone, true);
  assert.equal(proactiveStore.personaId, 'researcher');
});
