/**
 * AlertBadge - 预警标签组件（Apple 原生图标体系，无 Emoji 堆砌）
 */

import { Target, ShieldAlert, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';

export default function AlertBadge({ level, children }) {
  const config = {
    'take-profit': {
      className: 'alert-badge alert-take-profit',
      Icon: Target,
    },
    'stop-loss': {
      className: 'alert-badge alert-stop-loss',
      Icon: ShieldAlert,
    },
    warning: {
      className: 'alert-badge alert-warning',
      Icon: AlertTriangle,
    },
    normal: {
      className: 'alert-badge alert-normal',
      Icon: CheckCircle2,
    },
    'no-position': {
      className: 'alert-badge alert-no-position',
      Icon: Clock,
    },
  };

  const { className, Icon } = config[level] || config.normal;

  return (
    <div className={className}>
      <Icon size={15} strokeWidth={2.1} className="alert-icon" aria-hidden="true" />
      <span className="alert-text">{children}</span>
    </div>
  );
}
