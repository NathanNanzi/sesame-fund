/**
 * advisorScrollAnchor — 跨 Tab 与「芝麻」聊天页滚动锚点纯逻辑模块
 *
 * 解决共享滚动容器（.app-scroll-v2）在 Android WebView / Capacitor 下的 4 类滚顶根因：
 * 1. 切 Tab 瞬间（display:none -> display:block）与旧 Tab 惯性滚动触发 onScroll，将已存锚点覆写为 0；
 * 2. 首次打开已有历史消息的芝麻聊天页时未锚定底部，导致停在最顶端；
 * 3. 离开芝麻页期间收到主动消息或切换历史会话，切回时未滚到最新底部；
 * 4. WebView 切回首帧布局未完全展开（scrollHeight 暂小），单次赋 scrollTop 被浏览器 clamp 到 0。
 */

export const ADVISOR_BOTTOM_THRESHOLD_PX = 120;

/**
 * 判断滚动容器当前是否处于底部吸附区
 */
export function isScrollerNearBottom(
  { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {},
  thresholdPx = ADVISOR_BOTTOM_THRESHOLD_PX
) {
  const maxTop = Math.max(0, Number(scrollHeight || 0) - Number(clientHeight || 0));
  if (maxTop <= 0) return true;
  const distFromBottom = maxTop - Math.max(0, Number(scrollTop || 0));
  return distFromBottom <= thresholdPx;
}

/**
 * 采集离开某个 Tab 时的快照（advisor 额外保存是否处于底部吸附区与会话 ID）
 */
export function captureTabScrollAnchor({
  tab,
  scrollTop = 0,
  scrollHeight = 0,
  clientHeight = 0,
  sessionId = '',
  messageCount = 0,
} = {}) {
  const safeTop = Math.max(0, Number(scrollTop) || 0);
  const maxTop = Math.max(0, Number(scrollHeight || 0) - Number(clientHeight || 0));
  const clampedTop = maxTop > 0 ? Math.min(safeTop, maxTop) : safeTop;
  const pinnedToBottom = isScrollerNearBottom({
    scrollTop: clampedTop,
    scrollHeight,
    clientHeight,
  });

  return {
    tab: String(tab || ''),
    scrollTop: clampedTop,
    pinnedToBottom,
    hasSnapshot: true,
    sessionId: String(sessionId || ''),
    messageCount: Math.max(0, Number(messageCount) || 0),
  };
}

/**
 * 决定当前 onScroll 事件是否允许更新保存的滚动位置
 * - 切换恢复窗口内或 committedTab !== activeTab 时一律拒收，防止浏览器 clamp/惯性滚动把已存位置覆写成 0
 */
export function shouldRecordScrollEvent({
  isRestoring = false,
  committedTab = '',
  activeTab = '',
} = {}) {
  if (isRestoring) return false;
  if (!activeTab || committedTab !== activeTab) return false;
  return true;
}

/**
 * 计算切入目标 Tab 时应恢复的滚动目标：
 * - 普通 Tab：恢复上次保存的 scrollTop（无记录则为 0）
 * - advisor 聊天页：
 *   1) 有消息且首次进入（无快照），或切换了会话，或离开前处于底部，或离开期间收到新消息且原本贴底/强制到底
 *      -> mode = 'bottom'，稳定滚到最新底部（maxScrollTop）
 *   2) 离开前用户停留在中间历史记录（pinnedToBottom = false 且 savedTop > 0 且同会话）
 *      -> mode = 'offset'，精确恢复到离开前的阅读位置 savedTop
 *   3) 零消息欢迎页 -> mode = 'offset', targetTop = 0
 */
export function resolveTabRestoreTarget({
  tab,
  savedTop = 0,
  advisorAnchor = null,
  advisorSessionId = '',
  advisorMessageCount = 0,
  forceAdvisorBottom = false,
  scrollHeight = 0,
  clientHeight = 0,
} = {}) {
  const maxTop = Math.max(0, Number(scrollHeight || 0) - Number(clientHeight || 0));

  if (tab !== 'advisor') {
    const safeSaved = Math.max(0, Number(savedTop) || 0);
    return {
      mode: 'offset',
      targetTop: maxTop > 0 ? Math.min(safeSaved, maxTop) : safeSaved,
      needsLayoutSettle: safeSaved > 0 && maxTop < safeSaved,
    };
  }

  // 零消息欢迎态停在顶部即可
  if (advisorMessageCount <= 0) {
    return {
      mode: 'offset',
      targetTop: 0,
      needsLayoutSettle: false,
    };
  }

  const hasSnapshot = Boolean(advisorAnchor?.hasSnapshot);
  const sessionChanged =
    hasSnapshot &&
    Boolean(advisorSessionId) &&
    Boolean(advisorAnchor?.sessionId) &&
    advisorAnchor.sessionId !== advisorSessionId;
  const hasNewMessagesWhileAway =
    hasSnapshot && advisorMessageCount > Number(advisorAnchor?.messageCount || 0);
  const wasPinned = !hasSnapshot || Boolean(advisorAnchor?.pinnedToBottom);
  const anchorTop = Math.max(0, Number(advisorAnchor?.scrollTop ?? savedTop) || 0);

  if (forceAdvisorBottom || !hasSnapshot || sessionChanged || wasPinned) {
    return {
      mode: 'bottom',
      targetTop: maxTop,
      // 有历史消息但 maxTop 仍为 0，说明 WebView 从 display:none 切回尚未完成排版，需要后续帧继续校准
      needsLayoutSettle: maxTop === 0 && advisorMessageCount > 1,
    };
  }

  // 离开前停在历史记录某处：若期间来了新消息仍尊重用户未读完的历史锚点，除非 anchorTop 异常为 0
  if (anchorTop <= 0 && hasNewMessagesWhileAway) {
    return {
      mode: 'bottom',
      targetTop: maxTop,
      needsLayoutSettle: maxTop === 0 && advisorMessageCount > 1,
    };
  }

  return {
    mode: 'offset',
    targetTop: maxTop > 0 ? Math.min(anchorTop, maxTop) : anchorTop,
    needsLayoutSettle: anchorTop > 0 && maxTop < anchorTop,
  };
}
