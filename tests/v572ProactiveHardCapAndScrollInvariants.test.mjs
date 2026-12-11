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
  buildNativeWatchdogPolicySnapshot,
  getTodayProactiveStats,
  withProactivePatrolLock,
} = await import('../src/store/useProactiveStore.js');
const { default: useChatStore } = await import('../src/store/useChatStore.js');
const { deriveSesameAvatarState } = await import('../src/store/useSesameStore.js');
const { evaluateScheduledCheckIns } = await import('../src/services/proactiveAgentEngine.js');
const {
  captureTabScrollAnchor,
  isScrollerNearBottom,
  resolveTabRestoreTarget,
  shouldRecordScrollEvent,
} = await import('../src/utils/advisorScrollAnchor.js');

const cnMs = (iso) => Date.parse(iso);

function resetProactiveForDay({
  date = '2026-12-12',
  limit = 3,
  used = 0,
  intelUsed = 0,
  lastTs = 0,
  enabled = true,
} = {}) {
  const store = useProactiveStore.getState();
  store.setDailyChatLimit(limit);
  store.updateProactiveSettings({
    enabled,
    intelEnabled: true,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '08:00',
    proactiveChatDate: date,
    proactiveChatCountToday: used,
    intelChatDate: date,
    intelChatCountToday: intelUsed,
    sentSlotsDate: date,
    sentSlotsToday: [],
    notifiedDate: date,
    notifiedTodayCount: 0,
    notifiedKeysToday: [],
    lastProactiveChatTs: lastTs,
    consecutiveDismisses: 0,
  });
}

test('v5.7.2 不变量 1（原子配额占坑与并发零击穿）：剩余 1 个名额时并发争抢仅放行 1 次，且支持去重回滚', () => {
  resetProactiveForDay({ date: '2026-12-12', limit: 3, used: 2, intelUsed: 0, lastTs: 0 });
  const nowMs = cnMs('2026-12-12T10:30:00+08:00');

  const channels = ['decision', 'intel', 'watch', 'companion', 'decision', 'intel'];
  const results = channels.map((ch, i) =>
    useProactiveStore.getState().tryConsumeProactiveQuota({
      channel: ch,
      slotKey: `${ch}:race-${i}`,
      isP0Macro: true,
      isCriticalStatutory: true,
      nowMs,
    })
  );

  const allowedList = results.filter((r) => r.allowed);
  assert.equal(allowedList.length, 1, '剩余 1 个名额被多通道并发争抢时，严格只能放行 1 次');
  assert.equal(
    useProactiveStore.getState().proactiveChatCountToday,
    3,
    '放行后今日计数精确到达上限 3/3'
  );

  // 后续即使冷却过完、时间推后 3 小时，到达 3/3 后一律被拦截
  const laterAttempt = useProactiveStore.getState().tryConsumeProactiveQuota({
    channel: 'decision',
    slotKey: 'decision:after-cap',
    isP0Macro: true,
    nowMs: nowMs + 3 * 3600 * 1000,
  });
  assert.equal(laterAttempt.allowed, false);
  assert.equal(laterAttempt.reason, 'daily_limit_reached');

  // 若首次写入因去重未落盘，rollbackConsumedQuota 必须精确还原名额与槽位
  useProactiveStore.getState().rollbackConsumedQuota(allowedList[0].rollbackToken);
  const afterRollback = useProactiveStore.getState();
  assert.equal(afterRollback.proactiveChatCountToday, 2, '回滚后计数应恢复为 2');
  assert.equal(afterRollback.sentSlotsToday.includes('decision:race-0'), false, '回滚后槽位应清除');
});

