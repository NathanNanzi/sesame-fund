/**
 * TiltPanel — 微交互 #1「3D 倾斜光影面板」
 * 手指按压/滑过面板时，面板随触点做克制的 3D 俯仰微倾，表面掠过一道跟随触点流转的径向镜面高光，
 * 松手后通过物理阻尼弹簧平滑复位（尊重 motionFps 档位，关闭模式零计算）。
 */

import { useRef, useState } from 'react';
import useSettingsStore from '../../store/useSettingsStore';

export default function TiltPanel({
  as = 'div',
  maxTilt = 4.2,
  className = '',
  style,
  children,
  onClick,
  ...rest
}) {
  const motionFps = useSettingsStore((s) => s.motionFps);
  const elRef = useRef(null);
  const [pressed, setPressed] = useState(false);

  const disabled = motionFps === 'off';

  const applyTilt = (clientX, clientY) => {
    const el = elRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const rotY = (px - 0.5) * maxTilt * 2;
    const rotX = (0.5 - py) * maxTilt * 2;

    el.style.setProperty('--tilt-rx', `${rotX.toFixed(2)}deg`);
    el.style.setProperty('--tilt-ry', `${rotY.toFixed(2)}deg`);
    el.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`);
  };

  const resetTilt = () => {
    const el = elRef.current;
    setPressed(false);
    if (!el) return;
    el.style.setProperty('--tilt-rx', '0deg');
    el.style.setProperty('--tilt-ry', '0deg');
  };

  const Tag = as;

  return (
    <Tag
      ref={elRef}
      className={`tilt-panel ${pressed ? 'is-tilting' : ''} ${className}`.trim()}
      style={style}
      onPointerDown={(e) => {
        if (!disabled) {
          setPressed(true);
          applyTilt(e.clientX, e.clientY);
        }
      }}
      onPointerMove={(e) => {
        if (pressed && !disabled) applyTilt(e.clientX, e.clientY);
      }}
      onPointerUp={resetTilt}
      onPointerCancel={resetTilt}
      onPointerLeave={resetTilt}
      onClick={onClick}
      {...rest}
    >
      {children}
      {!disabled && <span className="tilt-panel-glare" aria-hidden="true" />}
    </Tag>
  );
}
