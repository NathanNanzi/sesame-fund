/**
 * FundThresholdCard — 单只基金独立止盈/止跌配置卡片（v5.4.0）
 * 从全局统一配置下沉为「每只持有基金独立配置止盈/止跌阈值 + 独立开/关开关」，互不串扰。
 */

import { useState, useEffect } from 'react';
import { Switch } from 'glisse';
import { ShieldCheck, RotateCcw } from 'lucide-react';
import useSettingsStore from '../../store/useSettingsStore';
import { t, useI18n } from '../../i18n';
import { resolveFundThreshold } from '../../services/proactiveAgentEngine';
import { hapticSelection, hapticSuccess } from '../../utils/haptics';

export default function FundThresholdCard({ fundCode, fundName, onNotify }) {
  // 订阅语言变化：切换语言时本组件文案即时刷新
  useI18n();
  const settings = useSettingsStore();
  const setFundThreshold = useSettingsStore((s) => s.setFundThreshold);
  const removeFundThreshold = useSettingsStore((s) => s.removeFundThreshold);

  const resolved = resolveFundThreshold(fundCode, settings);
  const [tpInput, setTpInput] = useState(String(resolved.takeProfit));
  const [slInput, setSlInput] = useState(String(Math.abs(resolved.stopLoss)));

  useEffect(() => {
    setTpInput(String(resolved.takeProfit));
    setSlInput(String(Math.abs(resolved.stopLoss)));
  }, [fundCode, resolved.takeProfit, resolved.stopLoss]);

  if (!fundCode) return null;

  const handleSave = () => {
    const tp = Math.max(1, Math.min(200, Number(tpInput) || settings.takeProfit || 10));
    const slAbs = Math.max(1, Math.min(80, Math.abs(Number(slInput)) || Math.abs(settings.stopLoss || -5)));
    setFundThreshold(fundCode, {
      enabled: resolved.enabled,
      takeProfit: tp,
      stopLoss: -slAbs,
    });
    hapticSuccess();
    onNotify?.(t('ft.saved', { name: fundName || fundCode, tp, sl: slAbs }));
  };

  return (
    <section className="fund-threshold-card">
      <div className="fund-threshold-head">
        <div className="fund-threshold-title-row">
          <ShieldCheck size={15} />
          <span>{t('ft.title')}</span>
          <span className={`fund-threshold-badge ${resolved.isCustom ? 'is-custom' : ''}`}>
            {resolved.isCustom ? t('ft.independent') : t('ft.followGlobal')}
          </span>
        </div>
        <Switch
          {...{ 'aria-label': t('ft.toggleAria', { name: fundName || fundCode }) }}
          checked={resolved.enabled}
          onCheckedChange={(checked) => {
            hapticSelection();
            setFundThreshold(fundCode, {
              enabled: checked,
              takeProfit: resolved.takeProfit,
              stopLoss: resolved.stopLoss,
            });
            onNotify?.(
              checked
                ? t('ft.enabled', { name: fundName || fundCode })
                : t('ft.disabled', { name: fundName || fundCode })
            );
          }}
        />
      </div>

      {resolved.enabled ? (
        <>
          <div className="fund-threshold-grid">
            <label className="fund-threshold-field">
              <span>{t('ft.tpTarget')}</span>
              <input
                type="number"
                min={1}
                max={200}
                step={0.5}
                value={tpInput}
                onChange={(e) => setTpInput(e.target.value)}
              />
            </label>
            <label className="fund-threshold-field">
              <span>{t('ft.slWarn')}</span>
              <input
                type="number"
                min={1}
                max={80}
                step={0.5}
                value={slInput}
                onChange={(e) => setSlInput(e.target.value)}
              />
            </label>
          </div>
          <div className="fund-threshold-actions">
            {resolved.isCustom && (
              <button
                type="button"
                className="fund-threshold-btn is-ghost spring-press"
                onClick={() => {
                  hapticSelection();
                  removeFundThreshold(fundCode);
                  onNotify?.(t('ft.restored'));
                }}
              >
                <RotateCcw size={12} />
                <span>{t('ft.restoreGlobal')}</span>
              </button>
            )}
            <button
              type="button"
              className="fund-threshold-btn is-primary spring-press"
              onClick={handleSave}
            >
              {t('ft.save')}
            </button>
          </div>
        </>
      ) : (
        <div className="fund-threshold-off-hint">
          {t('ft.disabledNote')}
        </div>
      )}
    </section>
  );
}