test('v5.7.2 不变量 2（底层写入口硬门禁）：到达上限或静默时直接调 appendProactiveMessage 一律拦截，仅 manualForce 放行', () => {
  const nowDate = getTodayProactiveStats({}, Date.now()).today;
  resetProactiveForDay({ date: nowDate, limit: 3, used: 3, intelUsed: 1, lastTs: Date.now() - 3600_000 });

  const chat = useChatStore.getState();
  const sid = chat.createSession('上限拦截验证', { forceNew: true });
  chat.selectSession(sid);
  const beforeMsgs = useChatStore.getState().getActiveSession().messages.length;
  const beforeInbox = useChatStore.getState().intelInbox.length;

  const blockedId = useChatStore.getState().appendProactiveMessage({
    dedupKey: `leak-test-${Date.now()}`,
    content: '试图绕过上限的漏网主动消息',
    model: '芝麻主动简报',
  });
  assert.equal(blockedId, null, '到达每日上限 3/3 后直接调 appendProactiveMessage 必须被硬拦截');
  assert.equal(useChatStore.getState().getActiveSession().messages.length, beforeMsgs);
  assert.equal(useChatStore.getState().intelInbox.length, beforeInbox);

  // 静默模式（0 条/天）同样硬拦截
  resetProactiveForDay({ date: nowDate, limit: 0, used: 0, enabled: false });
  const silentBlocked = useChatStore.getState().appendProactiveMessage({
    dedupKey: `silent-leak-${Date.now()}`,
    content: '静默模式漏网消息',
  });
  assert.equal(silentBlocked, null, '静默模式直接调 appendProactiveMessage 必须返回 null');

  // 用户手动点「立即巡检」(manualForce: true) 允许写入展示
  const manualId = useChatStore.getState().appendProactiveMessage(
    {
      dedupKey: `manual-force-${Date.now()}`,
      content: '用户手动点击立即巡检返回的情报',
    },
    { manualForce: true }
  );
  assert.ok(manualId, '显式 manualForce: true 的手动巡检应正常展示');

  // 恢复默认状态，避免污染后续单测
  resetProactiveForDay({ date: nowDate, limit: 6, used: 0, enabled: true });
});

test('v5.7.2 不变量 3（独立通知封顶 + 双端原生额度合并 + 全局巡检串行锁）', async () => {
  resetProactiveForDay({ date: '2026-12-12', limit: 3, used: 3, intelUsed: 1, lastTs: 0 });
  const noonMs = cnMs('2026-12-12T11:30:00+08:00');

  // 今日聊天已满 3/3，即便 notifiedTodayCount === 0，独立通知通道也绝不可穿透
  assert.equal(
    useProactiveStore.getState().canPushNotification('threshold:005827:tp:2026-12-12', {
      isOffHours: false,
      forDeliveredChat: false,
      nowMs: noonMs,
    }),
    false,
    '今日主动上限已达 3/3 时，独立通知通道必须被硬拦截'
  );

  // 伴随刚投递的第 3/3 条聊天消息的配套通知，在通知预算内允许推送
  assert.equal(
    useProactiveStore.getState().canPushNotification('decision:preclose:2026-12-12', {
      isOffHours: false,
      forDeliveredChat: true,
      nowMs: noonMs,
    }),
    true,
    '伴随第 3/3 条已占坑聊天的配套通知应正常放行'
  );

  // 跨端额度合并：上限 3 条，Android 原生后台 Watchdog 已消耗 2 条，JS 合并后最多只剩 1 条
  resetProactiveForDay({ date: '2026-12-12', limit: 3, used: 0, intelUsed: 0, lastTs: 0 });
  useProactiveStore.getState().reconcileNativeQuotaUsage({
    quotaDate: '2026-12-12',
    usedDelta: 2,
    intelUsedDelta: 1,
    lastDeliveredTs: cnMs('2026-12-12T09:30:00+08:00'),
    nowMs: noonMs,
  });
  const afterMerge = useProactiveStore.getState();
  assert.equal(afterMerge.proactiveChatCountToday, 2);
  assert.equal(afterMerge.intelChatCountToday, 1);
  // 3 条上限下新闻子配额 = 1，原生后台已发 1 条新闻，JS 侧再想发新闻必须被拒
  assert.equal(
    afterMerge.canDeliverProactiveChat({ channel: 'intel', nowMs: noonMs }),
    false,
    '原生后台已用完 1/1 新闻子配额，JS 侧不得再发新闻'
  );
  // 但账本决策还可发最后 1 条（2 -> 3），之后彻底封顶
  const lastOne = afterMerge.tryConsumeProactiveQuota({
    channel: 'decision',
    slotKey: 'decision:last-slot',
    nowMs: noonMs,
  });
  assert.equal(lastOne.allowed, true);
  assert.equal(
    useProactiveStore.getState().canDeliverProactiveChat({
      channel: 'decision',
      nowMs: noonMs + 3 * 3600 * 1000,
    }),
    false,
    'JS + Android 原生合计达到 3/3 后必须彻底静默'
  );

  // 全局巡检互斥锁：并发两次调用仅执行一次飞行体
  let runCount = 0;
  const p1 = withProactivePatrolLock(async () => {
    runCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return 'ok';
  });
  const p2 = withProactivePatrolLock(async () => {
    runCount += 1;
    return 'dup';
  });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(runCount, 1, '并发触发全局巡检时必须复用飞行中 Promise，禁止并行重叠');
  assert.equal(r1, 'ok');
  assert.equal(r2, 'ok');
});

