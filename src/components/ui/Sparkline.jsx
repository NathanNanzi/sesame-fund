/**
 * Sparkline — 苹果「股市」标志性行内迷你走势图（120Hz 轻量化 Memo 版）
 * 渲染：清晰折线 + 轻量半透明面积填充 + 基准虚线（去除了 30 条重复 SVG linearGradient 定义以大幅降低 Skia 着色开销）
 */

import { memo } from 'react';

const Sparkline = memo(function Sparkline({
  values = [],
  baseline = null,
  positive = true,
  width = 66,
  height = 28,
}) {
  const pts = Array.isArray(values)
    ? values.filter((v) => typeof v === 'number' && Number.isFinite(v))
    : [];

  if (pts.length < 2) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="apple-sparkline is-empty"
        aria-hidden="true"
      >
        <line
          x1="2"
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="1.2"
          strokeDasharray="2 2.5"
        />
      </svg>
    );
  }

  const base = typeof baseline === 'number' && Number.isFinite(baseline) ? baseline : pts[0];
  const minVal = Math.min(...pts, base);
  const maxVal = Math.max(...pts, base);
  const span = maxVal - minVal || Math.abs(base) * 0.01 || 1;

  const padX = 2;
  const padY = 3;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const toX = (i) => padX + (i / (pts.length - 1)) * innerW;
  const toY = (v) => padY + (1 - (v - minVal) / span) * innerH;

  const linePath = pts
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L${toX(pts.length - 1).toFixed(1)},${height} L${toX(0).toFixed(1)},${height} Z`;
  const baseY = toY(base);
  const strokeColor = positive ? 'var(--color-rise)' : 'var(--color-fall)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="apple-sparkline"
      aria-hidden="true"
    >
      <path d={areaPath} fill={strokeColor} fillOpacity="0.11" />
      <line
        x1={padX}
        y1={baseY.toFixed(1)}
        x2={width - padX}
        y2={baseY.toFixed(1)}
        stroke={strokeColor}
        strokeOpacity="0.38"
        strokeWidth="1"
        strokeDasharray="2 2"
      />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});

export default Sparkline;
