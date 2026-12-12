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
  default: useProactiveStore,
  deriveIntelSubQuota,
  deriveProactivityPolicyFromLimit,
  getTodayProactiveStats,
} = await import('../src/store/useProactiveStore.js');
const {
  classifyMacroSeverity,
  buildPortfolioExposureGraph,
  filterAndRankIntelEvents,
} = await import('../src/services/intelPipelineEngine.js');
const {
  evaluateActionablePortfolioAlerts,
  evaluateScheduledCheckIns,
  isPlanScheduledOnDate,
} = await import('../src/services/proactiveAgentEngine.js');

const cnMs = (iso) => Date.parse(iso);

test('v5.7.1 不变量 1（全局硬封顶）：设 15 条/天绝不超过 15 条，P0/法定公告/看盘/决策全通道不得突破上限与冷却', () => {
  const store = useProactiveStore.getState();
  store.setDailyChatLimit(15);
  store.updateProactiveSettings({
    enabled: true,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '08:00',
    proactiveChatDate: '2026-12-11',
    proactiveChatCountToday: 0,
    intelChatDate: '2026-12-11',
    intelChatCountToday: 0,
    lastProactiveChatTs: 0,
    notifiedDate: '2026-12-11',
    notifiedTodayCount: 0,
    notifiedKeysToday: [],
    consecutiveDismisses: 0,
  });

  // 模拟从 08:05 到 22:25 每 5 分钟轰炸一次（混入 P0 宏观 + 法定公告 + 账本决策 + 看盘），总投递量绝不可突破 15
  let t = cnMs('2026-12-11T08:05:00+08:00');
  const endT = cnMs('2026-12-11T22:25:00+08:00');
  let deliveredTotal = 0;
  let deliveredIntel = 0;
  let idx = 0;

  while (t <= endT) {
    const cur = useProactiveStore.getState();
    const isIntelTurn = idx % 2 === 0;
    const allowed = cur.canDeliverProactiveChat({
      channel: isIntelTurn ? 'intel' : 'decision',
      isP0Macro: isIntelTurn,
      isCriticalStatutory: isIntelTurn,
      nowMs: t,
    });
    if (allowed) {
      cur.markProactiveChatDelivered(
        isIntelTurn ? `intel:burst-${idx}` : `decision:burst-${idx}`,
        t,
        { channel: isIntelTurn ? 'intel' : 'decision' }
      );
      deliveredTotal++;
      if (isIntelTurn) deliveredIntel++;
    }
    t += 5 * 60 * 1000;
    idx++;
  }

  const finalState = useProactiveStore.getState();
  assert.ok(
    finalState.proactiveChatCountToday <= 15 && deliveredTotal <= 15,
    `设 15 条/天绝不可超过 15，实测 deliveredTotal=${deliveredTotal}, store=${finalState.proactiveChatCountToday}`
  );
  assert.ok(
    deliveredIntel <= deriveIntelSubQuota(15),
    `15 条上限下新闻子配额必须 <= ${deriveIntelSubQuota(15)}，实测=${deliveredIntel}`
  );
  assert.equal(
    finalState.canDeliverProactiveChat({
      channel: 'decision',
      isP0Macro: true,
      isCriticalStatutory: true,
      nowMs: cnMs('2026-12-11T22:20:00+08:00'),
    }),
    false,
    '达到 15/15 上限后，P0 与法定公告同样必须被拦截'
  );

  // 设为 0（静默模式）时，任何通道含 P0 一律不得发声
  store.setDailyChatLimit(0);
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'intel',
      isP0Macro: true,
      isCriticalStatutory: true,
      nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    }),
    false,
    '静默模式（0 条/天）下 P0 也必须严格静默'
  );
});

test('v5.7.1 不变量 2（夜间免打扰铁闸）：22:30–08:00（含线上 06:54 截图现场）含 P0 与法定公告一律静默', () => {
  const store = useProactiveStore.getState();
  store.setDailyChatLimit(15);
  store.updateProactiveSettings({
    enabled: true,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '08:00',
    proactiveChatDate: '2026-12-11',
    proactiveChatCountToday: 0,
    intelChatDate: '2026-12-11',
    intelChatCountToday: 0,
    lastProactiveChatTs: 0,
    notifiedDate: '2026-12-11',
    notifiedTodayCount: 0,
    notifiedKeysToday: [],
    weekendStatutoryNotify: true,
  });

  const quietTimes = [
    cnMs('2026-12-11T06:54:00+08:00'), // 线上截图真实现场 06:54
    cnMs('2026-12-11T02:05:00+08:00'),
    cnMs('2026-12-11T22:30:00+08:00'),
    cnMs('2026-12-11T23:59:00+08:00'),
  ];

  for (const ts of quietTimes) {
    assert.equal(
      useProactiveStore.getState().canDeliverProactiveChat({
        channel: 'intel',
        isP0Macro: true,
        isCriticalStatutory: true,
        nowMs: ts,
      }),
      false,
      `免打扰时段 ${new Date(ts).toISOString()} 聊天投递必须静默`
    );
    assert.equal(
      useProactiveStore.getState().canPushNotification(`intel:q-${ts}`, {
        isP0Macro: true,
        isCriticalStatutory: true,
        isOffHours: true,
        allowOffHours: true,
        nowMs: ts,
      }),
      false,
      `免打扰时段 ${new Date(ts).toISOString()} 系统通知必须静默`
    );
  }

  // 08:01 退出夜间免打扰后恢复正常
  const morningTs = cnMs('2026-12-11T08:01:00+08:00');
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'decision',
      nowMs: morningTs,
    }),
    true,
    '08:01 离开免打扰后应恢复正常投递'
  );
});

