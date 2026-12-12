import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  aggregatePeriodicReviewInput,
  classifySessionTopic,
  extractSessionSummary,
  formatSafeCurrencyPnl,
  formatSafePctPnl,
  isIncompleteDraftSession,
  parseNaturalRule,
  synthesizeCleanSessionTitle,
} from '../src/utils/sesameSessionEngine.js';

// 模拟浏览器 localStorage 以便直接测试 useChatStore 全流程
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
};

const { default: useChatStore } = await import('../src/store/useChatStore.js');

test('不变量 1：主动情报推送双轨并存（同步写入 intelInbox 分类与当前聊天窗，同源幂等去重），点深聊建专属会话', () => {
  const store = useChatStore.getState();
  const baseSessionCount = store.sessions.length;
  const activeBefore = store.getActiveSession();
  const msgCountBefore = activeBefore.messages.length;

  const id1 = store.appendProactiveMessage({
    content: '【研究员快评】半导体尾盘净流入 42 亿，前十大重仓直接受益。',
    model: '芝麻主动简报 · 研究员',
    proactiveIntel: {
      id: 'intel-evt-001',
      sourceLabel: '东财 7×24 快讯',
      noticeCategory: '持仓快讯',
      title: '半导体尾盘资金净流入 42 亿',
      sourceUrl: 'https://kuaixun.eastmoney.com/',
      matchedFunds: [{ code: '588000', name: '华夏科创50' }],
    },
  });
  assert.ok(id1);

  // 同 ID 重复推送必须被去重拦截（两轨均不重复）
  const dup = useChatStore.getState().appendProactiveMessage({
    content: '重复推送',
    proactiveIntel: { id: 'intel-evt-001', title: '重复' },
  });
  assert.equal(dup, null);

  const afterPush = useChatStore.getState();
  assert.equal(afterPush.sessions.length, baseSessionCount);
  assert.equal(afterPush.getActiveSession().messages.length, msgCountBefore + 1);
  assert.equal(afterPush.getActiveSession().messages.at(-1).isProactive, true);
  assert.equal(afterPush.getActiveSession().messages.at(-1).intelId, id1);
  assert.equal(afterPush.intelInbox.length, 1);
  assert.equal(afterPush.intelInbox[0].read, false);
  assert.equal(afterPush.intelInbox[0].sourceUrl, 'https://kuaixun.eastmoney.com/');

  // 点「带上下文深聊」：新建独立深聊会话且标记已读；再次点击幂等跳转不重复建会话
  const chatId = afterPush.openIntelInChat(id1);
  assert.ok(chatId);
  const afterOpen = useChatStore.getState();
  assert.equal(afterOpen.activeSessionId, chatId);
  assert.equal(afterOpen.intelInbox[0].read, true);
  assert.equal(afterOpen.intelInbox[0].linkedSessionId, chatId);

  const chatIdAgain = afterOpen.openIntelInChat(id1);
  assert.equal(chatIdAgain, chatId);
  assert.equal(useChatStore.getState().sessions.length, afterOpen.sessions.length);
});

