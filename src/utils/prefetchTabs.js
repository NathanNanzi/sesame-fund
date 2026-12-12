/**
 * 首屏之后的空闲预取（拆包不牺牲体验的关键一环）
 *
 * 拆包把 4 个 tab 与子页面移出首屏，但用户点「自选/芝麻/行情/日历」时不希望看到骨架。
 * 所以首屏渲染完成、浏览器空闲时再低优先级拉取，两件事同时成立：
 *   1. 首屏 JS 更小 → 首屏更快（FCP/LCP 收益）；
 *   2. 切换 tab 时 chunk 已在缓存 → 零等待（体验不退化）。
 *
 * 失败一律静默：预取是纯优化，任何异常都不能影响用户操作。
 */

const TAB_CHUNK_LOADERS = [
  () => import('../components/watchlist/WatchlistView'),
  () => import('../components/advisor/AdvisorView'),
  () => import('../components/market/MarketView'),
  () => import('../components/calendar/ProfitCalendarView'),
];

const SUBPAGE_CHUNK_LOADERS = [
  () => import('../components/settings/SettingsPage'),
  () => import('../components/detail/FundDetailPage'),
  () => import('../components/market/IndexDetailPage'),
  () => import('../components/market/SectorDetailPage'),
];

function scheduleIdle(cb, timeoutMs = 2000) {
  if (typeof window === 'undefined') return () => {};
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(cb, { timeout: timeoutMs });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(cb, 1200);
  return () => clearTimeout(id);
}

/**
 * 首屏空闲后依次预取。
 * @param {{ includeSubpages?: boolean }} [opts]
 * @returns {() => void} 取消函数（组件卸载时调用，避免在测试/严格模式下泄漏）
 */
export function prefetchDeferredChunks(opts = {}) {
  const loaders = opts.includeSubpages
    ? [...TAB_CHUNK_LOADERS, ...SUBPAGE_CHUNK_LOADERS]
    : TAB_CHUNK_LOADERS;

  let cancelled = false;
  const cancel = scheduleIdle(() => {
    for (const load of loaders) {
      if (cancelled) return;
      try {
        // 逐个串行发起，避免和首屏关键资源抢带宽
        Promise.resolve(load()).catch(() => {});
      } catch {
        // ignore
      }
    }
  });

  return () => {
    cancelled = true;
    cancel();
  };
}

export const __TESTING__ = { TAB_CHUNK_LOADERS, SUBPAGE_CHUNK_LOADERS };