test('v5.7.1 不变量 3（伪 P0 精准封杀）：线上截图美银观点与投行/假设句 100% 拦截，真正官宣事实 100% 识别', () => {
  const fakeP0Samples = [
    {
      title: '美银：等到美联储恐慌性转向降息 才是买入风险资产的时机',
      snippet: '【研究员快评】新浪7×24快讯：美国银行策略师表示投资者应等待美联储降息信号。',
    },
    {
      title: '高盛称美联储今年或降息三次，建议逢低配置纳斯达克',
      snippet: '高盛最新研报预计联邦基金利率将在年底下调。',
    },
    {
      title: '摩根大通经济学家认为美国CPI若反弹将推迟美联储降息',
      snippet: '策略师警告通胀粘性可能迫使美联储维持利率不变。',
    },
    {
      title: '市场押注美联储9月降息50个基点的概率升至65%',
      snippet: '芝商所美联储观察工具显示交易员加大降息押注。',
    },
    {
      title: '中金首席：央行年内有望再次降准降息以支持实体经济',
      snippet: '中金研究报告展望下半年货币政策空间。',
    },
  ];

  for (const s of fakeP0Samples) {
    const res = classifyMacroSeverity(s.title, s.snippet);
    assert.equal(
      res.isP0Macro,
      false,
      `投行观点/假设句严禁误判为 P0：${s.title}`
    );
  }

  const realP0Samples = [
    {
      title: '美联储宣布加息25个基点，联邦基金利率区间上调',
      snippet: '美联储FOMC最新利率决议公布，决定加息25个基点。',
    },
    {
      title: '美国11月核心CPI同比公布值3.4%超预期反弹',
      snippet: '美国劳工部公布最新CPI数据高于市场预期。',
    },
    {
      title: '中国央行宣布降准0.5个百分点并下调LPR利率10个基点',
      snippet: '人民银行决定全面降准释放长期流动性约1万亿元。',
    },
  ];

  for (const s of realP0Samples) {
    const res = classifyMacroSeverity(s.title, s.snippet);
    assert.equal(res.isP0Macro, true, `已落地官方重大事件应识别为 P0：${s.title}`);
  }

  // 同时验证 filterAndRankIntelEvents 输出的 P0 事件严禁携带绕开配额/免打扰标记，且遵守 maxItems 截断
  const graph = buildPortfolioExposureGraph({
    funds: [{ code: '005827', name: '易方达蓝筹精选', nav: 2.0, dailyChange: 0.5, type: '混合型' }],
    transactions: [
      { id: 't1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 10000, shares: 5000, nav: 2.0, confirmDate: '2026-10-01' },
    ],
    accounts: [{ id: 'alipay', name: '支付宝', role: 'real' }],
  });
  const nowMs = cnMs('2026-12-11T10:00:00+08:00');
  const filtered = filterAndRankIntelEvents({
    events: realP0Samples.map((s, i) => ({
      id: `real-p0-${i}`,
      sourceId: 'em_fastnews_7x24',
      sourceLabel: '东财7×24电报',
      primaryLevel: 'wire',
      publishedAt: '2026-12-11 09:50:00',
      publishedMs: nowMs - 600_000,
      title: s.title,
      rawSnippet: s.snippet,
    })),
    exposureGraph: graph,
    nowMs,
    maxItems: 1,
  });

  assert.equal(filtered.accepted.length, 1, '即使全是真 P0，也必须严格服从 maxItems 截断');
  assert.equal(filtered.accepted[0].bypassQuota, false, 'P0 严禁设置 bypassQuota=true');
  assert.equal(filtered.accepted[0].bypassQuietHours, false, 'P0 严禁设置 bypassQuietHours=true');
});

test('v5.7.1 不变量 4（新闻子配额防霸屏）：新闻用满 ≤25% 子配额后自动截停，剩余 75%+ 留给账本决策与看盘', () => {
  assert.equal(deriveIntelSubQuota(0), 0);
  assert.equal(deriveIntelSubQuota(3), 1);
  assert.equal(deriveIntelSubQuota(6), 1);
  assert.equal(deriveIntelSubQuota(15), 3);
  assert.equal(deriveIntelSubQuota(40), 10);
  assert.equal(deriveIntelSubQuota(100), 25);

  const store = useProactiveStore.getState();
  store.setDailyChatLimit(15);
  store.updateProactiveSettings({
    enabled: true,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '08:00',
    proactiveChatDate: '2026-12-11',
    proactiveChatCountToday: 3,
    intelChatDate: '2026-12-11',
    intelChatCountToday: 3, // 新闻子配额 3/3 已用满！
    lastProactiveChatTs: cnMs('2026-12-11T09:00:00+08:00'),
    consecutiveDismisses: 0,
  });

  const testNow = cnMs('2026-12-11T10:30:00+08:00');
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'intel',
      isP0Macro: true,
      nowMs: testNow,
    }),
    false,
    '新闻子配额 3/3 用满后，第 4 条新闻（含 P0）必须被拒'
  );
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'decision',
      nowMs: testNow,
    }),
    true,
    '新闻子配额满后，账本决策通道仍可正常使用剩余 12 条额度'
  );
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'watch',
      nowMs: testNow,
    }),
    true,
    '新闻子配额满后，技术看盘通道仍可正常使用剩余额度'
  );
});

