/**
 * DisplayPrefsPanel — 设置二级页：行情大盘指数自选与隐私显示偏好
 * 直接读写 useSettingsStore.selectedIndexIds 与 privacyModeDefault，与行情页/持仓页实时同步
 */

import { Switch } from 'glisse';
import { Check, RotateCcw } from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import useSettingsStore, { DEFAULT_INDEX_IDS } from '../../store/useSettingsStore';
import { CORE_INDICES } from '../../services/marketDataService';
import { DANMAKU_DENSITY_PRESETS, getDanmakuDensityPreset } from '../../utils/danmakuPulse';
import { SUPPORTED_LOCALES, setLocale, useI18n } from '../../i18n';
import { hapticSelection, hapticError } from '../../utils/haptics';

const DANMAKU_DENSITY_OPTIONS = [
  { value: 'sparse', label: DANMAKU_DENSITY_PRESETS.sparse.label },
  { value: 'balanced', label: DANMAKU_DENSITY_PRESETS.balanced.label },
  { value: 'dense', label: DANMAKU_DENSITY_PRESETS.dense.label },
];

export default function DisplayPrefsPanel({ onNotify }) {
  const settings = useSettingsStore();
  const selectedIds = settings.selectedIndexIds || DEFAULT_INDEX_IDS;

  const toggleIndex = (id) => {
    const exists = selectedIds.includes(id);
    if (exists) {
      if (selectedIds.length <= 1) {
        hapticError();
        onNotify?.(t('settings.indices.notifyMin'));
        return;
      }
      hapticSelection();
      settings.setSelectedIndexIds(selectedIds.filter((x) => x !== id));
    } else {
      if (selectedIds.length >= 9) {
        hapticError();
        onNotify?.(t('settings.indices.notifyMax'));
        return;
      }
      hapticSelection();
      settings.setSelectedIndexIds([...selectedIds, id]);
    }
  };

  const handleTogglePrivacyDefault = (checked) => {
    hapticSelection();
    settings.updateSettings({ privacyModeDefault: checked });
    try {
      localStorage.setItem('portfolio-privacy', String(checked));
    } catch {
      // ignore
    }
    onNotify?.(checked ? t('settings.privacy.notifyOn') : t('settings.privacy.notifyOff'));
  };

  const activeDanmakuPreset = getDanmakuDensityPreset(settings.danmakuDensity);
  const { t, locale } = useI18n();
  const localeOptions = SUPPORTED_LOCALES.map((code) => ({ value: code, label: t(`locale.${code}`) }));

  return (
    <div key="settings-display" className="settings-sub-stack cal-pane-motion">
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('settings.danmaku.title')}</span>
          <span className="settings-card-meta">
            {settings.danmakuEnabled
              ? t('settings.danmaku.statusOn', { density: t(activeDanmakuPreset.labelKey) })
              : t('settings.danmaku.statusOff')}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">{t('settings.danmaku.toggleLabel')}</div>
            <div className="settings-hint">{t('settings.danmaku.hint')}</div>
          </div>
          <Switch
            {...{ 'aria-label': t('settings.danmaku.ariaToggle') }}
            checked={Boolean(settings.danmakuEnabled)}
            onCheckedChange={(checked) => {
              hapticSelection();
              settings.setDanmakuEnabled(checked);
              onNotify?.(checked ? t('settings.danmaku.notifyOn') : t('settings.danmaku.notifyOff'));
            }}
          />
        </div>

        <div className="settings-divider" />

        <div className="settings-danmaku-density-block">
          <div className="settings-danmaku-density-head">
            <span className="trade-label">{t('settings.danmaku.density')}</span>
            <span className="settings-card-meta">{activeDanmakuPreset.desc}</span>
          </div>
          <SegmentedControl
            layoutId="settings-danmaku-density"
            size="sm"
            fullWidth
            value={settings.danmakuDensity || 'balanced'}
            onChange={(val) => {
              hapticSelection();
              settings.setDanmakuDensity(val);
              const meta = getDanmakuDensityPreset(val);
              onNotify?.(t('settings.danmaku.notifyDensity', { density: t(meta.labelKey) }));
            }}
            options={DANMAKU_DENSITY_OPTIONS}
          />
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('locale.switch')}</span>
          <span className="settings-card-meta">{t(`locale.${locale}`)}</span>
        </div>
        <SegmentedControl
          layoutId="settings-locale"
          size="sm"
          fullWidth
          value={locale}
          onChange={(val) => {
            hapticSelection();
            setLocale(val);
            onNotify?.(t('settings.locale.notifySwitched', { language: t(`locale.${val}`) }));
          }}
          options={localeOptions}
        />
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('settings.privacy.title')}</span>
          <span className="settings-card-meta">
            {settings.privacyModeDefault ? t('settings.privacy.masked') : t('settings.privacy.normal')}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">{t('settings.privacy.toggleLabel')}</div>
            <div className="settings-hint">{t('settings.privacy.hint')}</div>
          </div>
          <Switch
            {...{ 'aria-label': t('settings.privacy.ariaToggle') }}
            checked={Boolean(settings.privacyModeDefault)}
            onCheckedChange={handleTogglePrivacyDefault}
          />
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('settings.indices.title')}</span>
          <button
            type="button"
            className="settings-inline-reset"
            onClick={() => {
              hapticSelection();
              settings.setSelectedIndexIds(DEFAULT_INDEX_IDS);
              onNotify?.(t('settings.indices.notifyReset'));
            }}
          >
            <RotateCcw size={12} />
            <span>{t('settings.indices.reset')}</span>
          </button>
        </div>

        <div className="settings-hint" style={{ marginBottom: 10 }}>
          {t('settings.indices.hint', { count: selectedIds.length })}
        </div>

        <div className="settings-index-grid">
          {CORE_INDICES.map((item) => {
            const active = selectedIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`settings-index-chip spring-press ${active ? 'active' : ''}`}
                onClick={() => toggleIndex(item.id)}
              >
                <span className="settings-index-name">{item.name}</span>
                <span className="settings-index-meta">
                  {active ? <Check size={12} strokeWidth={2.5} /> : item.market}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
