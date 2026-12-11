/**
 * mobileInit — Capacitor 跨平台（Android / iOS）原生适配工具 + 全局 LIFO 返回栈（v5.7.0）
 * 负责平台识别、状态栏深浅色沉浸同步、Android 物理返回键/预测性侧滑返回分发
 */

import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Keyboard } from '@capacitor/keyboard';

const modalBackStack = [];

export function getNativePlatform() {
  try {
    return Capacitor.getPlatform?.() || 'web';
  } catch {
    return 'web';
  }
}

export function isAndroidNative() {
  return Capacitor.isNativePlatform() && getNativePlatform() === 'android';
}

export function isIosNative() {
  return Capacitor.isNativePlatform() && getNativePlatform() === 'ios';
}

export function applyPlatformDataset() {
  if (typeof document === 'undefined' || !document.documentElement) return 'web';
  const platform = getNativePlatform();
  document.documentElement.dataset.platform = platform;
  return platform;
}

/**
 * iOS 键盘不缩放 WebView（Keyboard.resize = "none"）后，仅通过 CSS 变量把键盘高度同步给底部固定聊天框做纯 GPU 平移，
 * 避免整个窗口与抽屉被压缩重排导致严重卡顿。
 */
export function initIosKeyboardOffset() {
  if (!isIosNative() || typeof document === 'undefined') return () => {};
  let disposed = false;
  const handles = [];
  const root = document.documentElement;
  const setHeight = (h) => {
    const px = Math.max(0, Math.round(Number(h) || 0));
    root.style.setProperty('--ios-kb-height', `${px}px`);
    root.dataset.keyboardOpen = px > 0 ? '1' : '0';
  };

  setHeight(0);
  Keyboard.addListener('keyboardWillShow', (info) => {
    if (!disposed) setHeight(info?.keyboardHeight || 0);
  }).then((h) => (disposed ? h.remove() : handles.push(h))).catch(() => {});

  Keyboard.addListener('keyboardWillHide', () => {
    if (!disposed) setHeight(0);
  }).then((h) => (disposed ? h.remove() : handles.push(h))).catch(() => {});

  return () => {
    disposed = true;
    setHeight(0);
    handles.forEach((h) => h.remove?.());
  };
}

/**
 * 纯函数判定：本次左边缘滑动手势是否达到 iOS 交互式返回阈值
 */
export function shouldTriggerEdgeSwipeBack({
  startX = 999,
  dx = 0,
  dy = 0,
  durationMs = 999,
  viewportWidth = 390,
  edgeZonePx = 28,
}) {
  if (startX > edgeZonePx) return false;
  if (dx <= 0 || dx < Math.abs(dy) * 1.2) return false;
  const distThreshold = Math.min(96, Math.max(68, viewportWidth * 0.25));
  const velocity = durationMs > 0 ? dx / durationMs : 0;
  return dx >= distThreshold || (dx >= 36 && velocity >= 0.45);
}

/**
 * 正向白名单判定：iOS 左侧边缘滑动提交时，是否会真正卸载当前最顶层 .apple-subpage-layer
 * 仅当：
 *   1) 无任何上层非 .apple-subpage-layer 模态拦截（modalBackStack 中无除 'settings-page' 外的顶层弹窗，且无 historicalPnl/batchTrade/importModal）
 *   2) 且当前最顶层确实是即将被卸载的 .apple-subpage-layer（若是设置页则必须处于 'root' 首页，二级页退回首页时保留外层容器）
 * 才返回 'unmount'；其余情况一律返回 'stay'，严禁拖拽底层页面或挂载 .is-edge-swiped-out。
 */
export function resolveEdgeSwipeBackAction({
  backStackIds = [],
  hasHistoricalPnl = false,
  hasBatchTrade = false,
  hasImportModal = false,
  settingsOpen = false,
  settingsSubPage = 'root',
  hasDetailFund = false,
  hasProfitAnalysis = false,
  hasDetailSector = false,
  hasDetailIndex = false,
} = {}) {
  const hasOverlayBackHandler = Array.isArray(backStackIds)
    ? backStackIds.some((id) => id && id !== 'settings-page')
    : false;

  if (hasOverlayBackHandler || hasHistoricalPnl || hasBatchTrade || hasImportModal) {
    return 'stay';
  }

  if (settingsOpen) {
    return settingsSubPage && settingsSubPage !== 'root' ? 'stay' : 'unmount';
  }

  if (hasDetailFund || hasProfitAnalysis || hasDetailSector || hasDetailIndex) {
    return 'unmount';
  }

  return 'stay';
}

/**
 * iOS 原生左侧边缘交互式跟手右滑返回（仅 iOS 生效，零干扰 Android 系统侧滑返回）
 */
