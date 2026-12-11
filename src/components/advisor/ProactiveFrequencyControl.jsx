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

const QUICK_LIMIT_PRESETS = [
  { label: '静默', value: 0 },
  { label: '克制 3', value: 3 },
  { label: '均衡 6', value: 6 },
  { label: '高频 15', value: 15 },
  { label: '盯盘 40', value: 40 },
  { label: '极致 100', value: 100 },
];

export default function ProactiveFrequencyControl({ onNotify }) {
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
            <span>芝麻主动交互频次</span>
          </span>
          <span className="proactive-ctrl-value num-tabular">
            今日 {todayStats.proactiveChatCountToday} / {limit} 条
          </span>
        </div>

        <div className="proactive-slider-row">
          <input
            type="range"
            min={0}
            max={MAX_DAILY_CHAT_LIMIT}
            step={1}
            value={limit}
            aria-label="芝麻主动交互频次上限"
            className="proactive-range-slider"
            onChange={(e) => {
              const v = Number(e.target.value);
              proactive.setDailyChatLimit(v);
            }}
          />
          <span className="proactive-slider-badge num-tabular">
            {limit === 0 ? '静默' : `${limit}条/天`}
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
                    ? '已设为静默模式（常规提醒、快讯与 P0 宏观均不再主动打扰）'
                    : `芝麻主动上限已设为 ${p.value} 条/天（快讯子配额最多 ${deriveIntelSubQuota(p.value)} 条，最小间隔 ${deriveProactivityPolicyFromLimit(p.value).minIntervalMinutes} 分钟）`
                );
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="proactive-ctrl-hint">
          {limit === 0
            ? '所有主动播报、快讯与 P0 宏观均已静默，仅在你主动提问时回复。'
            : `今日快讯子配额 ${intelUsed} / ${intelSubQuota} 条（≤25%），其余优先留给 7 天费率、尾盘行动单、净值日结、定投护航与看盘；最小冷却 ${policy.minIntervalMinutes} 分钟。`}
        </div>
      </div>

      {/* 2. 夜间免打扰 & 严守上限与静默声明 */}
      <div className="proactive-ctrl-card">
        <div className="proactive-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="proactive-ctrl-title">
              <Moon size={14} />
              <span>夜间免打扰时段</span>
            </div>
            <div className="proactive-ctrl-hint">
              默认 22:30–08:00 全面静默（含快讯与 P0 宏观），可自定义起止时间
            </div>
          </div>
          <Switch
            aria-label="夜间免打扰时段"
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
              <span>开始时间</span>
              <input
                type="time"
                aria-label="免打扰开始时间"
                value={proactive.quietHoursStart || '22:30'}
                onChange={(e) =>
                  proactive.updateProactiveSettings({ quietHoursStart: e.target.value })
                }
              />
            </label>
            <span className="proactive-time-sep">至</span>
            <label className="proactive-time-field">
              <span>结束时间</span>
              <input
                type="time"
                aria-label="免打扰结束时间"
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
              <span>严守每日上限与夜间免打扰</span>
            </div>
            <div className="proactive-ctrl-hint">
              每日上限为硬天花板，P0 重大宏观与法定公告仅提升排位优先级，绝不突破上限或在夜间免打扰时段发声。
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
              <span>主动看盘技术面引擎（边沿触发防刷屏）</span>
            </div>
            <div className="proactive-ctrl-hint">
              盘中以指数/ETF 代理实时 K 线监测，盘后用官方复权净值校正；48h 冷却 + 0.45% 防抖，短平快播报
            </div>
          </div>
          <Switch
            aria-label="主动看盘技术面引擎"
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
                      {sig.defaultEnabled && <em className="proactive-rec-tag">60天回放优选</em>}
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