test('不变量 2：一句话教芝麻归类规则精准解析并优先于系统预设规则，AI 静默清洗冗长标题', () => {
  const parsed = parseNaturalRule('聊到美债、纳指的都归进海外配置');
  assert.ok(parsed);
  assert.deepEqual(parsed.keywords, ['美债', '纳指']);
  assert.equal(parsed.topicLabel, '海外配置');

  const store = useChatStore.getState();
  const added = store.addClassificationRule('聊到美债、纳指的都归进海外配置');
  assert.ok(added);
  assert.ok(useChatStore.getState().customTopics.some((t) => t.label === '海外配置'));

  const topic = classifySessionTopic(
    {
      title: '新对话',
      messages: [{ role: 'user', content: '请帮我看看纳指 ETF 和长端美债现在怎么配仓位？' }],
    },
    useChatStore.getState().customTopics,
    useChatStore.getState().classificationRules
  );
  assert.equal(topic.topicLabel, '海外配置');
  assert.equal(topic.source, 'rule');

  const cleanTitle = synthesizeCleanSessionTitle({
    title: '请先调用工具查询我的完整持仓组合，从',
    messages: [{ role: 'user', content: '请穿透分析我所有持仓基金的前十大重仓' }],
  });
  assert.equal(cleanTitle, '持仓穿透：前十大重仓复核');

  const summary = extractSessionSummary({
    messages: [
      { role: 'user', content: '看看重仓' },
      { role: 'assistant', isProactive: true, content: '【研究员快评】东财电报不应该污染摘要' },
      { role: 'assistant', content: '半导体合计占比 28.4%，建议保留红利底仓做对冲。' },
    ],
  });
  assert.ok(summary.includes('半导体合计占比 28.4%'));
});

test('不变量 3：未完成短草稿（≤2 条消息且已停止生成）自动识别折叠并支持一键清理，绝不误删正常对话', () => {
  const draft = {
    id: 'draft-1',
    title: '请穿透分析重仓',
    messages: [
      { role: 'user', content: '请穿透分析重仓' },
      { role: 'assistant', content: '(已停止生成)' },
    ],
  };
  const normal = {
    id: 'normal-1',
    title: '红利低波测算',
    messages: [
      { role: 'user', content: '红利低波怎么选' },
      { role: 'assistant', content: '长持优先 A 类，短持选 C 类更灵活。' },
      { role: 'user', content: '好的谢谢' },
    ],
  };

  assert.equal(isIncompleteDraftSession(draft), true);
  assert.equal(isIncompleteDraftSession(normal), false);

  // 注入一条草稿 + 一条正常对话，验证一键清理仅删草稿
  const store = useChatStore.getState();
  const sNormal = store.createSession('正常多轮', { forceNew: true });
  store.appendMessage(sNormal, { role: 'user', content: '分析一下红利低波' });
  store.appendMessage(sNormal, { role: 'assistant', content: '红利低波股息率稳健，适合做底仓。' });

  const sDraft = store.createSession('残缺草稿', { forceNew: true });
  store.appendMessage(sDraft, { role: 'user', content: '查持仓' });
  store.appendMessage(sDraft, { role: 'assistant', content: '(已停止生成)' });
  store.selectSession(sNormal);

  const removed = useChatStore.getState().cleanupIncompleteDrafts();
  assert.ok(removed >= 1);
  assert.equal(
    useChatStore.getState().sessions.some((s) => s.id === sDraft),
    false
  );
  assert.equal(
    useChatStore.getState().sessions.some((s) => s.id === sNormal),
    true
  );
});

test('不变量 4：对话结论一键记入今日复盘（自动去重）、日/周/月周期沉淀与点进追问闭环', () => {
  const store = useChatStore.getState();
  const rev1 = store.recordConclusionToTodayReview({
    sessionId: 'sess-alpha',
    title: '重仓集中度复核',
    conclusion: '科技仓位控制在 30% 以内，红利底仓不轻易减仓。',
    pnlAmount: 1428.5,
    pnlPct: 1.18,
  });
  assert.ok(rev1);
  assert.equal(rev1.period, 'daily');
  assert.equal(rev1.notes.length, 1);

  // 同一条 session 重复记入应去重
  const revDup = useChatStore.getState().recordConclusionToTodayReview({
    sessionId: 'sess-alpha',
    title: '重仓集中度复核',
    conclusion: '科技仓位控制在 30% 以内，红利底仓不轻易减仓。',
  });
  assert.equal(revDup.notes.length, 1);

  // 生成周复盘与月复盘
  const wk = useChatStore.getState().generatePeriodicReview({ period: 'weekly', pnlAmount: 2100, pnlPct: 1.85 });
  const mo = useChatStore.getState().generatePeriodicReview({ period: 'monthly', pnlAmount: 4800, pnlPct: 3.86 });
  assert.equal(wk.period, 'weekly');
  assert.equal(mo.period, 'monthly');

  // 点进追问自动拉起带复盘上下文的新会话
  const followId = useChatStore.getState().openReviewFollowUp(rev1.id);
  assert.ok(followId);
  const followSession = useChatStore.getState().sessions.find((s) => s.id === followId);
  assert.ok(followSession?.messages?.[0]?.content.includes('复盘追问上下文'));
});