export function registerIosEdgeSwipeBack({
  canGoBack,
  onBack,
  onTriggerHaptic,
  isIos = isIosNative(),
}) {
  if (!isIos || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const EDGE_ZONE_PX = 44;
  let tracking = false;
  let locked = false;
  let nativeActive = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastDx = 0;
  let lastDy = 0;
  let activeLayer = null;

  const getTopSubpageLayer = () => {
    const layers = document.querySelectorAll('.apple-subpage-layer');
    return layers.length > 0 ? layers[layers.length - 1] : null;
  };

  const canSwipeUnmountLayer = () => {
    if (typeof onBack !== 'function') return true;
    return onBack('check') === 'unmount';
  };

  const resetLayerStyle = (el, animate = false) => {
    if (!el) return;
    if (animate) {
      el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0px, 0, 0)';
      setTimeout(() => {
        el.style.transition = '';
        el.style.transform = '';
      }, 230);
    } else {
      el.style.transition = '';
      el.style.transform = '';
    }
  };

  const commitLayerExit = (el) => {
    try {
      onTriggerHaptic?.();
    } catch {}
    // 松手门禁：仅当正向白名单明确返回 'unmount' 且存在目标层时，才滑出并挂 .is-edge-swiped-out；
    // 返回 'stay'（设置二级页退回首页、或上层 Modal 拦截）时严禁滑走底层页或挂 .is-edge-swiped-out
    if (!el || !canSwipeUnmountLayer()) {
      if (el) resetLayerStyle(el, true);
      onBack?.();
      return;
    }
    // 滑出距离超出屏宽 +48px 连同左侧阴影一起彻底离开视口，完成后加 .is-edge-swiped-out (display:none !important) 阻断 Framer Motion 重写 opacity 导致最右侧闪 1 帧
    el.style.pointerEvents = 'none';
    el.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
    el.style.transform = `translate3d(${(window.innerWidth || 430) + 48}px, 0, 0)`;
    setTimeout(() => {
      // 185ms 挂载前最终门禁：若滑出动画期间状态变为不可卸载（例如弹出新模态），立即恢复底层样式绝不永久隐身
      if (!canSwipeUnmountLayer()) {
        el.style.pointerEvents = '';
        resetLayerStyle(el, false);
        onBack?.();
        return;
      }
      el.classList.add('is-edge-swiped-out');
      onBack?.();
    }, 185);
  };

  // 原生 UIKit UIScreenEdgePanGestureRecognizer 桥接入口（100% 绕过 WKWebView 边缘延迟与滚动抢占）
  window.__iosNativeEdgeSwipe = {
    onStart: () => {
      if (typeof canGoBack === 'function' && !canGoBack()) {
        nativeActive = false;
        return;
      }
      nativeActive = true;
      tracking = false;
      locked = false;
      // 起手门禁：返回 'stay' 时不绑定底层 .apple-subpage-layer，避免背景页跟随位移
      activeLayer = canSwipeUnmountLayer() ? getTopSubpageLayer() : null;
      try {
        window.getSelection?.()?.removeAllRanges?.();
      } catch {}
    },
    onMove: (dx) => {
      if (!nativeActive) return;
      const dist = Math.max(0, Number(dx) || 0);
      if (activeLayer && dist > 0) {
        activeLayer.style.transition = 'none';
        activeLayer.style.transform = `translate3d(${Math.min(dist, window.innerWidth)}px, 0, 0)`;
      }
    },
    onEnd: (dx, vx, cancelled) => {
      if (!nativeActive) return;
      nativeActive = false;
      const layer = activeLayer;
      activeLayer = null;
      const dist = Math.max(0, Number(dx) || 0);
      const speedPxPerSec = Number(vx) || 0;
      const threshold = Math.min(84, Math.max(60, (window.innerWidth || 390) * 0.2));
      // 即使系统在松手边缘误发 cancelled，只要用户已经实打实把页面右拖过阈值，依然果断完成返回，绝不半途弹回
      const shouldCommit =
        dist >= threshold || (!cancelled && dist >= 28 && speedPxPerSec >= 320);
      if (shouldCommit) {
        commitLayerExit(layer);
      } else {
        resetLayerStyle(layer, true);
      }
    },
  };

  const onTouchStart = (e) => {
    if (nativeActive || !e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX > EDGE_ZONE_PX) return;
    if (typeof canGoBack === 'function' && !canGoBack()) return;

    tracking = true;
    locked = false;
    startX = t.clientX;
    startY = t.clientY;
    startTime = Date.now();
    lastDx = 0;
    lastDy = 0;
    activeLayer = canSwipeUnmountLayer() ? getTopSubpageLayer() : null;
  };

  const onTouchMove = (e) => {
    if (nativeActive || !tracking || !e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    lastDx = dx;
    lastDy = dy;

    if (!locked) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        tracking = false;
        activeLayer = null;
        return;
      }
      if (dx > 10 && dx > Math.abs(dy) * 1.35) {
        locked = true;
        try {
          window.getSelection?.()?.removeAllRanges?.();
        } catch {}
      } else {
        return;
      }
    }

    if (e.cancelable) e.preventDefault();
    if (activeLayer && dx > 0) {
      activeLayer.style.transition = 'none';
      activeLayer.style.transform = `translate3d(${Math.min(dx, window.innerWidth)}px, 0, 0)`;
    }
  };

  const finishGesture = (cancelled = false) => {
    if (nativeActive || !tracking) return;
    const wasLocked = locked;
    const layer = activeLayer;
    const dx = lastDx;
    const dy = lastDy;
    const durationMs = Math.max(1, Date.now() - startTime);

    tracking = false;
    locked = false;
    activeLayer = null;

    if (!wasLocked) return;

    if (
      !cancelled &&
      shouldTriggerEdgeSwipeBack({
        startX,
        dx,
        dy,
        durationMs,
        viewportWidth: window.innerWidth || 390,
        edgeZonePx: EDGE_ZONE_PX,
      })
    ) {
      commitLayerExit(layer);
    } else {
      resetLayerStyle(layer, true);
    }
  };

  const onTouchEnd = () => finishGesture(false);
  const onTouchCancel = () => finishGesture(true);

  window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
  window.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
  window.addEventListener('touchcancel', onTouchCancel, { passive: true, capture: true });

  return () => {
    delete window.__iosNativeEdgeSwipe;
    window.removeEventListener('touchstart', onTouchStart, true);
    window.removeEventListener('touchmove', onTouchMove, true);
    window.removeEventListener('touchend', onTouchEnd, true);
    window.removeEventListener('touchcancel', onTouchCancel, true);
  };
}