test('v5.7.1 不变量 5（5 类账本决策型主动能力全闭环）：7天费率刹车与解锁、尾盘行动单、晚间真实日结、定投护航、结构排雷', () => {
  const accounts = [{ id: 'alipay', name: '支付宝实盘', role: 'real' }];

  // 1A) 7 天免罚金防冲动刹车（盈利达标但有未满 7 天份额）
  const brakeAlerts = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    funds: [{ code: '014854', name: '嘉实半导体增强A', nav: 1.12, dailyChange: 2.1, navDate: '2026-12-10', type: '混合型' }],
    estimations: { '014854': { estNav: 1.14, estChangePercent: 1.8, isOfficialUpdated: false, forDate: '2026-12-11' } },
    transactions: [
      { id: 'b1', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-12-08', accountId: 'alipay' },
    ],
    accounts,
    settings: { takeProfit: 10, stopLoss: -5 },
  });
  const brake = brakeAlerts.find((a) => a.slotKey.startsWith('decision:fee_brake:014854'));
  assert.ok(brake, '应触发 7 天费率防冲动刹车');
  assert.match(brake.content, /¥171/, '应按当前剩余市值 10000×1.14=11400 计算 1.5% 惩罚费 = ¥171');
  assert.match(brake.content, /2026-12-15/, '应标出具体解锁日期');

  // 1B) 刚满 7 天免罚金解锁提醒
  const unlockAlerts = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    funds: [{ code: '005827', name: '易方达蓝筹精选', nav: 2.1, dailyChange: 0.5, navDate: '2026-12-10', type: '混合型' }],
    transactions: [
      { id: 'u1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 20000, shares: 10000, nav: 2.0, confirmDate: '2026-12-04', accountId: 'alipay' },
    ],
    accounts,
    settings: { takeProfit: 15, stopLoss: -5 },
  });
  const unlock = unlockAlerts.find((a) => a.slotKey.startsWith('decision:fee_unlock:005827'));
  assert.ok(unlock, '刚满 7 天且盈利达标应触发免罚金解锁提醒');
  assert.match(unlock.content, /¥315/, '应按当前剩余市值 10000×2.1=21000 计算 1.5% 省下罚金 = ¥315');

  // 2) 14:35 尾盘唯一一份行动决策单（合并止盈、防追高与今日定投）
  const precloseAlerts = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T14:35:00+08:00'), // 2026-12-11 周五
    funds: [
      { code: '005827', name: '易方达蓝筹精选', nav: 2.25, dailyChange: 0.4, navDate: '2026-12-10', type: '混合型' },
      { code: '014854', name: '嘉实半导体增强A', nav: 1.0, dailyChange: 2.8, navDate: '2026-12-10', type: '混合型' },
    ],
    estimations: {
      '005827': { estNav: 2.26, estChangePercent: 0.44, isOfficialUpdated: false, forDate: '2026-12-11' },
      '014854': { estNav: 1.03, estChangePercent: 3.0, isOfficialUpdated: false, forDate: '2026-12-11' },
    },
    transactions: [
      { id: 'p1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 10000, shares: 5000, nav: 2.0, confirmDate: '2026-10-01', accountId: 'alipay' },
      { id: 'p2', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    dcaPlans: [
      { id: 'dca-fri', fundCode: '014854', fundName: '嘉实半导体增强A', amount: 1000, frequency: 'weekly', dayOfWeek: 5, isActive: true },
    ],
    accounts,
    settings: { takeProfit: 10, stopLoss: -5 },
  });
  const preclose = precloseAlerts.find((a) => a.slotKey === 'decision:preclose_brief:2026-12-11');
  assert.ok(preclose, '14:35 必须产出尾盘唯一行动决策单');
  assert.match(preclose.content, /止盈「易方达蓝筹精选」/);
  assert.match(preclose.content, /防追高「嘉实半导体增强A」/);
  assert.match(preclose.content, /定投「嘉实半导体增强A」/);

  // 3) 晚间官方净值落定 · 真实日结复盘（未更新不触发；更新后触发含估值偏差）
  const eodBeforeUpdate = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T20:30:00+08:00'),
    funds: [{ code: '005827', name: '易方达蓝筹精选', nav: 2.25, dailyChange: 0.4, navDate: '2026-12-10', type: '混合型' }],
    transactions: [
      { id: 'e1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 10000, shares: 5000, nav: 2.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    accounts,
  });
  assert.equal(
    eodBeforeUpdate.some((a) => a.slotKey.startsWith('decision:eod_recap:')),
    false,
    '今日官方净值未更新前绝不误发晚间日结'
  );

  const eodAfterUpdate = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T20:30:00+08:00'),
    funds: [
      { code: '005827', name: '易方达蓝筹精选', nav: 2.1, dailyChange: 2.0, navDate: '2026-12-11', type: '混合型' },
      { code: '014854', name: '嘉实半导体增强A', nav: 0.98, dailyChange: -1.5, navDate: '2026-12-11', type: '混合型' },
    ],
    estimations: {
      '005827': { estNav: 2.08, estChangePercent: 1.0, isOfficialUpdated: true, forDate: '2026-12-11' },
    },
    transactions: [
      { id: 'e1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 10000, shares: 5000, nav: 2.0, confirmDate: '2026-10-01', accountId: 'alipay' },
      { id: 'e2', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    accounts,
  });
  const eod = eodAfterUpdate.find((a) => a.slotKey === 'decision:eod_recap:2026-12-11');
  assert.ok(eod, '官方净值落定后应产出晚间真实日结复盘');
  assert.equal(eod.allowOffHours, true);
  assert.match(eod.content, /估值偏差提示/);

  // 4) 定投前置护航（周五 11:00 大跌 -2.3% → 逢跌照常执行提示）
  assert.equal(
    isPlanScheduledOnDate(
      { isActive: true, frequency: 'weekly', dayOfWeek: 5 },
      new Date('2026-12-11T11:00:00+08:00')
    ),
    true
  );
  const dcaAlerts = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T11:00:00+08:00'),
    funds: [{ code: '014854', name: '嘉实半导体增强A', nav: 1.0, dailyChange: -2.3, navDate: '2026-12-10', type: '混合型' }],
    estimations: { '014854': { estNav: 0.977, estChangePercent: -2.3, isOfficialUpdated: false, forDate: '2026-12-11' } },
    transactions: [
      { id: 'd1', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    dcaPlans: [
      { id: 'dca-1', fundCode: '014854', fundName: '嘉实半导体增强A', amount: 800, frequency: 'weekly', dayOfWeek: 5, isActive: true },
    ],
    accounts,
  });
  const dca = dcaAlerts.find((a) => a.slotKey === 'decision:dca:dca-1:2026-12-11');
  assert.ok(dca, '扣款日 11:00 应触发定投前置护航');
  assert.match(dca.content, /逢跌/);

  // 5) 持仓结构风险低频体检（跨基金底层重仓股重合 + 单基权重超 40% + 7 天冷却生效）
  const riskArgs = {
    nowMs: cnMs('2026-12-11T13:30:00+08:00'),
    funds: [
      { code: '005827', name: '易方达蓝筹精选', nav: 2.0, dailyChange: 0.1, navDate: '2026-12-10' },
      { code: '014854', name: '嘉实半导体增强A', nav: 1.0, dailyChange: 0.2, navDate: '2026-12-10' },
    ],
    transactions: [
      { id: 'r1', fundCode: '005827', type: 'buy', status: 'confirmed', amount: 14000, shares: 7000, nav: 2.0, confirmDate: '2026-10-01', accountId: 'alipay' },
      { id: 'r2', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 6000, shares: 6000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    holdingsByFund: {
      '005827': { items: [{ code: '600519', name: '贵州茅台', ratio: 9.5 }] },
      '014854': { items: [{ code: '600519', name: '贵州茅台', ratio: 8.0 }] },
    },
    accounts,
  };
  const riskAlerts = evaluateActionablePortfolioAlerts(riskArgs);
  const risk = riskAlerts.find((a) => a.slotKey === 'decision:risk_checkup:2026-12-11');
  assert.ok(risk, '应触发持仓结构排雷体检');
  assert.match(risk.content, /贵州茅台/, '应穿透揪出跨基金重仓股重合');
  assert.match(risk.content, /70%/, '应标出单基占比 70% 超重');

  // 7 天冷却期内不得重复骚扰
  const riskCooldown = evaluateActionablePortfolioAlerts({
    ...riskArgs,
    decisionSentDates: { portfolio_risk_checkup: cnMs('2026-12-08T10:00:00+08:00') },
  });
  assert.equal(
    riskCooldown.some((a) => a.slotKey.startsWith('decision:risk_checkup:')),
    false,
    '结构排雷体检 7 天冷却内不得重复发声'
  );
});

test('v5.7.1 不变量 6（UI 与调度优先级）：界面透明展示快讯子配额与严守静默，App 调度账本决策优先于快讯', () => {
  const ctrlSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/advisor/ProactiveFrequencyControl.jsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  assert.match(ctrlSrc, /deriveIntelSubQuota/);
  // 文案已走 i18n：校验 key 被使用，且中英词典都补齐了对应词条
  assert.match(ctrlSrc, /t\('pf\.hardCap'\)/);
  const zhDict = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/zh-CN.js'), 'utf8');
  const enDict = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/en-US.js'), 'utf8');
  assert.match(zhDict, /'pf\.hardCap':\s*'严守每日上限与夜间免打扰'/);
  assert.match(enDict, /'pf\.hardCap':/);
  assert.doesNotMatch(ctrlSrc, /突破配额与静默直推/, '不得再出现诱导突破上限与免打扰的开关文案');

  const decIdx = appSrc.indexOf('runPortfolioDecisionPatrol');
  const intelIdx = appSrc.indexOf('runPrimaryIntelPatrol({ force: false');
  assert.ok(decIdx > 0 && intelIdx > 0 && decIdx < intelIdx, 'App 调度必须先跑账本决策，再跑一手快讯');
});

test('v5.7.1 不变量 7（P1-1 根治）：5/5 真官方落地 P0 不被正文点评误杀，伪 P0 机构/外媒/消息人士变体 100% 拦截', () => {
  const realOfficialWithCommentary = [
    {
      title: '美联储宣布降息25个基点',
      snippet: '美联储FOMC会议宣布下调联邦基金利率25个基点。高盛分析师称本次降息符合市场预期。',
    },
    {
      title: '央行宣布下调存款准备金率0.5个百分点',
      snippet: '人民银行宣布全面降准0.5个百分点。中金研报指出利好A股估值修复。',
    },
    {
      title: '美国11月CPI同比录得2.7%',
      snippet: '…市场人士表示这将强化12月降息预期。',
    },
    {
      title: '国务院常务会议召开部署一揽子增量政策',
      snippet: '…华泰首席经济学家点评称提振内需。',
    },
    {
      title: '美联储维持联邦基金利率不变',
      snippet: '…花旗预计下次会议将重新评估路径。',
    },
    {
      title: '中国人民银行宣布下调LPR利率10个基点',
      snippet: '央行同步释放流动性。招商银行研报称债市短端受益。',
    },
  ];

  for (const s of realOfficialWithCommentary) {
    const res = classifyMacroSeverity(s.title, s.snippet);
    assert.equal(res.isP0Macro, true, `真官方 P0 绝不可被正文机构点评误杀：${s.title}`);
    assert.equal(res.severity, 'P0');
  }

  const pseudoP0Variants = [
    { title: '富国银行：美联储宣布降息25个基点才算真正转向', snippet: '' },
    { title: '知情人士透露：美联储决定下周降息50个基点', snippet: '' },
    { title: '外媒称美国总统正式对华加征60%关税方案已起草', snippet: '' },
    { title: '申万宏源：央行正式降准0.5个百分点落地在即', snippet: '' },
    { title: '东方财富证券：美联储维持利率不变符合市场预期', snippet: '' },
    { title: '路透：消息人士透露央行决定下调LPR 10个基点', snippet: '' },
    { title: '彭博称美联储官员正考虑年底降息50个基点', snippet: '' },
    { title: '招商银行：央行年内宣布降准0.5个百分点可期', snippet: '' },
  ];

  for (const s of pseudoP0Variants) {
    const res = classifyMacroSeverity(s.title, s.snippet);
    assert.equal(res.isP0Macro, false, `伪 P0 变体必须 100% 拦截：${s.title}`);
    assert.equal(res.severity, 'P2');
  }
});

test('v5.7.1 不变量 8（P1-2 根治）：7 天费率解锁与刹车严格按 FIFO 扣减已卖出份额，绝不虚报金额与罚金', () => {
  const accounts = [{ id: 'alipay', name: '支付宝实盘', role: 'real' }];

  // 场景 A（先买后卖解锁）：7 天前买 10000 份（¥10000），3 天前卖 9000 份，当前净值 1.12（剩余 1000 份 = ¥1120，省罚金约 ¥17）
  const unlockAfterSell = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    funds: [{ code: '110022', name: '易方达消费', nav: 1.12, dailyChange: 0.4, navDate: '2026-12-10', type: '混合型' }],
    transactions: [
      { id: 'a1', fundCode: '110022', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-12-04', accountId: 'alipay' },
      { id: 'a2', fundCode: '110022', type: 'sell', status: 'confirmed', amount: 9000, shares: 9000, nav: 1.0, confirmDate: '2026-12-08', accountId: 'alipay' },
    ],
    accounts,
    settings: { takeProfit: 20, stopLoss: -5 },
  });
  const unlock = unlockAfterSell.find((a) => a.slotKey.startsWith('decision:fee_unlock:110022'));
  assert.ok(unlock, '剩余 1000 份刚满 7 天仍应按真实剩余市值提醒');
  assert.match(unlock.content, /¥1120/, '应只统计 FIFO 扣减后的真实在手市值 ¥1120');
  assert.match(unlock.content, /¥17/, '省下罚金应为 round(1120×1.5%)=¥17');
  assert.doesNotMatch(unlock.content, /¥10000|¥150/, '绝不可虚报已卖出的 ¥10000 或 ¥150');

  // 场景 B（先买后卖刹车）：3 天前买 10000 份，1 天前卖 9500 份，当前净值 1.18（剩余 500 份 = ¥590，罚金约 ¥9）
  const brakeAfterSell = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    funds: [{ code: '000001', name: '华夏成长', nav: 1.16, dailyChange: 1.8, navDate: '2026-12-10', type: '混合型' }],
    estimations: { '000001': { estNav: 1.18, estChangePercent: 1.8, isOfficialUpdated: false, forDate: '2026-12-11' } },
    transactions: [
      { id: 'b1', fundCode: '000001', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-12-08', accountId: 'alipay' },
      { id: 'b2', fundCode: '000001', type: 'sell', status: 'confirmed', amount: 9500, shares: 9500, nav: 1.0, confirmDate: '2026-12-10', accountId: 'alipay' },
    ],
    accounts,
    settings: { takeProfit: 10, stopLoss: -5 },
  });
  const brake = brakeAfterSell.find((a) => a.slotKey.startsWith('decision:fee_brake:000001'));
  assert.ok(brake, '剩余 500 份未满 7 天应按真实剩余市值刹车');
  assert.match(brake.content, /¥590/, '应只统计 FIFO 扣减后的真实未满 7 天市值 ¥590');
  assert.match(brake.content, /¥9/, '罚金应为 round(590×1.5%)=¥9');
  assert.doesNotMatch(brake.content, /¥10000|¥150/, '绝不可虚报已卖出的 ¥10000 或 ¥150');

  // 场景 C（多笔 FIFO 跨批次抵扣）：10 天前买 5000 + 3 天前买 5000，1 天前卖 6000 → 先扣完 10 天前 5000，再扣 3 天前 1000，仅剩 4000 份未满 7 天（@1.15 = ¥4600，罚金 ¥69）
  const multiLot = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    funds: [{ code: '014854', name: '嘉实半导体', nav: 1.15, dailyChange: 2.0, navDate: '2026-12-10', type: '混合型' }],
    transactions: [
      { id: 'm1', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 5000, shares: 5000, nav: 1.0, confirmDate: '2026-12-01', accountId: 'alipay' },
      { id: 'm2', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 5000, shares: 5000, nav: 1.0, confirmDate: '2026-12-08', accountId: 'alipay' },
      { id: 'm3', fundCode: '014854', type: 'sell', status: 'confirmed', amount: 6000, shares: 6000, nav: 1.0, confirmDate: '2026-12-10', accountId: 'alipay' },
    ],
    accounts,
    settings: { takeProfit: 10, stopLoss: -5 },
  });
  const multiBrake = multiLot.find((a) => a.slotKey.startsWith('decision:fee_brake:014854'));
  assert.ok(multiBrake, '多批次 FIFO 扣减后应识别剩余未满 7 天 4000 份');
  assert.match(multiBrake.content, /¥4600/);
  assert.match(multiBrake.content, /¥69/);
});

