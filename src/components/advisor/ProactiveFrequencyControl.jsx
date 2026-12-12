/**
 * ProactiveFrequencyControl — 主动交互频次滑块（0–100条/天）+ 夜间免打扰 + 严守上限与静默 + 主动看盘技术信号全量开关（v5.7.1）
 * 在芝麻控制中心（图3 页面）与系统设置中心 100% 共享，避免双端配置漂移。
 */

import { Switch } from 'glisse';
import { BellRing, Moon, Activity, ShieldCheck } from 'lucide-react';
import useProactiveStore, {
  MAX_DAILY_CHAT_LIMIT,
  deriveProactivityPolicyFromLimit,
  deriveIntelSubQuota,
  getTodayProactiveStats,
} from '../../store/useProactiveStore';
import { TECH_SIGNAL_DEFINITIONS } from '../../services/intradayWatchEngine';
import { hapticSelection } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const QUICK_LIMIT_PRESETS = [
  { label: t('pf.silent'), value: 0 },
  { label: t('pf.level.restrained'), value: 3 },
  { label: t('pf.level.balanced'), value: 6 },
  { label: t('pf.level.frequent'), value: 15 },
  { label: t('pf.level.watchful'), value: 40 },
  { label: t('pf.level.max'), value: 100 },
];

export default function ProactiveFrequencyControl({ onNotify }) {
  // 订阅语言变化：切换语言时本组件文案即时刷新
  useI18n();
  const proactive = useProactiveStore();
  const limit =
    typeof proactive.dailyChatLimit === 'number'
      ? proactive.dailyChatLimit
      : 6;
  const policy = deriveProactivityPolicyFromLimit(limit);
  const intelSubQuota = deriveIntelSubQuota(limit);
  const todayStats = getTodayProactiveStats(proactive);
  const intelUsed = todayStats.intelChatCountToday;
  const enabledSignals = Array.isArray(proactive.enabledTechSignals)
    ? proactive.enabledTechSignals
    : [];

  return (
    <div className="proactive-ctrl-stack">
      {/* 1. 自定义主动交互频次滑块（上限 100 条/天） */}
      <div className="proactive-ctrl-card">
        <div className="proactive-ctrl-head">
          <span className="proactive-ctrl-title">
            <BellRing size={14} />
            <span>{t('pf.title')}</span>
          </span>
          <span className="proactive-ctrl-value num-tabular">
            {t('pf.todayCount', { used: todayStats.proactiveChatCountToday, limit })}
          </span>
        </div>

        <div className="proactive-slider-row">
          <input
            type="range"
            min={0}
            max={MAX_DAILY_CHAT_LIMIT}
            step={1}
            value={limit}
            {...{ 'aria-label': t('pf.limitTitle') }}
            className="proactive-range-slider"
            onChange={(e) => {
              const v = Number(e.target.value);
              proactive.setDailyChatLimit(v);
            }}
          />
          <span className="proactive-slider-badge num-tabular">
            {limit === 0 ? t('pf.silent') : t('pf.chipPerDay', { count: limit })}
          </span>
        </div>

        <div className="proactive-preset-pills">
          {QUICK_LIMIT_PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              className={`proactive-preset-pill ${limit === p.value ? 'is-active' : ''}`}
              onClick={() => {
                hapticSelection();
                proactive.setDailyChatLimit(p.value);
                onNotify?.(
                  p.value === 0
                    ? t('pf.setSilent')
                    : t('pf.setLimit', {
                        count: p.value,
                        quota: deriveIntelSubQuota(p.value),
                        interval: deriveProactivityPolicyFromLimit(p.value).minIntervalMinutes,
                      })
                );
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="proactive-ctrl-hint">
          {limit === 0
            ? t('pf.silentHint')
            : t('pf.intelQuotaFull', {
                used: intelUsed,
                quota: intelSubQuota,
                cool: policy.minIntervalMinutes,
              })}
        </div>
      </div>

      {/* 2. 夜间免打扰 & 严守上限与静默声明 */}
      <div className="proactive-ctrl-card">
        <div className="proactive-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="proactive-ctrl-title">
              <Moon size={14} />
              <span>{t('pf.quietTitle')}</span>
            </div>
            <div className="proactive-ctrl-hint">
              {t('pf.quietDesc')}
            </div>
          </div>
          <Switch
            {...{ 'aria-label': t('pf.quietAria') }}
            checked={Boolean(proactive.quietHoursEnabled)}
            onCheckedChange={(checked) => {
              hapticSelection();
              proactive.updateProactiveSettings({ quietHoursEnabled: checked });
            }}
          />
        </div>

        {proactive.quietHoursEnabled && (
          <div className="proactive-time-row">
            <label className="proactive-time-field">
              <span>{t('pf.quietStart')}</span>
              <input
                type="time"
                {...{ 'aria-label': t('pf.quietStartAria') }}
                value={proactive.quietHoursStart || '22:30'}
                onChange={(e) =>
                  proactive.updateProactiveSettings({ quietHoursStart: e.target.value })
                }
              />
            </label>
            <span className="proactive-time-sep">{t('pf.to')}</span>
            <label className="proactive-time-field">
              <span>{t('pf.quietEnd')}</span>
              <input
                type="time"
                {...{ 'aria-label': t('pf.quietEndAria') }}
                value={proactive.quietHoursEnd || '08:00'}
                onChange={(e) =>
                  proactive.updateProactiveSettings({ quietHoursEnd: e.target.value })
                }
              />
            </label>
          </div>
        )}

        <div className="proactive-divider" />

        <div className="proactive-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="proactive-ctrl-title">
              <ShieldCheck size={14} />
              <span>{t('pf.hardCap')}</span>
            </div>
            <div className="proactive-ctrl-hint">
              {t('pf.hardCapDesc')}
            </div>
          </div>
        </div>
      </div>

      {/* 3. 主动看盘技术面引擎（全信号开放自定义勾选） */}
      <div className="proactive-ctrl-card">
        <div className="proactive-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="proactive-ctrl-title">
              <Activity size={14} />
              <span>{t('pf.engineTitle')}</span>
            </div>
            <div className="proactive-ctrl-hint">
              {t('pf.engineDesc')}
            </div>
          </div>
          <Switch
            {...{ 'aria-label': t('pf.engineAria') }}
            checked={Boolean(proactive.techWatchEnabled)}
            onCheckedChange={(checked) => {
              hapticSelection();
              proactive.updateProactiveSettings({ techWatchEnabled: checked });
            }}
          />
        </div>

        {proactive.techWatchEnabled && (
          <div className="proactive-signal-list">
            {TECH_SIGNAL_DEFINITIONS.map((sig) => {
              const checked = enabledSignals.includes(sig.id);
              return (
                <label
                  key={sig.id}
                  className={`proactive-signal-item ${checked ? 'is-checked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      hapticSelection();
                      proactive.toggleTechSignal(sig.id);
                    }}
                  />
                  <span className="proactive-signal-copy">
                    <strong>
                      {sig.label}
                      {sig.defaultEnabled && <em className="proactive-rec-tag">{t('pf.replayPick')}</em>}
                    </strong>
                    <span>{sig.desc}</span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