test('v5.7.2 不变量 4（Android 原生 Watchdog 硬上限对齐 + 伪 P0 过滤 + 实时镜像同步）', () => {
  // 策略镜像验证
  resetProactiveForDay({ date: '2026-12-12', limit: 0, used: 0, enabled: false });
  const silentSnap = buildNativeWatchdogPolicySnapshot(
    useProactiveStore.getState(),
    cnMs('2026-12-12T10:00:00+08:00')
  );
  assert.equal(silentSnap.enabled, false, '静默模式同步给原生的 enabled 必须为 false');
  assert.equal(silentSnap.dailyChatLimit, 0);

  resetProactiveForDay({ date: '2026-12-12', limit: 6, used: 4, intelUsed: 1, enabled: true });
  const activeSnap = buildNativeWatchdogPolicySnapshot(
    useProactiveStore.getState(),
    cnMs('2026-12-12T10:00:00+08:00')
  );
  assert.equal(activeSnap.enabled, true);
  assert.equal(activeSnap.dailyChatLimit, 6);
  assert.equal(activeSnap.intelSubQuota, 1);
  assert.equal(activeSnap.usedToday, 4);
  assert.equal(activeSnap.intelUsedToday, 1);

  // Android 原生源码核验
  const workerJava = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/shuonan/yangji/SesameWatchdogWorker.java'),
    'utf8'
  );
  const pluginJava = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/shuonan/yangji/SesameLiveActivityPlugin.java'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/components/advisor/SesameHubModal.jsx'), 'utf8');

  assert.match(workerJava, /canDeliverNativeP0Now/);
  assert.match(workerJava, /isWithinQuietHoursCn/);
  assert.match(workerJava, /isRealOfficialP0/);
  assert.match(workerJava, /COMMENTARY_SPEAKER_RE/);
  assert.match(workerJava, /TITLE_HYPOTHETICAL_RE/);
  assert.match(workerJava, /REALIZED_FACT_RE/);
  assert.match(workerJava, /syncPolicyAndQuota/);
  assert.match(workerJava, /consumeNativeQuotaDelta/);
  assert.match(workerJava, /recordNativeQuotaConsumed/);
  assert.match(workerJava, /pushedCount\s*<\s*1/, '原生 Watchdog 单次巡检最多推送 1 条');
  assert.match(pluginJava, /consumeWatchdogQuotaDelta/);
  assert.match(pluginJava, /syncPolicyAndQuota/);
  assert.match(appSrc, /useProactiveStore\.subscribe/);
  assert.match(appSrc, /consumeNativeWatchdogQuotaDelta/);
  assert.match(appSrc, /withProactivePatrolLock/);
  assert.doesNotMatch(
    hubSrc,
    /syncBackgroundWatchdog\(\{\s*enabled:\s*true/,
    'SesameHubModal 不得硬编码 enabled: true 绕过静默与上限策略'
  );
});