test('不变量 5：全端软件名已改为「芝麻养基」、版本号合法且与 Android 同源、新图标与暖白 Adaptive Icon 背景就位', () => {
  const root = process.cwd();
  const stringsXml = fs.readFileSync(path.join(root, 'android/app/src/main/res/values/strings.xml'), 'utf8');
  const capConfig = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  const bgColorXml = fs.readFileSync(path.join(root, 'android/app/src/main/res/values/ic_launcher_background.xml'), 'utf8');

  assert.ok(stringsXml.includes('<string name="app_name">芝麻养基</string>'));
  assert.equal(capConfig.appName, '芝麻养基');
  assert.ok(indexHtml.includes('<title>芝麻养基</title>'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `package.json 版本号必须是合法 semver，当前 ${pkg.version}`);
  assert.ok(gradle.includes(`versionName "${pkg.version}"`));
  assert.ok(bgColorXml.includes('#F9F7F1'));
  const iconSize = fs.statSync(path.join(root, 'public/app-icon.png')).size;
  assert.ok(iconSize > 5000 && iconSize < 80 * 1024, `public/app-icon.png 体积应 <80KB，当前 ${iconSize}B`);
  assert.ok(
    fs.statSync(path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_app_icon.png')).size > 5000
  );
});

test('不变量 6（P1-1）：一句话教芝麻归类对已有历史会话即时生效，兼容「把…」前缀且不重复建预设同名专题', () => {
  const store = useChatStore.getState();

  // 先创建一条历史会话，此时尚无自定义规则（默认落在日常问答）
  const histId = store.createSession('历史美债讨论', { forceNew: true });
  store.appendMessage(histId, { role: 'user', content: '最近长端美债和黄金怎么配？' });
  store.appendMessage(histId, { role: 'assistant', content: '可以做股债均衡配置。' });

  const histBefore = useChatStore.getState().sessions.find((s) => s.id === histId);
  assert.equal(histBefore.manualTopicId, '');

  // 使用「把…」前缀新增规则，验证解析与对历史会话即时生效
  const rule = useChatStore.getState().addClassificationRule('把黄金、避险资产归进避险防守');
  assert.ok(rule);
  assert.deepEqual(rule.keywords, ['黄金', '避险资产']);
  assert.equal(rule.topicLabel, '避险防守');

  const reclassified = classifySessionTopic(
    histBefore,
    useChatStore.getState().customTopics,
    useChatStore.getState().classificationRules
  );
  assert.equal(reclassified.topicLabel, '避险防守');
  assert.equal(reclassified.source, 'rule');

  // 规则指向系统预设专题「持仓诊断」时，绝不能生成同名重复自定义专题
  const presetRule = useChatStore.getState().addClassificationRule('把调仓计划归进持仓诊断');
  assert.ok(presetRule);
  assert.equal(
    useChatStore.getState().customTopics.some((t) => t.label === '持仓诊断'),
    false
  );
  const dupCustom = useChatStore.getState().addCustomTopic('持仓诊断');
  assert.equal(dupCustom.id, 'diagnosis');
  assert.equal(
    useChatStore.getState().customTopics.some((t) => t.label === '持仓诊断'),
    false
  );
});

test('不变量 7（P1-2）：流式生成中（isPending）及 30 秒宽限期内的会话绝不被误判或一键清理误删', () => {
  const now = 1_700_000_000_000;
  const pendingSession = {
    id: 'sess-pending',
    title: '正在生成中',
    updatedAt: now - 60_000,
    messages: [
      { role: 'user', content: '帮我分析组合', createdAt: now - 60_000 },
      { role: 'assistant', content: '', isPending: true, createdAt: now - 60_000 },
    ],
  };
  assert.equal(isIncompleteDraftSession(pendingSession, 'other-id', now), false);

  const freshSession = {
    id: 'sess-fresh',
    title: '刚发出的提问',
    updatedAt: now - 10_000,
    messages: [{ role: 'user', content: '刚发出去 10 秒', createdAt: now - 10_000 }],
  };
  assert.equal(isIncompleteDraftSession(freshSession, 'other-id', now), false);
  // 超过 30 秒宽限期后才判定为未完成草稿
  assert.equal(isIncompleteDraftSession(freshSession, 'other-id', now + 35_000), true);

  // Store 端验证：一键清理不会误删 isPending 会话
  const store = useChatStore.getState();
  const sPending = store.createSession('流式生成会话', { forceNew: true });
  store.appendMessage(sPending, { role: 'user', content: '正在问问题' });
  store.appendMessage(sPending, { role: 'assistant', content: '', isPending: true });
  const sOther = store.createSession('其他活跃会话', { forceNew: true });
  store.selectSession(sOther);

  useChatStore.getState().cleanupIncompleteDrafts();
  assert.equal(
    useChatStore.getState().sessions.some((s) => s.id === sPending),
    true
  );
});

test('不变量 8（P1-3）：极端/非数字盈亏永不输出 NaN 且负号位于 ¥ 之前，CSS 具备防横向溢出约束', () => {
  assert.equal(formatSafeCurrencyPnl('not-a-number'), '¥0.00');
  assert.equal(formatSafeCurrencyPnl(NaN), '¥0.00');
  assert.equal(formatSafeCurrencyPnl(Infinity), '¥0.00');
  assert.equal(formatSafeCurrencyPnl(-999999999.99), '-¥999,999,999.99');
  assert.equal(formatSafeCurrencyPnl(12345.6), '+¥12,345.60');
  assert.equal(formatSafePctPnl('bad'), '0.00%');
  assert.equal(formatSafePctPnl(-12.345), '-12.35%');
  assert.equal(formatSafePctPnl(3.5), '+3.50%');

  const css = fs.readFileSync(path.join(process.cwd(), 'src/styles/apple-stocks.css'), 'utf8');
  const fundTagBlock = css.slice(css.indexOf('.sesame-hub-v56-fund-tag'), css.indexOf('.sesame-hub-v56-intel-summary'));
  assert.ok(fundTagBlock.includes('overflow-wrap: anywhere'));
  assert.ok(fundTagBlock.includes('max-width: 100%'));
  const summaryBlock = css.slice(css.indexOf('.sesame-hub-v56-intel-summary'), css.indexOf('.sesame-hub-v56-intel-foot'));
  assert.ok(summaryBlock.includes('overflow-wrap: anywhere'));
  assert.ok(summaryBlock.includes('max-width: 100%'));
});

test('不变量 9（P1-4）：src/ 用户可见文案与提示词全量更名为「芝麻养基」，杜绝残留「养基助手」与旧版本号', () => {
  const srcRoot = path.join(process.cwd(), 'src');
  const offenders = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(js|jsx)$/.test(entry.name)) {
        const raw = fs.readFileSync(full, 'utf8');
        // 去除块注释与行注释，仅检查运行时代码与文案
        const stripped = raw
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/^\s*\/\/.*$/gm, '');
        if (stripped.includes('养基助手')) {
          offenders.push(path.relative(srcRoot, full));
        }
      }
    }
  }

  walk(srcRoot);
  assert.deepEqual(offenders, [], `以下源码仍残留「养基助手」: ${offenders.join(', ')}`);

  const settingsCode = fs.readFileSync(
    path.join(srcRoot, 'components/settings/SettingsPage.jsx'),
    'utf8'
  );
  assert.equal(settingsCode.includes('v5.2.4'), false);
  assert.ok(settingsCode.includes('pkg.version'));
});

