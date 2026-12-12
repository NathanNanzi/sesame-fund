/**
 * SesameAvatar — 「芝麻」3 态流畅循环视频形象（待机 idle / 思考查账 working / 执行操作 acting）
 * - 使用 3 支 360×360 H.264 Baseline 本地短视频（共 633KB）叠层 GPU opacity 淡入淡出，切换零黑屏闪烁
 * - 后台或非当前状态视频自动 pause() 省电，零音轨静音循环；若系统/设置开启无动效则展示首帧高清静图
 * - 支持两种形态：
 *   1) floating：顶部中央悬浮形象 + 下方胶囊状态条（芝麻 + 实时在线/思考/执行状态），点击直达芝麻控制中心
 *   2) hero：控制中心顶部大尺寸居中动态头像 + 右下角人设角标
 */

import { useEffect, useRef, memo } from 'react';
import { Pencil, Sparkles, Zap } from 'lucide-react';
import useSettingsStore from '../../store/useSettingsStore';
import { t, useI18n } from '../../i18n';

const BASE = import.meta.env.BASE_URL || '/';

export const SESAME_VIDEO_SOURCES = {
  idle: `${BASE}assets/sesame/idle.mp4`,
  working: `${BASE}assets/sesame/working.mp4`,
  acting: `${BASE}assets/sesame/acting.mp4`,
};

export const SESAME_POSTER_SRC = `${BASE}assets/sesame/poster.jpg`;

const STATES = ['idle', 'working', 'acting'];

function SesameMediaCircle({
  state = 'idle',
  active = true,
  size = 64,
  showEditBadge = false,
  onEditClick,
}) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const motionFps = useSettingsStore((s) => s.motionFps);
  const reducedMotion = motionFps === 'off';
  const videoRefs = useRef({});

  useEffect(() => {
    if (reducedMotion) return;
    STATES.forEach((key) => {
      const el = videoRefs.current[key];
      if (!el) return;
      if (active && key === state) {
        try {
          const p = el.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        } catch {
          // ignore autoplay block in headless/test environments
        }
      } else {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
    });
  }, [state, active, reducedMotion]);

  return (
    <div
      className={`sesame-avatar-orb state-${state}`}
      style={{ width: size, height: size }}
    >
      <div className="sesame-avatar-media">
        <img
          src={SESAME_POSTER_SRC}
          {...{ alt: t('sa.avatarAria') }}
          className="sesame-avatar-poster"
          draggable={false}
        />
        {!reducedMotion &&
          STATES.map((key) => (
            <video
              key={key}
              ref={(node) => {
                if (node) videoRefs.current[key] = node;
                else delete videoRefs.current[key];
              }}
              src={SESAME_VIDEO_SOURCES[key]}
              poster={SESAME_POSTER_SRC}
              muted
              loop
              playsInline
              preload={key === 'idle' ? 'auto' : 'metadata'}
              aria-hidden="true"
              className={`sesame-avatar-video ${state === key ? 'is-visible' : ''}`}
            />
          ))}
      </div>

      {showEditBadge && (
        <span
          className="sesame-avatar-edit-badge"
          role={onEditClick ? 'button' : undefined}
          tabIndex={onEditClick ? 0 : undefined}
          aria-label={onEditClick ? t('sa.switchPersona') : undefined}
          onClick={(e) => {
            if (!onEditClick) return;
            e.stopPropagation();
            onEditClick();
          }}
          onKeyDown={(e) => {
            if (!onEditClick) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onEditClick();
            }
          }}
        >
          <Pencil size={12} strokeWidth={2.3} />
        </span>
      )}
    </div>
  );
}

function SesameAvatar({
  variant = 'floating',
  state = 'idle',
  tone = 'online',
  statusText = t('sa.online'),
  active = true,
  onClick,
  onEditClick,
}) {
  if (variant === 'hero') {
    return (
      <div className="sesame-hero-avatar-wrap">
        <SesameMediaCircle
          state={state}
          active={active}
          size={88}
          showEditBadge
          onEditClick={onEditClick}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`sesame-stage-trigger state-${state} spring-press`}
      onClick={onClick}
      aria-label={t('sa.controlCenterAria', { status: statusText })}
    >
      <SesameMediaCircle state={state} active={active} size={62} />
      <div className={`sesame-status-capsule tone-${tone}`}>
        <span className="sesame-status-name">{t('sa.name')}</span>
        <span className="sesame-status-row">
          {state === 'acting' ? (
            <Zap size={10} strokeWidth={2.4} className="sesame-status-icon is-acting" />
          ) : state === 'working' ? (
            <Sparkles size={10} strokeWidth={2.4} className="sesame-status-icon is-working" />
          ) : (
            <span className={`sesame-live-dot tone-${tone}`} aria-hidden="true" />
          )}
          <span className="sesame-status-text">{statusText}</span>
        </span>
      </div>
    </button>
  );
}

export default memo(SesameAvatar);
