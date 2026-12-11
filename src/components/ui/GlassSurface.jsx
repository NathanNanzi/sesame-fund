/**
 * GlassSurface — 基于 Glisse (0kzh/glisse) 的 iOS 26 液态玻璃表面封装
 * 自带物理弯曲折射边缘、1.22px 动态高光边与 RGB 色散，不堆砌人工边框
 */

import { Glass } from 'glisse';

export default function GlassSurface({
  pill = false,
  variant = 'regular',
  interactive = false,
  tint,
  className = '',
  style,
  children,
  // 吸收旧版 props 避免透传到 DOM
  as: _as,
  lens: _lens,
  rim: _rim,
  edge: _edge,
  dispersion: _dispersion,
  ...rest
}) {
  const mergedStyle = pill
    ? { borderRadius: 9999, ...style }
    : style;

  return (
    <Glass
      variant={variant}
      interactive={interactive}
      tint={tint}
      className={className}
      style={mergedStyle}
      {...rest}
    >
      {children}
    </Glass>
  );
}
