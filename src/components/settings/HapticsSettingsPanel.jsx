/**
 * HapticsSettingsPanel — 设置二级页：触感反馈与线性马达调校
 * Android 端：3 套原生马达引擎（系统直通 / 硬件预设 / 自定义振幅）可当场试按对比；
 * iOS 端：仅 Apple Taptic Engine 一套硬件，故隐藏引擎分段控件与全部竞品系统文案，
 * 只保留总开关、幅度调校、现场试震台与分场景开关（口径由 haptics.js 纯函数锁定）。
 */

import { useState, useEffect, useRef } from 'react';
import { Switch, Slider } from 'glisse';
import { Vibrate, Sparkles, Check, AlertTriangle } from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import useSettingsStore from '../../store/useSettingsStore';
import { isIosNative } from '../../utils/mobileInit';
import {
  HAPTIC_PRESETS,
  clampHapticIntensity,
  normalizeHapticEngine,
  getHapticsCapabilities,
  getHapticEngineOptions,
  getHapticsHardwareHint,
  getHapticsFootnote,
  triggerHaptic,
} from '../../utils/haptics';

function describeIntensityPreset(intensity) {
  if (intensity <= 0.45) return '轻盈';
  if (intensity >= 0.82) return '扎实';
  return '清脆';
}

export default function HapticsSettingsPanel({ onNotify }) {
  const settings = useSettingsStore();
  const [caps, setCaps] = useState(null);
  const lastPreviewAtRef = useRef(0);

  const enabled = settings.hapticsEnabled !== false;
  const ios = isIosNative();
  const engine = normalizeHapticEngine(settings.hapticsEngine);
  const engineOptions = getHapticEngineOptions(ios);
  const intensity = clampHapticIntensity(settings.hapticsIntensity);
  const intensityPct = Math.round(intensity * 100);
  const activePresetLabel = describeIntensityPreset(intensity);
  const activeEngineMeta = engineOptions.find((e) => e.value === engine) || null;

  useEffect(() => {
    let alive = true;
    getHapticsCapabilities().then((info) => {
      if (alive) setCaps(info);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleEngineChange = (nextEngine) => {
    const safeEngine = normalizeHapticEngine(nextEngine);
    settings.updateSettings({ hapticsEnabled: true, hapticsEngine: safeEngine });
    triggerHaptic('nav', { force: true, engine: safeEngine, intensity });
    const meta = engineOptions.find((e) => e.value === safeEngine);
    onNotify?.(`已切换马达引擎：${meta?.label || safeEngine}`);
  };

  const handleIntensitySlide = (val) => {
    const num = Array.isArray(val) ? val[0] : Number(val);
    const nextIntensity = clampHapticIntensity(num / 100);
    settings.updateSettings({ hapticsIntensity: nextIntensity });

    const now = performance.now();
    if (enabled && now - lastPreviewAtRef.current >= 90) {
      lastPreviewAtRef.current = now;
      triggerHaptic('nav', { force: true, engine, intensity: nextIntensity });
    }
  };

  const handleSelectPreset = (preset) => {
    settings.updateSettings({
      hapticsEnabled: true,
      hapticsIntensity: preset.intensity,
    });
    triggerHaptic('nav', { force: true, engine, intensity: preset.intensity });
    onNotify?.(`已切换触感幅度：${preset.label}（${Math.round(preset.intensity * 100)}%）`);
  };

  const hardwareHint = getHapticsHardwareHint({ isIos: ios, caps });

  return (
    <div key="settings-haptics" className="settings-sub-stack cal-pane-motion">
      {/* 1. 总开关、引擎切换与幅度调校 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">马达触感与震动幅度</span>
          <span className="settings-card-meta num-tabular">
            {enabled ? `${activePresetLabel} · ${intensityPct}%` : '已关闭'}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">启用触感反馈</div>
            <div className="settings-hint">{hardwareHint}</div>
          </div>
          <Switch
            aria-label="触感反馈"
            checked={enabled}
            onCheckedChange={(checked) => {
              settings.updateSettings({ hapticsEnabled: checked });
              if (checked) {
                triggerHaptic('success', { force: true, engine, intensity });
              }
              onNotify?.(checked ? '已开启触感反馈' : '已关闭触感反馈');
            }}
          />
        </div>

        {enabled && (
          <>
            {!ios && (
              <>
                <div className="settings-divider" />

                <div className="settings-group">
                  <label className="trade-label">马达驱动引擎（可当场试按对比脆度）</label>
                  <SegmentedControl
                    aria-label="马达驱动引擎"
                    fullWidth
                    size="sm"
                    value={engine}
                    onChange={handleEngineChange}
                    options={engineOptions}
                  />
                  <div className="settings-hint" style={{ marginTop: 6 }}>
                    当前：{activeEngineMeta?.hint}
                  </div>
                </div>

                <div className="settings-divider" />
              </>
            )}

            <div className="settings-group">
              <div className="settings-toggle-row">
                <label className="trade-label">震动幅度（轻重调节）</label>
                <span className="preview-value num-tabular">
                  {intensityPct}% · {activePresetLabel}
                </span>
              </div>

              <div className="haptics-preset-grid" role="group" aria-label="震动幅度快捷预设">
                {HAPTIC_PRESETS.map((preset) => {
                  const isActive = Math.abs(intensity - preset.intensity) <= 0.06;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`haptics-preset-chip spring-press ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectPreset(preset)}
                    >
                      <strong>{preset.label}</strong>
                      <span>{Math.round(preset.intensity * 100)}%</span>
                    </button>
                  );
                })}
              </div>

              <Slider
                aria-label="震动幅度百分比"
                min={20}
                max={100}
                step={2}
                value={intensityPct}
                onValueChange={handleIntensitySlide}
                className="yangji-glisse-slider"
              />
              <div className="settings-slider-scale">
                <span>轻盈 20%</span>
                <span>清脆 68%</span>
                <span>扎实 100%</span>
              </div>
            </div>

            <div className="settings-divider" />

            {/* 现场试震台 */}
            <div className="settings-group">
              <div className="trade-label">现场试手感（点一下直接感受当前触感强度）</div>
              <div className="haptics-test-grid">
                <button
                  type="button"
                  className="haptics-test-btn spring-press"
                  onClick={() => triggerHaptic('nav', { force: true, engine, intensity })}
                >
                  <Vibrate size={14} strokeWidth={2.2} />
                  <span>底栏轻嗒</span>
                </button>
                <button
                  type="button"
                  className="haptics-test-btn spring-press"
                  onClick={() => triggerHaptic('success', { force: true, engine, intensity })}
                >
                  <Check size={14} strokeWidth={2.4} />
                  <span>确认成功</span>
                </button>
                <button
                  type="button"
                  className="haptics-test-btn is-warn spring-press"
                  onClick={() => triggerHaptic('warning', { force: true, engine, intensity })}
                >
                  <AlertTriangle size={14} strokeWidth={2.2} />
                  <span>删除警示</span>
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* 2. 分场景精细开关 */}
      {enabled && (
        <section className="settings-card">
          <div className="settings-card-head">
            <span className="settings-card-title">分场景触发控制</span>
            <span className="settings-card-meta">按需单独开关</span>
          </div>

          <div className="settings-toggle-row">
            <div style={{ flex: 1 }}>
              <div className="trade-label">底栏导航与分段切换</div>
              <div className="settings-hint">
                切换底部 5 宫格页面、账户胶囊、排序与视图分段时，以清脆短脉冲回应。
              </div>
            </div>
            <Switch
              aria-label="底栏导航与分段切换触感"
              checked={settings.hapticsNav !== false}
              onCheckedChange={(checked) => {
                settings.updateSettings({ hapticsNav: checked });
                if (checked) triggerHaptic('nav', { force: true, engine, intensity });
              }}
            />
          </div>

          <div className="settings-divider" />

          <div className="settings-toggle-row">
            <div style={{ flex: 1 }}>
              <div className="trade-label">左滑删除刻度卡扣</div>
              <div className="settings-hint">
                在持有页或自选页左滑基金跨过展开线时，给一次轻巧物理卡扣提示。
              </div>
            </div>
            <Switch
              aria-label="左滑删除刻度触感"
              checked={settings.hapticsSwipe !== false}
              onCheckedChange={(checked) => {
                settings.updateSettings({ hapticsSwipe: checked });
                if (checked) triggerHaptic('detent', { force: true, engine, intensity });
              }}
            />
          </div>

          <div className="settings-divider" />

          <div className="settings-toggle-row">
            <div style={{ flex: 1 }}>
              <div className="trade-label">按钮、交易确认与警示</div>
              <div className="settings-hint">
                录入持仓、撤销恢复、删除警示、发送芝麻消息与点开一手官方原文时触发。
              </div>
            </div>
            <Switch
              aria-label="操作确认与警示触感"
              checked={settings.hapticsActions !== false}
              onCheckedChange={(checked) => {
                settings.updateSettings({ hapticsActions: checked });
                if (checked) triggerHaptic('success', { force: true, engine, intensity });
              }}
            />
          </div>
        </section>
      )}

      <div className="settings-card-footnote">
        <Sparkles size={12} />
        <span>{getHapticsFootnote(ios)}</span>
      </div>
    </div>
  );
}
