/**
 * SegmentedControl — 自适应等宽纯圆胶囊分段控制器（120Hz 零 JS 测量版）
 * - 使用 CSS Grid `repeat(N, minmax(0, 1fr))` 绝对等分，在 320px/360px/390px/430px 任何手机屏幕下永不偏移、永不挤压裁切
 * - 选中胶囊滑块仅靠纯 GPU `translate3d(calc(index * 100%), 0, 0)` 平滑过渡，零 ResizeObserver / 零 rAF 开销
 */

import { hapticSelection } from '../../utils/haptics';
import { t } from '../../i18n';

export default function SegmentedControl({
  options = [],
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  className = '',
  style,
  'aria-label': ariaLabel = t('seg.aria'),
  layoutId: _layoutId,
}) {
  const count = Math.max(1, options.length);
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`pill-segment pill-segment-${size} ${fullWidth ? 'is-full' : ''} ${className}`.trim()}
      style={{
        '--seg-count': count,
        '--seg-index': activeIdx,
        ...style,
      }}
    >
      <span className="pill-segment-thumb" aria-hidden="true" />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`pill-segment-btn ${active ? 'active' : ''}`}
            onClick={() => {
              if (!active) hapticSelection();
              onChange?.(opt.value);
            }}
          >
            <span className="pill-segment-label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