test('v5.7.1 不变量 9（P1-3 根治）：Infinity/-Infinity/NaN 与 200 字超长基金名脏数据轰炸零污染', () => {
  const longName = '超长异常名称基金'.repeat(25); // 200 字符
  const dirtyAlerts = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T14:35:00+08:00'),
    funds: [
      { code: 'D1', name: longName, nav: 1.2, dailyChange: 3.1, navDate: '2026-12-10', type: '混合型' },
      { code: 'D2', name: '无限涨跌脏基', nav: 1.0, dailyChange: Infinity, navDate: '2026-12-10', type: '混合型' },
      { code: 'D3', name: '负无限脏基', nav: Number.NaN, dailyChange: -Infinity, navDate: '2026-12-10', type: '混合型' },
    ],
    estimations: {
      D2: { estNav: Infinity, estChangePercent: Infinity, isOfficialUpdated: false, forDate: '2026-12-11' },
      D3: { estNav: -5, estChangePercent: Number.NaN, isOfficialUpdated: false, forDate: '2026-12-11' },
    },
    transactions: [
      { id: 'dt1', fundCode: 'D1', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01' },
      { id: 'dt2', fundCode: 'D2', type: 'buy', status: 'confirmed', amount: 5000, shares: 5000, nav: 1.0, confirmDate: '2026-10-01' },
      { id: 'dt3', fundCode: 'D3', type: 'buy', status: 'confirmed', amount: -999, shares: Number.NaN, nav: 1.0, confirmDate: '2026-10-01' },
    ],
    accounts: [{ id: 'alipay', name: '支付宝', role: 'real' }],
    settings: { takeProfit: 10, stopLoss: -5 },
  });

  assert.ok(dirtyAlerts.length > 0, '脏数据混入时有效持仓仍应正常产出尾盘单');
  for (const a of dirtyAlerts) {
    const joined = `${a.title}\n${a.content}`;
    assert.doesNotMatch(joined, /Infinity|NaN/i, `文案绝不可出现 Infinity 或 NaN：${joined}`);
    assert.ok(!joined.includes(longName), '200 字超长基金名必须截断保护，不得整段拼入');
    assert.match(joined, /…/, '超长基金名应带省略号截断');
  }

  const checkIn = evaluateScheduledCheckIns({
    nowMs: cnMs('2026-12-11T10:30:00+08:00'),
    tier: deriveProactivityPolicyFromLimit(15),
    holdings: [
      { code: 'D2', name: longName, todayChangePct: Infinity, todayProfit: Number.NaN, weightPct: 50 },
    ],
  });
  if (checkIn) {
    assert.doesNotMatch(`${checkIn.title} ${checkIn.content}`, /Infinity|NaN/i);
    assert.ok(!checkIn.content.includes(longName));
  }
});