/**
 * 向全局 LIFO 返回栈注册一个高层覆盖层处理器（如 SesameHubModal、StrategySheet 等）
 * 栈顶优先消费 Android 侧滑返回 / 物理返回键
 */
export function pushBackHandler(id, handler) {
  if (!id || typeof handler !== 'function') return () => {};
  const existingIdx = modalBackStack.findIndex((item) => item.id === id);
  if (existingIdx >= 0) {
    modalBackStack.splice(existingIdx, 1);
  }
  modalBackStack.push({ id, handler });
  return () => popBackHandler(id);
}

export function popBackHandler(id) {
  const idx = modalBackStack.findIndex((item) => item.id === id);
  if (idx >= 0) {
    modalBackStack.splice(idx, 1);
  }
}

export function getBackStackSize() {
  return modalBackStack.length;
}

export function getBackStackIds() {
  return modalBackStack.map((item) => item.id);
}

/**
 * 尝试由栈顶覆盖层消费返回事件；返回 true 表示已消费
 */
export function dispatchTopBackHandler() {
  while (modalBackStack.length > 0) {
    const top = modalBackStack[modalBackStack.length - 1];
    try {
      const handled = top.handler();
      if (handled !== false) {
        return true;
      }
      modalBackStack.pop();
    } catch {
      modalBackStack.pop();
    }
  }
  return false;
}

export async function syncMobileStatusBar(effectiveTheme = 'light') {
  if (!Capacitor.isNativePlatform()) return;

  const isDark = effectiveTheme === 'dark';

  try {
    // Capacitor Style.Dark = light text for dark bg; Style.Light = dark text for light bg
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
  } catch (err) {
    console.warn('[StatusBar] setStyle 失败:', err?.message);
  }

  // setBackgroundColor / setOverlaysWebView 仅 Android 生效；iOS 保持 viewport-fit=cover 安全区沉浸
  if (!isAndroidNative()) return;

  try {
    await StatusBar.setBackgroundColor({ color: isDark ? '#000000' : '#ffffff' });
  } catch (err) {
    console.warn('[StatusBar] setBackgroundColor 失败:', err?.message);
  }

  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
  } catch (err) {
    console.warn('[StatusBar] setOverlaysWebView 失败:', err?.message);
  }
}

export async function initMobileStatusBar(effectiveTheme = 'light') {
  return syncMobileStatusBar(effectiveTheme);
}

/**
 * 注册 Android 物理返回键 / 预测性侧滑返回监听
 * 优先调度全局 LIFO 模态返回栈，再交给 App.jsx 主导航栈
 * @param {() => ('handled' | 'exit')} onBack
 * @returns {() => void} 注销函数
 */
export function registerBackButtonHandler(onBack) {
  if (!isAndroidNative()) {
    return () => {};
  }

  let disposed = false;
  let listenerHandle = null;

  App.addListener('backButton', () => {
    if (dispatchTopBackHandler()) {
      return;
    }
    const action = onBack?.();
    if (action === 'exit') {
      App.exitApp();
    }
  }).then((handle) => {
    if (disposed) {
      handle.remove();
    } else {
      listenerHandle = handle;
    }
  });

  return () => {
    disposed = true;
    if (listenerHandle) {
      listenerHandle.remove();
    }
  };
}