test('不变量 10（P1-5 + P2-2）：复盘点进追问双击幂等复用、周/月复盘真实周期聚合且自定义专题可删无死代码', () => {
  const store = useChatStore.getState();
  const rev = store.generatePeriodicReview({
    period: 'daily',
    nowMs: new Date(2026, 10, 18, 15, 0, 0).getTime(),
    pnlAmount: -320.5,
    pnlPct: -0.82,
    pnlScopeLabel: '今日估算',
  });

  // 连续双击「点进追问」必须幂等复用同一会话，不重复创建
  const countBefore = useChatStore.getState().sessions.length;
  const s1 = useChatStore.getState().openReviewFollowUp(rev.id);
  const s2 = useChatStore.getState().openReviewFollowUp(rev.id);
  assert.ok(s1);
  assert.equal(s2, s1);
  assert.equal(useChatStore.getState().sessions.length, countBefore + 1);

  const followSess = useChatStore.getState().sessions.find((s) => s.id === s1);
  assert.ok(followSess.messages[0].content.includes('-¥320.50'));
  assert.equal(followSess.messages[0].content.includes('¥-'), false);

  // 周复盘聚合：无日快照时不把今日盈亏冒充周收益
  const wednesday = new Date(2026, 11, 9, 15, 0, 0).getTime(); // 2026-12-09 周三
  const weeklyNoSnap = aggregatePeriodicReviewInput({
    period: 'weekly',
    nowMs: wednesday,
    transactions: [
      { date: '2026-12-07', type: 'buy', fundName: '沪深300ETF', amount: 1000 },
      { date: '2026-12-09', type: 'sell', fundName: '红利低波', amount: 500 },
    ],
    dailyReviews: [],
    todaySnapshot: { totalDayProfit: 888.88, totalDayProfitPct: 2.34 },
  });
  assert.equal(weeklyNoSnap.pnlAmount, 0);
  assert.equal(weeklyNoSnap.pnlPct, 0);
  assert.ok(weeklyNoSnap.pnlScopeLabel.includes('暂无历史日快照'));
  assert.equal(weeklyNoSnap.operations.length, 2);

  // 周复盘聚合：有周期内多日快照时准确累加
  const weeklyWithSnap = aggregatePeriodicReviewInput({
    period: 'weekly',
    nowMs: wednesday,
    transactions: [],
    dailyReviews: [
      { period: 'daily', periodKey: '2026-12-07', pnlAmount: 100, pnlPct: 1.0 },
      { period: 'daily', periodKey: '2026-12-08', pnlAmount: 250, pnlPct: 2.0 },
      { period: 'daily', periodKey: '2026-11-30', pnlAmount: 9999, pnlPct: 10.0 }, // 上周数据应被排除
    ],
    todaySnapshot: { totalDayProfit: 888.88, totalDayProfitPct: 2.34 },
  });
  assert.equal(weeklyWithSnap.pnlAmount, 350);
  assert.equal(weeklyWithSnap.pnlPct, 3.02);
  assert.ok(weeklyWithSnap.pnlScopeLabel.includes('2 日累计'));

  // P2-2：自定义专题删除可用，且无未接入 UI 的 setSessionTopic 死代码
  assert.equal(typeof useChatStore.getState().setSessionTopic, 'undefined');
  const customTopic = useChatStore.getState().addCustomTopic('临时专题');
  assert.ok(useChatStore.getState().customTopics.some((t) => t.id === customTopic.id));
  useChatStore.getState().removeCustomTopic(customTopic.id);
  assert.equal(
    useChatStore.getState().customTopics.some((t) => t.id === customTopic.id),
    false
  );
});