test('v5.7.1 不变量 10（P1-4 & P2-1 根治）：App 跨午夜常驻自动归零防假死 + 手动 force 巡检不顶破配额计数', () => {
  const store = useProactiveStore.getState();
  store.setDailyChatLimit(6);
  store.updateProactiveSettings({
    enabled: true,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '08:00',
    proactiveChatDate: '2026-12-10',
    proactiveChatCountToday: 6, // 昨日用满 6/6
    intelChatDate: '2026-12-10',
    intelChatCountToday: 1,
    aiBriefDate: '2026-12-10',
    aiBriefUsedToday: 5,
    sentSlotsDate: '2026-12-10',
    sentSlotsToday: ['slot:morning_open:2026-12-10'],
    lastProactiveChatTs: cnMs('2026-12-10T21:00:00+08:00'),
    consecutiveDismisses: 0,
  });

  // 跨午夜不重启至次日 09:40（中国时间 UTC+8）
  const nextDay0940 = cnMs('2026-12-11T09:40:00+08:00');
  const nextStats = getTodayProactiveStats(useProactiveStore.getState(), nextDay0940);
  assert.equal(nextStats.today, '2026-12-11');
  assert.equal(nextStats.proactiveChatCountToday, 0, '跨午夜后今日已发条数必须归零');
  assert.equal(nextStats.intelChatCountToday, 0, '跨午夜后今日快讯数必须归零');
  assert.equal(nextStats.aiBriefUsedToday, 0, '跨午夜后今日 AI 润色数必须归零');
  assert.deepEqual(nextStats.sentSlotsToday, [], '跨午夜后今日已发槽位必须归零');

  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({ channel: 'companion', nowMs: nextDay0940 }),
    true
  );
  const checkIn = evaluateScheduledCheckIns({
    nowMs: nextDay0940,
    tier: deriveProactivityPolicyFromLimit(6),
    holdings: [{ code: '005827', name: '易方达蓝筹', todayChangePct: 0.5, todayProfit: 50 }],
    sentSlotsToday: nextStats.sentSlotsToday,
    deliveredTodayCount: nextStats.proactiveChatCountToday,
    lastDeliveredTs: useProactiveStore.getState().lastProactiveChatTs,
    consecutiveDismisses: 0,
  });
  assert.ok(checkIn, '跨午夜次日 09:40 陪伴打卡必须正常触发，不可被昨日 6/6 卡死');
  assert.equal(checkIn.slotKey, 'slot:morning_open:2026-12-11');

  // P2-1：已在 15/15 满额 + 23:30 夜间时，手动点击「立即巡检」(manualForce: true) 绝不可将计数顶成 16/15 或 4/3
  store.setDailyChatLimit(15);
  store.updateProactiveSettings({
    proactiveChatDate: '2026-12-11',
    proactiveChatCountToday: 15,
    intelChatDate: '2026-12-11',
    intelChatCountToday: 3,
    lastProactiveChatTs: cnMs('2026-12-11T21:00:00+08:00'),
  });
  const lateNight = cnMs('2026-12-11T23:30:00+08:00');
  useProactiveStore.getState().markProactiveChatDelivered('intel:manual-1', lateNight, {
    channel: 'intel',
    manualForce: true,
  });
  const afterManual = useProactiveStore.getState();
  assert.equal(afterManual.proactiveChatCountToday, 15, '手动 force 巡检不得把 15/15 顶成 16/15');
  assert.equal(afterManual.intelChatCountToday, 3, '手动 force 巡检不得把快讯子配额 3/3 顶成 4/3');

  // 源码级防回归：runner 与 UI 组件必须统一读取 getTodayProactiveStats
  const runnerSrc = fs.readFileSync(path.join(ROOT, 'src/services/proactiveIntelRunner.js'), 'utf8');
  const ctrlSrc = fs.readFileSync(path.join(ROOT, 'src/components/advisor/ProactiveFrequencyControl.jsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/components/settings/SesameSettingsPanel.jsx'), 'utf8');
  assert.match(runnerSrc, /getTodayProactiveStats/);
  assert.match(runnerSrc, /manualForce:\s*Boolean\(force\)/);
  assert.match(ctrlSrc, /getTodayProactiveStats/);
  assert.match(settingsSrc, /getTodayProactiveStats/);
});

