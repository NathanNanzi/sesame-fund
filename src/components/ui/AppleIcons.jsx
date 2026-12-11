/**
 * AppleIcons — 仿 Apple SF Symbols 几何比例与光学字重图标集
 * 特点：圆润端点、大曲率圆角、选中态实心填充（Filled）vs 未选态 1.85px 柔和描边
 */

export function IconPortfolio({ active = false, size = 22 }) {
  if (active) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M5.25 4.5h13.5A3.25 3.25 0 0 1 22 7.75v1.35a.65.65 0 0 1-.65.65h-5.1a3.25 3.25 0 0 0 0 6.5h5.1a.65.65 0 0 1 .65.65v.35a3.25 3.25 0 0 1-3.25 3.25H5.25A3.25 3.25 0 0 1 2 17.25v-9.5A3.25 3.25 0 0 1 5.25 4.5Z" />
        <path d="M16.25 11.25h5.25a1.5 1.5 0 0 1 0 3h-5.25a1.5 1.5 0 0 1 0-3Zm.25 2.25a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.75" y="5" width="18.5" height="14.5" rx="3.5" />
      <path d="M15.5 12.25h5.75" />
      <circle cx="16.25" cy="12.25" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconWatchlist({ active = false, size = 22 }) {
  if (active) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M11.1 3.36a1 1 0 0 1 1.8 0l2.44 4.94a1 1 0 0 0 .75.55l5.46.79a1 1 0 0 1 .55 1.7l-3.95 3.85a1 1 0 0 0-.29.89l.93 5.44a1 1 0 0 1-1.45 1.05l-4.88-2.57a1 1 0 0 0-.93 0l-4.88 2.57a1 1 0 0 1-1.45-1.05l.93-5.44a1 1 0 0 0-.29-.89L1.9 11.34a1 1 0 0 1 .55-1.7l5.46-.79a1 1 0 0 0 .75-.55l2.44-4.94Z" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3.2 2.62 5.31 5.86.85-4.24 4.13 1 5.84L12 16.57l-5.24 2.76 1-5.84-4.24-4.13 5.86-.85L12 3.2Z" />
    </svg>
  );
}

export function IconMarket({ active = false, size = 22 }) {
  if (active) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <rect x="2.5" y="3.5" width="19" height="17" rx="4.5" opacity="0.2" />
        <path
          d="M5.5 15.5 10 11l3.2 3.2 5.3-5.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M14.8 8.5h3.7v3.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.75" y="4" width="18.5" height="16" rx="4" />
      <path d="m6.5 14.5 3.6-3.6 2.8 2.8 4.6-4.7" />
      <path d="M14.5 9h3v3" />
    </svg>
  );
}

export function IconCalendar({ active = false, size = 22 }) {
  if (active) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M7.75 2.5a.9.9 0 0 1 .9.9v1.1h6.7V3.4a.9.9 0 1 1 1.8 0v1.1h.6A3.75 3.75 0 0 1 21.5 8.25V9.5h-19V8.25A3.75 3.75 0 0 1 6.25 4.5h.6V3.4a.9.9 0 0 1 .9-.9Z" />
        <path d="M2.5 11.1h19v6.65a3.75 3.75 0 0 1-3.75 3.75H6.25a3.75 3.75 0 0 1-3.75-3.75V11.1Zm6.25 3.4a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Zm6.5 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Z" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.75" width="18" height="16.25" rx="3.5" />
      <path d="M8 2.75v3.25M16 2.75v3.25M3.25 9.75h17.5" />
      <circle cx="8.75" cy="14.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.25" cy="14.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * IconAdvisor — 「芝麻」中心焦点极简圆形 AI 徽标
 * 几何构成：简约断口星轨圆环 + 右上角脉动轨道节点 + 中心精雕四芒智核
 * luminous=true 时切为克制的晴蓝/冰白单色受光态（与底栏文字统一微光，不再使用花哨彩虹渐变）
 */
export function IconAdvisor({ active = false, luminous = false, size = 22 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={active || luminous ? '2' : '1.9'}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={luminous ? 'advisor-icon-luminous' : undefined}
      aria-hidden="true"
    >
      {/* 极简圆环主体（右上角留白承托轨道脉冲点） */}
      <path d="M20.3 10.6A8.6 8.6 0 1 1 13.4 3.7" />
      {/* 轨道脉冲节点 */}
      <circle
        cx="18.1"
        cy="5.9"
        r={luminous ? '1.55' : '1.45'}
        fill="currentColor"
        stroke="none"
      />
      {/* 中心四芒智核 */}
      <path
        d="M12 7.35c.35 2.45 1.85 3.95 4.3 4.3-2.45.35-3.95 1.85-4.3 4.3-.35-2.45-1.85-3.95-4.3-4.3 2.45-.35 3.95-1.85 4.3-4.3Z"
        fill={active || luminous ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={active || luminous ? '1.15' : '1.65'}
        strokeLinejoin="round"
      />
    </svg>
  );
}