test('v5.7.2 不变量 5（跨 Tab 切换防 onScroll 覆写归零 + 芝麻聊天页 4 类切回场景 + WebView 布局延迟校准）', () => {
  // 1) onScroll 防污染门控
  assert.equal(
    shouldRecordScrollEvent({ isRestoring: true, committedTab: 'advisor', activeTab: 'advisor' }),
    false,
    '恢复窗口内必须拒收 onScroll，防止 WebView clamp 将锚点覆写为 0'
  );
  assert.equal(
    shouldRecordScrollEvent({ isRestoring: false, committedTab: 'portfolio', activeTab: 'advisor' }),
    false,
    '切 Tab 尚未提交完成时（committedTab !== activeTab）必须拒收 onScroll'
  );
  assert.equal(
    shouldRecordScrollEvent({ isRestoring: false, committedTab: 'advisor', activeTab: 'advisor' }),
    true
  );

  // 2) 首次进入已有历史消息的芝麻聊天页（无快照）-> 稳定滚到最新底部，绝不停在 0
  const firstVisit = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 0,
    advisorAnchor: null,
    advisorSessionId: 's-1',
    advisorMessageCount: 18,
    scrollHeight: 3600,
    clientHeight: 600,
  });
  assert.equal(firstVisit.mode, 'bottom');
  assert.equal(firstVisit.targetTop, 3000);

  // 3) 离开前处于底部附近 -> 切去其他 Tab 再切回（即使离开期间新增消息）-> 稳落最新底部
  const pinnedAnchor = captureTabScrollAnchor({
    tab: 'advisor',
    scrollTop: 2940,
    scrollHeight: 3600,
    clientHeight: 600,
    sessionId: 's-1',
    messageCount: 18,
  });
  assert.equal(pinnedAnchor.pinnedToBottom, true);
  assert.equal(isScrollerNearBottom({ scrollTop: 2940, scrollHeight: 3600, clientHeight: 600 }), true);

  const returnFromOtherTabPinned = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 0, // 即使旧逻辑曾误传 0，advisorAnchor 也保底正确贴底
    advisorAnchor: pinnedAnchor,
    advisorSessionId: 's-1',
    advisorMessageCount: 20,
    scrollHeight: 4100,
    clientHeight: 600,
  });
  assert.equal(returnFromOtherTabPinned.mode, 'bottom');
  assert.equal(returnFromOtherTabPinned.targetTop, 3500);

  // 4) 离开前故意停留在中间翻看历史记录（scrollTop = 1240）-> 切去其他 Tab 再切回，精确停在 1240
  const midHistoryAnchor = captureTabScrollAnchor({
    tab: 'advisor',
    scrollTop: 1240,
    scrollHeight: 3600,
    clientHeight: 600,
    sessionId: 's-1',
    messageCount: 18,
  });
  assert.equal(midHistoryAnchor.pinnedToBottom, false);

  const returnToMidHistory = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 1240,
    advisorAnchor: midHistoryAnchor,
    advisorSessionId: 's-1',
    advisorMessageCount: 18,
    scrollHeight: 3600,
    clientHeight: 600,
  });
  assert.equal(returnToMidHistory.mode, 'offset');
  assert.equal(returnToMidHistory.targetTop, 1240);

  // 5) 在控制中心切换了另一条历史会话（s-1 -> s-2）-> 切回自动落到 s-2 最新底部
  const switchedSession = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 1240,
    advisorAnchor: midHistoryAnchor,
    advisorSessionId: 's-2',
    advisorMessageCount: 12,
    scrollHeight: 2600,
    clientHeight: 600,
  });
  assert.equal(switchedSession.mode, 'bottom');
  assert.equal(switchedSession.targetTop, 2000);

  // 6) Android WebView 首帧 display:none -> block 尚未完成排版（scrollHeight === clientHeight）时标明需要多帧校准
  const webviewColdFrame = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 1240,
    advisorAnchor: midHistoryAnchor,
    advisorSessionId: 's-1',
    advisorMessageCount: 18,
    scrollHeight: 600,
    clientHeight: 600,
  });
  assert.equal(webviewColdFrame.needsLayoutSettle, true);

  const webviewColdBottom = resolveTabRestoreTarget({
    tab: 'advisor',
    savedTop: 0,
    advisorAnchor: pinnedAnchor,
    advisorSessionId: 's-1',
    advisorMessageCount: 18,
    scrollHeight: 600,
    clientHeight: 600,
  });
  assert.equal(webviewColdBottom.mode, 'bottom');
  assert.equal(webviewColdBottom.needsLayoutSettle, true);

  // 7) 源码级防回归检查
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  const advSrc = fs.readFileSync(path.join(ROOT, 'src/components/advisor/AdvisorView.jsx'), 'utf8');
  assert.match(appSrc, /isRestoringScrollRef/);
  assert.match(appSrc, /advisorScrollAnchorRef/);
  assert.match(appSrc, /resolveTabRestoreTarget/);
  assert.match(appSrc, /shouldRecordScrollEvent/);
  assert.doesNotMatch(appSrc, /setActiveTab\('portfolio'\)/, '返回键切回持有页必须统一走 handleChangeTab 保存滚动位置');
  assert.match(advSrc, /ResizeObserver/);
  assert.match(advSrc, /pendingBottomOnActivateRef/);
  assert.match(advSrc, /prevSessionIdRef/);
});