test('v5.7.1 不变量 11（P1-5 根治）：晚间官方净值日结 1/5 抢跑拦截 + 覆盖达标/21:00兜底触发 + 消灭「。；」双标点', () => {
  const accounts = [{ id: 'alipay', name: '支付宝实盘', role: 'real' }];
  const baseTxs = [
    { id: 'f1', fundCode: 'BOND01', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    { id: 'f2', fundCode: 'EQ01', type: 'buy', status: 'confirmed', amount: 100000, shares: 100000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    { id: 'f3', fundCode: 'EQ02', type: 'buy', status: 'confirmed', amount: 100000, shares: 100000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    { id: 'f4', fundCode: 'EQ03', type: 'buy', status: 'confirmed', amount: 100000, shares: 100000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    { id: 'f5', fundCode: 'EQ04', type: 'buy', status: 'confirmed', amount: 100000, shares: 100000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
  ];

  // 19:35 仅 1/5 短债（1 万 / 41 万 = 2.4%）出净值 → 绝不可抢跑发报锁死当日复盘
  const onlyBondFunds = [
    { code: 'BOND01', name: '短债基金', nav: 1.0003, dailyChange: 0.03, navDate: '2026-12-11', type: '债券型' },
    { code: 'EQ01', name: '权益一', nav: 1.0, dailyChange: 0, navDate: '2026-12-10', type: '混合型' },
    { code: 'EQ02', name: '权益二', nav: 1.0, dailyChange: 0, navDate: '2026-12-10', type: '混合型' },
    { code: 'EQ03', name: '权益三', nav: 1.0, dailyChange: 0, navDate: '2026-12-10', type: '混合型' },
    { code: 'EQ04', name: '权益四', nav: 1.0, dailyChange: 0, navDate: '2026-12-10', type: '混合型' },
  ];
  const early1935 = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T19:35:00+08:00'),
    funds: onlyBondFunds,
    transactions: baseTxs,
    accounts,
  });
  assert.equal(
    early1935.some((a) => a.slotKey.startsWith('decision:eod_recap:')),
    false,
    '19:35 仅 1/5（2.4% 市值）更新净值时绝不可抢跑发报'
  );

  // 20:30 4 只大额权益基全部出净值（覆盖 40/41 = 97.6% >= 80%）→ 正常发报，且绝无「。；」双标点
  const mostlyUpdatedFunds = [
    { code: 'BOND01', name: '短债基金', nav: 1.0, dailyChange: 0, navDate: '2026-12-10', type: '债券型' },
    { code: 'EQ01', name: '权益一', nav: 1.02, dailyChange: 2.0, navDate: '2026-12-11', type: '混合型' },
    { code: 'EQ02', name: '权益二', nav: 0.99, dailyChange: -1.0, navDate: '2026-12-11', type: '混合型' },
    { code: 'EQ03', name: '权益三', nav: 1.01, dailyChange: 1.0, navDate: '2026-12-11', type: '混合型' },
    { code: 'EQ04', name: '权益四', nav: 1.01, dailyChange: 1.0, navDate: '2026-12-11', type: '混合型' },
  ];
  const ready2030 = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T20:30:00+08:00'),
    funds: mostlyUpdatedFunds,
    transactions: baseTxs,
    accounts,
  });
  const eodReady = ready2030.find((a) => a.slotKey === 'decision:eod_recap:2026-12-11');
  assert.ok(eodReady, '市值覆盖率 >= 80% 后应正常触发晚间真实日结');
  assert.doesNotMatch(eodReady.content, /。；/, '日结文案不得出现「。；」双标点');

  // 21:05 晚间兜底窗：即便仍有部分未出（如 QDII 延迟），允许兜底播报已落定部分
  const fallback2105 = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T21:05:00+08:00'),
    funds: onlyBondFunds,
    transactions: baseTxs,
    accounts,
  });
  const eodFallback = fallback2105.find((a) => a.slotKey === 'decision:eod_recap:2026-12-11');
  assert.ok(eodFallback, '21:00 后应允许部分覆盖兜底汇总');
  assert.doesNotMatch(eodFallback.content, /。；/, '兜底日结文案同样不得出现「。；」双标点');
});

