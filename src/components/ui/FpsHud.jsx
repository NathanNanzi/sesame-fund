/**
 * FpsHud — 零 React 重渲染开销的实时帧率悬浮胶囊
 * 直接写入 ref.textContent，每 450ms 刷新一次真实 FPS（绿 >= 90 / 橙 55~89 / 红 < 55）
 */

import { useEffect, useRef, memo } from 'react';

function FpsHud({ enabled = false }) {
  const pillRef = useRef(null);

  useEffect(() => {
    if (!enabled) return;
    let rafId = 0;
    let frames = 0;
    let start = performance.now();

    const tick = (now) => {
      frames += 1;
      const elapsed = now - start;
      if (elapsed >= 450) {
        const fps = Math.round((frames / elapsed) * 1000);
        const el = pillRef.current;
        if (el) {
          el.textContent = `${fps} FPS`;
          el.dataset.tier = fps >= 90 ? 'high' : fps >= 55 ? 'mid' : 'low';
        }
        frames = 0;
        start = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div ref={pillRef} className="fps-hud-pill tabular-nums" data-tier="mid" aria-hidden="true">
      -- FPS
    </div>
  );
}

export default memo(FpsHud);
