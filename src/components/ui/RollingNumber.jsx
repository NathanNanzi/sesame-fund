/**
 * RollingNumber — 微交互 #4「机械码表滚动数字」
 * 每位数字（0–9）使用精确 em 绝对位移纵向滚轮切换，标点与符号稳固居中，绝不偏移裁切。
 */

import useSettingsStore from '../../store/useSettingsStore';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const ROW_EM = 1.12;

export default function RollingNumber({ value = '', className = '' }) {
  const motionFps = useSettingsStore((s) => s.motionFps);
  const str = String(value ?? '');

  if (motionFps === 'off') {
    return <span className={`num-tabular ${className}`.trim()}>{str}</span>;
  }

  return (
    <span className={`rolling-num num-tabular ${className}`.trim()} aria-label={str}>
      {Array.from(str).map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return (
            <span key={`sep-${idx}-${ch}`} className="rolling-char" aria-hidden="true">
              {ch}
            </span>
          );
        }
        const digit = Number(ch);
        return (
          <span key={`pos-${str.length - idx}`} className="rolling-col" aria-hidden="true">
            <span
              className="rolling-strip"
              style={{ transform: `translate3d(0, ${-(digit * ROW_EM).toFixed(3)}em, 0)` }}
            >
              {DIGITS.map((d) => (
                <span key={d} className="rolling-digit">
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}
