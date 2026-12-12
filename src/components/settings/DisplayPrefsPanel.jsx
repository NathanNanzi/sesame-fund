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
        onNotify?.('至少需保留 1 个大盘指数');
        return;
      }
      hapticSelection();
      settings.setSelectedIndexIds(selectedIds.filter((x) => x !== id));
    } else {
      if (selectedIds.length >= 9) {
        hapticError();
        onNotify?.('最多展示 9 个大盘指数（3 页 × 3 个）');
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
    onNotify?.(checked ? '已开启默认金额隐藏（隐私模式）' : '已切回正常显示持仓金额');
  };

  const activeDanmakuPreset = getDanmakuDensityPreset(settings.danmakuDensity);
  const { t, locale } = useI18n();
  const localeOptions = SUPPORTED_LOCALES.map((code) => ({ value: code, label: t(`locale.${code}`) }));

  return (
    <div key="settings-display" className="settings-sub-stack cal-pane-motion">
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">看盘实时弹幕设置</span>
          <span className="settings-card-meta">
            {settings.danmakuEnabled ? `已开启 · ${activeDanmakuPreset.label}` : '已关闭'}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">开启基金 / 大盘 / 板块真实基友弹幕</div>
            <div className="settings-hint">
              全站同步记住开关状态，优先展示东方财富公开社区热帖实时回复与普通散户短评，周末休盘照常更新。
            </div>
          </div>
          <Switch
            aria-label="开启看盘真实基友弹幕"
            checked={Boolean(settings.danmakuEnabled)}
            onCheckedChange={(checked) => {
              hapticSelection();
              settings.setDanmakuEnabled(checked);
              onNotify?.(checked ? '已全局开启看盘弹幕' : '已全局关闭看盘弹幕');
            }}
          />
        </div>

        <div className="settings-divider" />

        <div className="settings-danmaku-density-block">
          <div className="settings-danmaku-density-head">
            <span className="trade-label">弹幕密度</span>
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
              onNotify?.(`弹幕密度已调为「${meta.label}」`);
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
            onNotify?.(`语言已切换为 ${t(`locale.${val}`)}`);
          }}
          options={localeOptions}
        />
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">持仓与资产隐私</span>
          <span className="settings-card-meta">
            {settings.privacyModeDefault ? '已脱敏' : '正常显示'}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">默认隐藏总资产与持仓金额</div>
            <div className="settings-hint">
              在公共场合打开 App 时自动以 **** 遮挡金额，仍可随时点持有页小眼睛临时切换。
            </div>
          </div>
          <Switch
            aria-label="默认隐藏持仓金额"
            checked={Boolean(settings.privacyModeDefault)}
            onCheckedChange={handleTogglePrivacyDefault}
          />
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">行情页关注大盘指数</span>
          <button
            type="button"
            className="settings-inline-reset"
            onClick={() => {
              hapticSelection();
              settings.setSelectedIndexIds(DEFAULT_INDEX_IDS);
              onNotify?.('已恢复默认 8 个大盘指数');
            }}
          >
            <RotateCcw size={12} />
            <span>恢复默认</span>
          </button>
        </div>

        <div className="settings-hint" style={{ marginBottom: 10 }}>
          每页展示 3 个完整指数卡片，最多可选 9 个（当前已选 {selectedIds.length}/9）。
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
