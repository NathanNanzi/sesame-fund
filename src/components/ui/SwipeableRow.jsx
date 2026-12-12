/**
 * SwipeableRow — 120FPS 苹果原生风格左滑删除行组件（持有页 & 自选页共用）
 * - Track 阶段：直接写 DOM transform: translate3d，零 React 重渲染，1:1 跟手 + 双侧弹性阻尼
 * - Release 阶段：结合速度与位移吸附，随时可打断，遵循 prefers-reduced-motion
 * - 触感细节：跨越展开阈值瞬间触发一次轻刻度反馈（hapticSelection），点删除触发警示反馈（hapticWarning）
 */

import { useCallback, useEffect, useRef, memo } from 'react';
import { t } from '../../i18n';
import { Trash2 } from 'lucide-react';
import { hapticDetent, hapticWarning } from '../../utils/haptics';

const SWIPE_ACTION_WIDTH = 82;
const SWIPE_OPEN_THRESHOLD = SWIPE_ACTION_WIDTH * 0.42;
const SWIPE_FLICK_OPEN_VX = -280; // px/s
const SWIPE_FLICK_CLOSE_VX = 240; // px/s

function readTranslateX(el) {
  if (!el) return 0;
  try {
    const raw = window.getComputedStyle(el).transform;
    if (!raw || raw === 'none') return 0;
    const Matrix = window.DOMMatrixReadOnly || window.DOMMatrix;
    if (Matrix) return new Matrix(raw).m41 || 0;
  } catch {
    // fallback below
  }
  return 0;
}

function getReleaseTransition() {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return reduced
    ? 'transform 120ms ease-out'
    : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
}

function getActionWidthTransition() {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return reduced
    ? 'width 120ms ease-out'
    : 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)';
}