test('v5.7.1 不变量 12（P2-2 & P2-3 根治）：定时减仓大涨/大跌专属文案 + 设置页频次控件不锁死在快讯开关内', () => {
  const accounts = [{ id: 'alipay', name: '支付宝实盘', role: 'real' }];

  // P2-2A：定时减仓日盘中大涨 +4.00% → 独立正向落袋文案，绝不可输出「今日盘面平稳」
  const sellSurge = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T11:00:00+08:00'),
    funds: [{ code: '014854', name: '嘉实半导体增强A', nav: 1.0, dailyChange: 4.0, navDate: '2026-12-10', type: '混合型' }],
    estimations: { '014854': { estNav: 1.04, estChangePercent: 4.0, isOfficialUpdated: false, forDate: '2026-12-11' } },
    transactions: [
      { id: 's1', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    dcaPlans: [
      { id: 'sell-1', fundCode: '014854', fundName: '嘉实半导体增强A', amount: 2000, direction: 'sell', frequency: 'weekly', dayOfWeek: 5, isActive: true },
    ],
    accounts,
  });
  const surgeAlert = sellSurge.find((a) => a.slotKey === 'decision:dca:sell-1:2026-12-11');
  assert.ok(surgeAlert, '定时减仓日盘中大涨应触发护航建议');
  assert.match(surgeAlert.content, /走强|落袋/, '大涨 +4.00% 应给出借冲高分批落袋建议');
  assert.doesNotMatch(surgeAlert.content, /盘面平稳/, '大涨 +4.00% 绝不可落入「今日盘面平稳」默认文案');

  // P2-2B：定时减仓日盘中大跌 -2.50% → 避免低位机械割肉建议
  const sellDrop = evaluateActionablePortfolioAlerts({
    nowMs: cnMs('2026-12-11T11:00:00+08:00'),
    funds: [{ code: '014854', name: '嘉实半导体增强A', nav: 1.0, dailyChange: -2.5, navDate: '2026-12-10', type: '混合型' }],
    estimations: { '014854': { estNav: 0.975, estChangePercent: -2.5, isOfficialUpdated: false, forDate: '2026-12-11' } },
    transactions: [
      { id: 's2', fundCode: '014854', type: 'buy', status: 'confirmed', amount: 10000, shares: 10000, nav: 1.0, confirmDate: '2026-10-01', accountId: 'alipay' },
    ],
    dcaPlans: [
      { id: 'sell-2', fundCode: '014854', fundName: '嘉实半导体增强A', amount: 2000, direction: 'sell', frequency: 'weekly', dayOfWeek: 5, isActive: true },
    ],
    accounts,
  });
  const dropAlert = sellDrop.find((a) => a.slotKey === 'decision:dca:sell-2:2026-12-11');
  assert.ok(dropAlert, '定时减仓日盘中大跌应触发护航建议');
  assert.match(dropAlert.content, /回撤|顺延|减半/, '大跌 -2.50% 应提示低位勿机械减仓');
  assert.doesNotMatch(dropAlert.content, /盘面平稳/);

  // P2-3：SesameSettingsPanel 中 ProactiveFrequencyControl 必须位于 proactive.intelEnabled 条件块之外
  const panelSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/settings/SesameSettingsPanel.jsx'),
    'utf8'
  );
  const freqIdx = panelSrc.indexOf('<ProactiveFrequencyControl');
  const intelBlockIdx = panelSrc.indexOf('{proactive.intelEnabled && (');
  assert.ok(
    freqIdx > 0 && intelBlockIdx > 0 && freqIdx < intelBlockIdx,
    'ProactiveFrequencyControl 必须独立于 proactive.intelEnabled，关闭快讯巡检后仍可调上限、免打扰与看盘'
  );
});
