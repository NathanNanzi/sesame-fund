/**
 * ProactiveBriefCard — 情境化主动智囊轻卡片（Contextual Entry Point + Progressive Disclosure + NBA）
 * - 零 Token 成本直接展示本地规则引擎筛出的高价值事件（量化信号 / 账户实盘模拟确认 / 历史收益补全 / 7天窗口 / 仓位偏离）
 * - 支持内联 1 点标注账户实盘/模拟、直接带上下文唤起智囊深聊/上传截图、稍后冷却与不再提醒此类
 */

import { useState } from 'react';
import {
  Sparkles,
  Activity,
  ShieldAlert,
  CalendarDays,
  Wallet,
  X,
  BellOff,
  Check,
  ImagePlus,
  ArrowUpRight,
} from 'lucide-react';
import { hapticLight, hapticSelection } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const CATEGORY_ICONS = {
  quant_signal: Activity,
  account_role: Wallet,
  historical_pnl: CalendarDays,
  fee_window: ShieldAlert,
  portfolio_drift: ShieldAlert,
  weekly_checkup: Sparkles,
  onboarding: Sparkles,
};

export default function ProactiveBriefCard({
  insight,
  compact = false,
  onAction,
  onSetAccountRole,
  onSnooze,
  onMuteCategory,
}) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const [confirmMute, setConfirmMute] = useState(false);

  if (!insight) return null;

  const Icon = CATEGORY_ICONS[insight.category] || Sparkles;
  const tone = insight.tone || 'accent';

  return (
    <section
      className={`proactive-brief-card tone-${tone} ${compact ? 'is-compact' : ''}`}
      {...{ 'aria-label': t('pb.title') }}
    >
      <div className="proactive-brief-top">
        <span className={`proactive-eyebrow tone-${tone}`}>
          <Icon size={12} strokeWidth={2.3} />
          <span>{insight.eyebrow}</span>
        </span>

        <div className="proactive-dismiss-group">
          {confirmMute ? (
            <>
              <button
                type="button"
                className="proactive-mute-confirm"
                onClick={() => {
                  setConfirmMute(false);
                  onMuteCategory?.(insight.category);
                }}
              >
                <BellOff size={11} />
                <span>{t('pb.muteCategory')}</span>
              </button>
              <button
                type="button"
                className="proactive-icon-btn"
                onClick={() => setConfirmMute(false)}
                {...{ 'aria-label': t('pb.cancel') }}
              >
                <X size={13} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="proactive-snooze-link"
                onClick={() => setConfirmMute(true)}
                {...{ title: t('pb.muteEvent') }}
              >
                {t('pb.silent')}
              </button>
              <button
                type="button"
                className="proactive-icon-btn"
                onClick={() => onSnooze?.(insight.key)}
                {...{ 'aria-label': t('pb.snooze') }}
                {...{ title: t('pb.snooze24') }}
              >
                <X size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="proactive-brief-title">{insight.title}</div>
      <div className="proactive-brief-summary">{insight.summary}</div>

      {/* 账户实盘/模拟 1 点快速标注行（零跳页完成身份建档） */}
      {insight.inlineRolePicker && insight.accountId && onSetAccountRole ? (
        <div className="proactive-actions-row">
          <button
            type="button"
            className="proactive-nba-btn is-primary spring-press"
            onClick={() => {
              hapticSelection();
              onSetAccountRole(insight.accountId, 'real', insight.accountName);
            }}
          >
            <Check size={13} strokeWidth={2.5} />
            <span>{t('pb.markReal')}</span>
          </button>
          <button
            type="button"
            className="proactive-nba-btn spring-press"
            onClick={() => {
              hapticSelection();
              onSetAccountRole(insight.accountId, 'sim', insight.accountName);
            }}
          >
            <span>{t('pb.markSim')}</span>
          </button>
          {insight.primaryAction && (
            <button
              type="button"
              className="proactive-nba-btn is-ghost spring-press"
              onClick={() => {
                hapticLight();
                onAction?.(insight.primaryAction, insight);
              }}
            >
              <span>{t('pb.ask')}</span>
              <ArrowUpRight size={12} />
            </button>
          )}
        </div>
      ) : (
        <div className="proactive-actions-row">
          {insight.primaryAction && (
            <button
              type="button"
              className="proactive-nba-btn is-primary spring-press"
              onClick={() => {
                hapticLight();
                onAction?.(insight.primaryAction, insight);
              }}
            >
              {insight.primaryAction.type === 'ask_advisor_image' ? (
                <ImagePlus size={13} strokeWidth={2.2} />
              ) : (
                <Sparkles size={13} strokeWidth={2.2} />
              )}
              <span>{insight.primaryAction.label}</span>
            </button>
          )}
          {insight.secondaryAction && (
            <button
              type="button"
              className="proactive-nba-btn spring-press"
              onClick={() => {
                hapticLight();
                onAction?.(insight.secondaryAction, insight);
              }}
            >
              <span>{insight.secondaryAction.label}</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
