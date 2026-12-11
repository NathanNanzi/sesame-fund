/**
 * v5.2.0 核心特性单元测试：
 * 1. 持仓页左滑删除（useTradeStore.removeHolding）按账户精准清除且支持 100% 一键撤销
 * 2. 一手情报 5 路官方原文链接 + 公告 PDF 链接构造、旧记录向后兼容回填、安全协议校验
 * 3. 全局触感反馈引擎开关、节流与非原生环境安全降级
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFundNoticeLinks,
  buildStockNoticeLinks,
  buildEastmoneyFastNewsUrl,
  extractSinaDocUrl,
  buildMacroOfficialUrl,
  resolveIntelOfficialLinks,
} from '../src/utils/intelSourceLinks.js';
import { sanitizeExternalUrl, extractDomainLabel } from '../src/utils/externalLink.js';
import {
  HAPTIC_ENGINES,
  HAPTIC_PRESETS,
  clampHapticIntensity,
  normalizeHapticEngine,
  syncHapticsConfig,
  triggerHaptic,
  setHapticsEnabled,
  isHapticsEnabled,
  resetHapticsThrottleForTest,
} from '../src/utils/haptics.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('5 路一手金融情报官方原文与公告 PDF 链接构造准确且拒绝非法协议', () => {
  // 1. 公募法定公告
  const fundLinks = buildFundNoticeLinks('014854', 'AN202612031832320555');
  assert.equal(fundLinks.sourceUrl, 'https://fund.eastmoney.com/gonggao/014854,AN202612031832320555.html');
  assert.equal(fundLinks.pdfUrl, 'https://pdf.dfcfw.com/pdf/H2_AN202612031832320555_1.pdf');

  // 2. 上市公司法定公告
  const stockLinks = buildStockNoticeLinks('600519', 'AN202611271832113732');
  assert.equal(stockLinks.sourceUrl, 'https://data.eastmoney.com/notices/detail/600519/AN202611271832113732.html');
  assert.equal(stockLinks.pdfUrl, 'https://pdf.dfcfw.com/pdf/H2_AN202611271832113732_1.pdf');

  // 3. 东财 7x24 电报
  assert.equal(buildEastmoneyFastNewsUrl('202612093951229332'), 'https://wap.eastmoney.com/a/202612093951229332.html');

  // 4. 新浪 7x24（优先 docurl，次选 ext.docurl，兜底频道页）
  assert.equal(
    extractSinaDocUrl({ docurl: 'https://finance.sina.cn/7x24/2026-12-09/detail-inkcptti0111546.d.html' }),
    'https://finance.sina.cn/7x24/2026-12-09/detail-inkcptti0111546.d.html'
  );
  assert.equal(
    extractSinaDocUrl({ ext: JSON.stringify({ docurl: 'https://finance.sina.com.cn/7x24/2026-12-09/doc-abc.shtml' }) }),
    'https://finance.sina.com.cn/7x24/2026-12-09/doc-abc.shtml'
  );
  assert.equal(extractSinaDocUrl({}), 'https://finance.sina.cn/7x24/');

  // 5. 跨市场先导行情
  assert.equal(buildMacroOfficialUrl('usNDX'), 'https://gu.qq.com/usNDX');
  assert.equal(buildMacroOfficialUrl('hkHSI'), 'https://gu.qq.com/hkHSI');
  assert.equal(buildMacroOfficialUrl('hf_GC'), 'https://quote.eastmoney.com/globalfuture/GC00Y.html');

  // 安全协议过滤
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalUrl('file:///etc/passwd'), '');
  assert.equal(extractDomainLabel('https://wap.eastmoney.com/a/202612093951229332.html'), '东方财富官方');
  assert.equal(extractDomainLabel('https://finance.sina.cn/7x24/2026-12-09/detail-a.d.html'), '新浪财经官方');
});

test('resolveIntelOfficialLinks 自动回填历史已推送旧简报的官方原文与 PDF 链接', () => {
  const legacyFund = resolveIntelOfficialLinks({
    id: 'em_fn:AN202612031832320555',
    matchedFunds: [{ code: '014854', name: '嘉实半导体' }],
  });
  assert.equal(legacyFund.sourceUrl, 'https://fund.eastmoney.com/gonggao/014854,AN202612031832320555.html');
  assert.equal(legacyFund.pdfUrl, 'https://pdf.dfcfw.com/pdf/H2_AN202612031832320555_1.pdf');
  assert.equal(legacyFund.domainLabel, '东方财富官方');

  const legacyStock = resolveIntelOfficialLinks({
    id: 'em_sn:AN202611271832113732',
    matchedStocks: [{ code: '600519', name: '贵州茅台' }],
  });
  assert.equal(legacyStock.sourceUrl, 'https://data.eastmoney.com/notices/detail/600519/AN202611271832113732.html');
  assert.equal(legacyStock.pdfUrl, 'https://pdf.dfcfw.com/pdf/H2_AN202611271832113732_1.pdf');

  const legacyFast = resolveIntelOfficialLinks({
    id: 'em_fn724:202612093951229332',
  });
  assert.equal(legacyFast.sourceUrl, 'https://wap.eastmoney.com/a/202612093951229332.html');

  const legacyMacro = resolveIntelOfficialLinks({
    id: 'qq_macro:macro_gold:2026-12-09',
  });
  assert.equal(legacyMacro.sourceUrl, 'https://quote.eastmoney.com/globalfuture/GC00Y.html');
});

test('持仓左滑删除 removeHolding 按当前账户精准清理交易/定投/待执行单并支持 100% 撤销', async () => {
  globalThis.localStorage = createMemoryStorage();
  const { default: useTradeStore } = await import('../src/store/useTradeStore.js');

  useTradeStore.getState().replaceAll({
    transactions: [
      { id: 't1', accountId: 'alipay', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 100000, shares: 50000, nav: 2, fee: 0, confirmDate: '2026-11-01' },
      { id: 't2', accountId: 'tiantian', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 50000, shares: 25000, nav: 2, fee: 0, confirmDate: '2026-11-01' },
      { id: 't3', accountId: 'alipay', fundCode: '006271', type: 'buy', status: 'confirmed', amount: 80000, shares: 40000, nav: 2, fee: 0, confirmDate: '2026-11-01' },
    ],
    dcaPlans: [
      { id: 'd1', accountId: 'alipay', fundCode: '014854', amount: 1000, isActive: true },
      { id: 'd2', accountId: 'tiantian', fundCode: '014854', amount: 500, isActive: true },
    ],
    pendingOrders: [
      { id: 'p1', accountId: 'alipay', fundCode: '014854', status: 'pending', amount: 1000 },
    ],
    historicalPnl: [],
  });

  // 仅在「支付宝」视角左滑删除 014854 → 不得误删天天基金里的 014854 和支付宝里的 006271
  const res = useTradeStore.getState().removeHolding('014854', 'alipay');
  assert.equal(res.removedTransactions, 1);
  assert.equal(res.removedDcaPlans, 1);
  assert.equal(res.removedPendingOrders, 1);
  assert.equal(res.totalRemoved, 3);

  const after = useTradeStore.getState();
  assert.equal(after.transactions.length, 2);
  assert.ok(after.transactions.some((t) => t.id === 't2' && t.accountId === 'tiantian'));
  assert.ok(after.transactions.some((t) => t.id === 't3' && t.fundCode === '006271'));
  assert.equal(after.dcaPlans.length, 1);
  assert.equal(after.dcaPlans[0].accountId, 'tiantian');
  assert.equal(after.pendingOrders.length, 0);

  // 一键撤销完整恢复
  const restored = useTradeStore.getState().restoreUndoSnapshot(res.undoSnapshot);
  assert.equal(restored, true);
  assert.equal(useTradeStore.getState().transactions.length, 3);
  assert.equal(useTradeStore.getState().dcaPlans.length, 2);
  assert.equal(useTradeStore.getState().pendingOrders.length, 1);
});

test('全局触感反馈引擎遵循开关、幅度无级限制、分场景开关与节流', () => {
  const calls = [];
  const mockBridge = { trigger: (payload) => calls.push(payload) };

  assert.equal(HAPTIC_ENGINES.length, 3);
  assert.equal(normalizeHapticEngine('invalid'), 'ohaptics');
  assert.equal(normalizeHapticEngine('predefined'), 'predefined');
  assert.equal(HAPTIC_PRESETS.length, 3);
  assert.equal(clampHapticIntensity(0.05), 0.2);
  assert.equal(clampHapticIntensity(1.8), 1.0);
  assert.equal(clampHapticIntensity(0.68), 0.68);

  syncHapticsConfig({
    hapticsEnabled: true,
    hapticsEngine: 'ohaptics',
    hapticsIntensity: 0.72,
    hapticsNav: true,
    hapticsSwipe: false,
    hapticsActions: true,
  });
  assert.equal(isHapticsEnabled(), true);
  resetHapticsThrottleForTest();

  assert.equal(triggerHaptic('nav', { scene: 'nav', customBridge: mockBridge }), true);
  // 18ms 内连续触发自动节流防滥震
  assert.equal(triggerHaptic('light', { scene: 'actions', customBridge: mockBridge }), false);
  // 关闭 swipe 分场景开关时静默跳过
  resetHapticsThrottleForTest();
  assert.equal(triggerHaptic('detent', { scene: 'swipe', customBridge: mockBridge }), false);
  // force 模式可即时试震并透传自定义引擎与幅度
  assert.equal(
    triggerHaptic('success', { force: true, engine: 'pulse', intensity: 0.95, customBridge: mockBridge }),
    true
  );
  assert.deepEqual(calls, [
    { type: 'nav', engine: 'ohaptics', intensity: 0.72 },
    { type: 'success', engine: 'pulse', intensity: 0.95 },
  ]);

  // 关闭总开关后静默跳过
  setHapticsEnabled(false);
  assert.equal(isHapticsEnabled(), false);
  resetHapticsThrottleForTest();
  assert.equal(triggerHaptic('warning', { customBridge: mockBridge }), false);
  assert.equal(calls.length, 2);

  // 恢复默认开启态
  syncHapticsConfig({
    hapticsEnabled: true,
    hapticsIntensity: 0.68,
    hapticsNav: true,
    hapticsSwipe: true,
    hapticsActions: true,
  });
});

test('芝麻思考态 isThinking 实时同步且绝不持久化到 localStorage', async () => {
  globalThis.localStorage = createMemoryStorage();
  const { default: useSesameStore } = await import('../src/store/useSesameStore.js');

  assert.equal(useSesameStore.getState().isThinking, false);
  useSesameStore.getState().setThinking(true);
  assert.equal(useSesameStore.getState().isThinking, true);

  // 验证持久化快照不包含运行态 isThinking
  const rawSaved = globalThis.localStorage.getItem('yangji-sesame-v1');
  if (rawSaved) {
    const parsed = JSON.parse(rawSaved);
    assert.equal('isThinking' in (parsed.state || {}), false);
  }

  useSesameStore.getState().setThinking(false);
  assert.equal(useSesameStore.getState().isThinking, false);
});
