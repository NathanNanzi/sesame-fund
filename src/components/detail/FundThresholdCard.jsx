/**
 * FundThresholdCard — 单只基金独立止盈/止跌配置卡片（v5.4.0）
 * 从全局统一配置下沉为「每只持有基金独立配置止盈/止跌阈值 + 独立开/关开关」，互不串扰。
 */

import { useState, useEffect } from 'react';
import { Switch } from 'glisse';
import { ShieldCheck, RotateCcw } from 'lucide-react';
import useSettingsStore from '../../store/useSettingsStore';
import { resolveFundThreshold } from '../../services/proactiveAgentEngine';
import { hapticSelection, hapticSuccess } from '../../utils/haptics';

export default function FundThresholdCard({ fundCode, fundName, onNotify }) {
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
    onNotify?.(`已保存「${fundName || fundCode}」独立止盈 +${tp}% / 止跌 -${slAbs}%`);
  };

  return (
    <section className="fund-threshold-card">
      <div className="fund-threshold-head">
        <div className="fund-threshold-title-row">
          <ShieldCheck size={15} />
          <span>单基独立止盈 / 止跌纪律</span>
          <span className={`fund-threshold-badge ${resolved.isCustom ? 'is-custom' : ''}`}>
            {resolved.isCustom ? '独立配置' : '沿用全局'}
          </span>
        </div>
        <Switch
          aria-label={`开启 ${fundName || fundCode} 独立止盈止跌提醒`}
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
                ? `已开启「${fundName || fundCode}」止盈止跌提醒`
                : `已单独关闭「${fundName || fundCode}」止盈止跌提醒，不影响其他基金`
            );
          }}
        />
      </div>

      {resolved.enabled ? (
        <>
          <div className="fund-threshold-grid">
            <label className="fund-threshold-field">
              <span>止盈目标（+%）</span>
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
              <span>止跌预警（-%）</span>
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
                  onNotify?.('已恢复沿用全局默认止盈止跌');
                }}
              >
                <RotateCcw size={12} />
                <span>恢复全局默认</span>
              </button>
            )}
            <button
              type="button"
              className="fund-threshold-btn is-primary spring-press"
              onClick={handleSave}
            >
              保存本基阈值
            </button>
          </div>
        </>
      ) : (
        <div className="fund-threshold-off-hint">
          已单独关闭本基金的止盈/止跌提醒，其他持有基金不受影响。
        </div>
      )}
    </section>
  );
}
