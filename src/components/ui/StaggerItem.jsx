/**
 * StaggerItem — 零 JS 开销纯 CSS 物理弹簧交错入场（保障 120Hz 满帧流畅）
 * 不再为每个列表项创建独立 Framer Motion 实例，首帧轻盈入场，二次切换零卡顿。
 */

export default function StaggerItem({ index = 0, className = '', children }) {
  const delayMs = Math.min(160, index * 24);
  return (
    <div
      className={`stagger-row ${className}`.trim()}
      style={{ '--stagger-delay': `${delayMs}ms` }}
    >
      {children}
    </div>
  );
}
