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
import { t, useI18n } from '../../i18n';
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
  if (intensity <= 0.45) return t('set.hapticsLight');
  if (intensity >= 0.82) return t('set.hapticsSolid');
  return t('set.hapticsCrisp');
}

export default function HapticsSettingsPanel({ onNotify }) {
  // 订阅语言变化：切换语言时本面板文案即时刷新
  useI18n();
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
    onNotify?.(t('hx.engineSwitched', { engine: meta?.label || safeEngine }));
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
    onNotify?.(
      t('hx.intensitySwitched', {
        label: preset.label,
        pct: Math.round(preset.intensity * 100),
      })
    );
  };

  const hardwareHint = getHapticsHardwareHint({ isIos: ios, caps });

  return (
    <div key="settings-haptics" className="settings-sub-stack cal-pane-motion">
      {/* 1. 总开关、引擎切换与幅度调校 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('hx.title')}</span>
          <span className="settings-card-meta num-tabular">
            {enabled ? `${activePresetLabel} · ${intensityPct}%` : t('hx.off')}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">{t('hx.enableLabel')}</div>
            <div className="settings-hint">{hardwareHint}</div>
          </div>
          <Switch
            {...{ 'aria-label': t('hx.enableAria') }}
            checked={enabled}
            onCheckedChange={(checked) => {
              settings.updateSettings({ hapticsEnabled: checked });
              if (checked) {
                triggerHaptic('success', { force: true, engine, intensity });
              }
              onNotify?.(checked ? t('hx.enableOn') : t('hx.enableOff'));
            }}
          />
        </div>

        {enabled && (
          <>
            {!ios && (
              <>
                <div className="settings-divider" />

                <div className="settings-group">
                  <label className="trade-label">{t('hx.engineLabel')}</label>
                  <SegmentedControl
                    {...{ 'aria-label': t('hx.engineAria') }}
                    fullWidth
                    size="sm"
                    value={engine}
                    onChange={handleEngineChange}
                    options={engineOptions}
                  />
                  <div className="settings-hint" style={{ marginTop: 6 }}>
                    {t('hx.currentEngine', { hint: activeEngineMeta?.hint })}
                  </div>
                </div>

                <div className="settings-divider" />
              </>
            )}

            <div className="settings-group">
              <div className="settings-toggle-row">
                <label className="trade-label">{t('hx.intensityLabel')}</label>
                <span className="preview-value num-tabular">
                  {intensityPct}% · {activePresetLabel}
                </span>
              </div>

              <div className="haptics-preset-grid" role="group" {...{ 'aria-label': t('hx.intensityAria') }}>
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
                {...{ 'aria-label': t('hx.intensityPercentAria') }}
                min={20}
                max={100}
                step={2}
                value={intensityPct}
                onValueChange={handleIntensitySlide}
                className="yangji-glisse-slider"
              />
              <div className="settings-slider-scale">
                <span>{t('hx.presetLight')}</span>
                <span>{t('hx.presetCrisp')}</span>
                <span>{t('hx.presetSolid')}</span>
              </div>
            </div>

            <div className="settings-divider" />

            {/* 现场试震台 */}
            <div className="settings-group">
              <div className="trade-label">{t('hx.tryLabel')}</div>
              <div className="haptics-test-grid">
                <button
                  type="button"
                  className="haptics-test-btn spring-press"
                  onClick={() => triggerHaptic('nav', { force: true, engine, intensity })}
                >
                  <Vibrate size={14} strokeWidth={2.2} />
                  <span>{t('hx.tryNav')}</span>
                </button>
                <button
                  type="button"
                  className="haptics-test-btn spring-press"
                  onClick={() => triggerHaptic('success', { force: true, engine, intensity })}
                >
                  <Check size={14} strokeWidth={2.4} />
                  <span>{t('hx.trySuccess')}</span>
                </button>
                <button
                  type="button"
                  className="haptics-test-btn is-warn spring-press"
                  onClick={() => triggerHaptic('warning', { force: true, engine, intensity })}
                >
                  <AlertTriangle size={14} strokeWidth={2.2} />
                  <span>{t('hx.tryDelete')}</span>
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
            <span className="settings-card-title">{t('hx.sceneTitle')}</span>
            <span className="settings-card-meta">{t('hx.sceneMeta')}</span>
          </div>

          <div className="settings-toggle-row">
            <div style={{ flex: 1 }}>
              <div className="trade-label">{t('hx.navLabel')}</div>
              <div className="settings-hint">
                {t('hx.navDesc')}
              </div>
            </div>
            <Switch
              {...{ 'aria-label': t('hx.navAria') }}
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
              <div className="trade-label">{t('hx.swipeLabel')}</div>
              <div className="settings-hint">
                {t('hx.swipeDesc')}
              </div>
            </div>
            <Switch
              {...{ 'aria-label': t('hx.swipeAria') }}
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
              <div className="trade-label">{t('hx.actionLabel')}</div>
              <div className="settings-hint">
                {t('hx.actionDesc')}
              </div>
            </div>
            <Switch
              {...{ 'aria-label': t('hx.actionAria') }}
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