test('v5.7.2 不变量 6（周末/凌晨零误报 + 顶栏状态与时间锚点 + 设置页免打扰时间选择器防溢出）', () => {
  const holdings = [{ code: '005827', name: '易方达蓝筹', todayChangePct: 1.2, todayProfit: 120 }];
  const highTier = {
    id: 'companion',
    maxDailyChatMessages: 15,
    minIntervalMinutes: 18,
    allowedSlots: ['morning_open', 'noon_review', 'decision_window', 'post_close'],
  };

  // 周六凌晨 00:31、周六早 09:35、周日 09:35、工作日凌晨 00:31 均绝不可产出早盘前瞻
  const forbiddenTimes = [
    cnMs('2026-12-12T00:31:00+08:00'), // 周六凌晨 00:31（用户截图时刻）
    cnMs('2026-12-12T09:35:00+08:00'), // 周六 09:35
    cnMs('2026-12-13T09:35:00+08:00'), // 周日 09:35
    cnMs('2026-12-11T00:31:00+08:00'), // 周五凌晨 00:31
  ];
  for (const ts of forbiddenTimes) {
    const res = evaluateScheduledCheckIns({ nowMs: ts, tier: highTier, holdings });
    assert.equal(res, null, `非交易日或凌晨 ${new Date(ts).toISOString()} 严禁触发早盘前瞻`);
  }

  // 猫头状态文案在夜间免打扰 / 周末 / 休市下不得误显「盯盘中」
  const quietAvatar = deriveSesameAvatarState({
    hasApiKey: true,
    isQuietHours: true,
    isWeekday: false,
    isTradingSession: false,
  });
  assert.equal(quietAvatar.statusText, '在线 · 夜间免打扰');

  const weekendAvatar = deriveSesameAvatarState({
    hasApiKey: true,
    isQuietHours: false,
    isWeekday: false,
    isTradingSession: false,
  });
  assert.equal(weekendAvatar.statusText, '在线 · 周末复盘');

  const offHoursAvatar = deriveSesameAvatarState({
    hasApiKey: true,
    isQuietHours: false,
    isWeekday: true,
    isTradingSession: false,
  });
  assert.equal(offHoursAvatar.statusText, '在线 · 休市待命');

  // 聊天消息必须展示日期分割条与精确时间戳，避免旧消息被误认成刚发送
  const advSrc = fs.readFileSync(path.join(ROOT, 'src/components/advisor/AdvisorView.jsx'), 'utf8');
  assert.match(advSrc, /advisor-date-divider/);
  assert.match(advSrc, /advisor-bubble-time/);

  // 设置页「夜间免打扰时段」时间选择器必须用等分网格 + 不换行标签 + 防横向溢出
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/apple-stocks.css'), 'utf8');
  assert.match(
    cssSrc,
    /\.proactive-time-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+minmax\(0,\s*1fr\)/
  );
  assert.match(cssSrc, /\.proactive-time-field\s*>\s*span\s*\{[\s\S]*?white-space:\s*nowrap/);
  assert.match(cssSrc, /\.proactive-time-field input\[type="time"\][\s\S]*?max-width:\s*100%/);
});