const SwipeableRow = memo(function SwipeableRow({
  itemKey,
  deleteLabel = t('portfolio.delete'),
  deleteAriaLabel = t('portfolio.delete'),
  isOpen = false,
  hasAnyOpen = false,
  onOpenChange,
  onCloseAll,
  onPress,
  onDelete,
  contentClassName = 'stocks-row-item',
  children,
}) {
  const contentRef = useRef(null);
  const actionRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const dragRef = useRef({
    active: false,
    pointerId: null,
    axis: null,
    startX: 0,
    startY: 0,
    baseX: 0,
    currentX: 0,
    lastX: 0,
    lastTime: 0,
    vx: 0,
    crossedOpen: false,
  });

  const applyOffset = useCallback((x, animate = false) => {
    const contentEl = contentRef.current;
    const actionEl = actionRef.current;
    if (!contentEl) return;
    contentEl.style.transition = animate ? getReleaseTransition() : 'none';
    contentEl.style.transform = `translate3d(${x}px, 0, 0)`;
    if (actionEl) {
      actionEl.style.transition = animate ? getActionWidthTransition() : 'none';
      const dynamicWidth =
        x < -SWIPE_ACTION_WIDTH
          ? Math.max(SWIPE_ACTION_WIDTH, Math.ceil(-x) + 2)
          : SWIPE_ACTION_WIDTH;
      actionEl.style.width = `${dynamicWidth}px`;
    }
  }, []);

  useEffect(() => {
    if (dragRef.current.active && dragRef.current.axis === 'x') return;
    const target = isOpen ? -SWIPE_ACTION_WIDTH : 0;
    dragRef.current.currentX = target;
    applyOffset(target, true);
  }, [isOpen, applyOffset]);

  const handlePointerDown = useCallback((e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const contentEl = contentRef.current;
    const visualX = readTranslateX(contentEl);
    const now = performance.now();

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      axis: null,
      startX: e.clientX,
      startY: e.clientY,
      baseX: visualX,
      currentX: visualX,
      lastX: e.clientX,
      lastTime: now,
      vx: 0,
      crossedOpen: visualX <= -SWIPE_OPEN_THRESHOLD,
    };
  }, []);

  const handlePointerMove = useCallback(
    (e) => {
      const d = dragRef.current;
      if (!d.active || d.pointerId !== e.pointerId) return;

      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;

      if (!d.axis) {
        if (Math.hypot(dx, dy) < 7) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.12) {
          d.axis = 'x';
          if (hasAnyOpen && !isOpen) {
            onCloseAll?.();
          }
          try {
            contentRef.current?.setPointerCapture?.(e.pointerId);
          } catch {
            // ignore unsupported capture
          }
        } else {
          d.axis = 'y';
          return;
        }
      }

      if (d.axis !== 'x') return;

      const now = performance.now();
      const dt = Math.max(1, now - d.lastTime);
      const instVx = ((e.clientX - d.lastX) / dt) * 1000;
      d.vx = d.vx * 0.45 + instVx * 0.55;
      d.lastX = e.clientX;
      d.lastTime = now;

      const rawX = d.baseX + dx;
      let clampedX;
      if (rawX > 0) {
        clampedX = Math.min(20, rawX * 0.16);
      } else if (rawX < -SWIPE_ACTION_WIDTH) {
        clampedX = Math.max(
          -(SWIPE_ACTION_WIDTH + 34),
          -SWIPE_ACTION_WIDTH + (rawX + SWIPE_ACTION_WIDTH) * 0.22
        );
      } else {
        clampedX = rawX;
      }

      const nowCrossed = clampedX <= -SWIPE_OPEN_THRESHOLD;
      if (nowCrossed !== d.crossedOpen) {
        d.crossedOpen = nowCrossed;
        hapticDetent();
      }

      d.currentX = clampedX;
      applyOffset(clampedX, false);
    },
    [applyOffset, hasAnyOpen, isOpen, onCloseAll]
  );

  const handlePointerEnd = useCallback(
    (e) => {
      const d = dragRef.current;
      if (!d.active || d.pointerId !== e.pointerId) return;

      const wasHorizontal = d.axis === 'x';
      d.active = false;
      d.pointerId = null;
      d.axis = null;

      try {
        if (contentRef.current?.hasPointerCapture?.(e.pointerId)) {
          contentRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      if (!wasHorizontal) return;

      suppressClickUntilRef.current = performance.now() + 320;

      let shouldOpen;
      if (d.vx < SWIPE_FLICK_OPEN_VX) {
        shouldOpen = true;
      } else if (d.vx > SWIPE_FLICK_CLOSE_VX) {
        shouldOpen = false;
      } else {
        shouldOpen = d.currentX <= -SWIPE_OPEN_THRESHOLD;
      }

      if (shouldOpen && !d.crossedOpen) {
        hapticDetent();
      }

      const targetX = shouldOpen ? -SWIPE_ACTION_WIDTH : 0;
      d.currentX = targetX;
      applyOffset(targetX, true);
      onOpenChange?.(shouldOpen ? itemKey : null);
    },
    [applyOffset, itemKey, onOpenChange]
  );

  const handleRowClick = useCallback(() => {
    if (performance.now() < suppressClickUntilRef.current) return;
    if (isOpen || hasAnyOpen) {
      onCloseAll?.();
      return;
    }
    onPress?.();
  }, [hasAnyOpen, isOpen, onCloseAll, onPress]);

  return (
    <div className={`watchlist-swipe-shell ${isOpen ? 'is-open' : ''}`}>
      <div
        ref={actionRef}
        className="watchlist-swipe-actions"
        aria-hidden={!isOpen}
      >
        <button
          type="button"
          className="watchlist-swipe-delete-btn"
          tabIndex={isOpen ? 0 : -1}
          onClick={(e) => {
            e.stopPropagation();
            hapticWarning();
            onDelete?.();
          }}
          aria-label={deleteAriaLabel}
        >
          <Trash2 size={15} strokeWidth={2.2} />
          <span>{deleteLabel}</span>
        </button>
      </div>

      <div
        ref={contentRef}
        className={`${contentClassName} watchlist-swipe-content`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClick={handleRowClick}
      >
        {children}
      </div>
    </div>
  );
});

export default SwipeableRow;
