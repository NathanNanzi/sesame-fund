/**
 * ProgressiveBlur — 跨平台自适应真·渐进模糊
 * - iOS / Web（WebKit/Safari）：4 层带平滑 mask-image 递进模糊带（1.5px -> 4px -> 8px -> 14px）+ 柔和 tint，
 *   彻底消除单层模糊硬截断断层，达到原生 iOS 级丝滑渐进模糊过渡。
 * - Android（html[data-platform="android"]）：CSS 自动收敛为单窄带真模糊，维持 120Hz GPU 性能极限不退化。
 */

export default function ProgressiveBlur({ position = 'top', className = '' }) {
  return (
    <div
      className={`progressive-blur progressive-blur-${position} ${className}`.trim()}
      aria-hidden="true"
    >
      <div className="pb-band pb-band-1" />
      <div className="pb-band pb-band-2" />
      <div className="pb-band pb-band-3" />
      <div className="pb-band pb-band-4" />
      <div className="pb-tint" />
    </div>
  );
}
