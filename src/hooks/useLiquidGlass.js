/**
 * useLiquidGlass — 接入官方 Glasswork lens.js 边缘折射引擎
 * 仅在 Chromium 支持 backdrop-filter: url() 且用户未开启降低透明度时生效，其余环境平滑退化为纯 CSS 液态玻璃
 */

import { useEffect } from 'react';
import { liquidGlass } from '../utils/glassLens';
import useSettingsStore from '../store/useSettingsStore';

export function useLiquidGlass(ref, options = {}) {
  const glassRefraction = useSettingsStore((s) => s.glassRefraction);
  const {
    enabled = true,
    rim = 24,
    edge = 0.9,
    power = 2.6,
    dispersion = 0.14,
  } = options;

  useEffect(() => {
    const el = ref?.current;
    if (!el) return;

    const reduceTransparency =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-transparency: reduce)').matches;

    const active = Boolean(enabled && glassRefraction && !reduceTransparency);
    if (!active) {
      el.style.removeProperty('--glass-lens');
      return;
    }

    let instance = null;
    try {
      instance = liquidGlass(el, { rim, edge, power, dispersion, enabled: true });
    } catch {
      // Non-Chromium or unsupported environment cleanly keeps CSS glass
    }

    return () => {
      try {
        instance?.destroy?.();
      } catch {}
    };
  }, [ref, enabled, glassRefraction, rim, edge, power, dispersion]);
}
