/**
 * SesameSettingsPanel — 设置二级页：芝麻人设、记忆、快捷指令与主动交互
 * 把原本深埋在「提醒」与猫头弹窗里的芝麻核心配置收拢到同一处，与猫头控制中心 100% 共用状态。
 */

import { useState } from 'react';
import { Switch } from 'glisse';
import { RotateCcw } from 'lucide-react';
import useProactiveStore, { getTodayProactiveStats } from '../../store/useProactiveStore';
import useSesameStore from '../../store/useSesameStore';
import { ADVISOR_PERSONAS } from '../../config/advisorPersonas';
import { runPrimaryIntelPatrol } from '../../services/proactiveIntelRunner';
import {
  openFluidCloudSettings,
  openBatteryOptimizationSettings,
} from '../../utils/sesameLiveActivity';
import { syncQuantWindowNotification } from '../../utils/notificationHelper';
import { isIosNative } from '../../utils/mobileInit';
import { hapticLight, hapticSelection, hapticSuccess } from '../../utils/haptics';
import MemoryManagerPanel from '../advisor/MemoryManagerPanel';
import ProactiveFrequencyControl from '../advisor/ProactiveFrequencyControl';
import { t, useI18n } from '../../i18n';

export default function SesameSettingsPanel({ onNotify }) {
  // 订阅语言变化：切换语言时本面板文案即时刷新
  useI18n();
  const proactive = useProactiveStore();
  const memories = useSesameStore((s) => s.memories);
  const shortcuts = useSesameStore((s) => s.shortcuts);
  const toggleShortcut = useSesameStore((s) => s.toggleShortcut);
  const resetShortcuts = useSesameStore((s) => s.resetShortcuts);

  const [scanning, setScanning] = useState(false);
  const limit = typeof proactive.dailyChatLimit === 'number' ? proactive.dailyChatLimit : 6;
  const todayStats = getTodayProactiveStats(proactive);

  return (
    <div key="settings-sesame" className="settings-sub-stack cal-pane-motion">
      {/* 1. 芝麻人设 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('ss.personaTitle')}</span>
          <span className="settings-card-meta">{t('ss.personaMeta')}</span>
        </div>

        <div className="settings-persona-grid">
          {ADVISOR_PERSONAS.map((p) => {
            const active = (proactive.personaId || 'researcher') === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`settings-persona-card spring-press ${active ? 'active' : ''}`}
                onClick={() => {
                  hapticSelection();
                  proactive.setPersonaId(p.id);
                  onNotify?.(t('ss.personaSwitched', { name: p.name }));
                }}
              >
                <strong>{p.name}</strong>
                <span>{p.tagline}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. 主动交互、一手情报与流体云 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('ss.proactiveTitle')}</span>
          <span className="settings-card-meta num-tabular">
            {limit === 0 ? t('pf.silent') : t('ss.limitChip', { count: limit })}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">{t('ss.suggestToggle')}</div>
            <div className="settings-hint">
              {t('ss.suggestDesc')}
            </div>
          </div>
          <Switch
            {...{ 'aria-label': t('ss.suggestToggle') }}
            checked={Boolean(proactive.enabled)}
            onCheckedChange={(checked) => {
              hapticSelection();
              proactive.updateProactiveSettings({ enabled: checked });
              syncQuantWindowNotification(
                checked && proactive.quantWindowEnabled,
                proactive.quantWindowTime
              ).catch(() => {});
            }}
          />
        </div>

        {proactive.enabled && (
          <>
            <div className="settings-divider" />

            <div style={{ marginTop: 10 }}>
              <ProactiveFrequencyControl onNotify={onNotify} />
            </div>

            <div className="settings-divider" />

            <div className="settings-toggle-row">
              <div style={{ flex: 1 }}>
                <div className="trade-label">{t('ss.patrolToggle')}</div>
                <div className="settings-hint">
                  {t('ss.patrolDesc')}
                </div>
              </div>
              <Switch
                {...{ 'aria-label': t('ss.patrolToggle') }}
                checked={Boolean(proactive.intelEnabled)}
                onCheckedChange={(checked) => {
                  hapticSelection();
                  proactive.updateProactiveSettings({ intelEnabled: checked });
                }}
              />
            </div>

            {proactive.intelEnabled && (
              <>
                <div className="settings-budget-row" style={{ marginTop: 10 }}>
                  <div>
                    <div className="trade-label">{t('ss.budgetTitle')}</div>
                    <div className="settings-hint">
                      {t('ss.budgetDesc', { used: todayStats.aiBriefUsedToday, cap: proactive.aiBriefDailyBudget ?? 5 })}
                    </div>
                  </div>
                  <div className="settings-budget-pills">
                    {[0, 3, 6, 12, 24].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`settings-budget-pill ${(proactive.aiBriefDailyBudget ?? 5) === n ? 'active' : ''}`}
                        onClick={() => {
                          hapticSelection();
                          proactive.updateProactiveSettings({ aiBriefDailyBudget: n });
                        }}
                      >
                        {n === 0 ? t('ss.budgetZero') : t('ss.budgetTimes', { count: n })}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 10 }}>
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">{t('ss.weekendToggle')}</div>
                    <div className="settings-hint">
                      {t('ss.weekendDesc')}
                    </div>
                  </div>
                  <Switch
                    {...{ 'aria-label': t('ss.weekendToggle') }}
                    checked={Boolean(proactive.weekendStatutoryNotify)}
                    onCheckedChange={(checked) => {
                      hapticSelection();
                      proactive.updateProactiveSettings({ weekendStatutoryNotify: checked });
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="settings-secondary-btn"
                  style={{ width: '100%', marginTop: 10 }}
                  disabled={scanning}
                  onClick={async () => {
                    hapticLight();
                    setScanning(true);
                    onNotify?.(t('ss.notify.patrolling'));
                    try {
                      const res = await runPrimaryIntelPatrol({
                        force: true,
                        isAdvisorVisible: false,
                      });
                      if (res?.delivered > 0) {
                        hapticSuccess();
                        onNotify?.(
                          t('ss.notify.delivered', { raw: res.totalRaw || 0, count: res.delivered })
                        );
                      } else if (res?.skipped === 'empty_portfolio') {
                        onNotify?.(t('ss.notify.needHoldings'));
                      } else {
                        onNotify?.(t('ss.notify.none', { raw: res?.totalRaw || 0 }));
                      }
                    } finally {
                      setScanning(false);
                    }
                  }}
                >
                  {scanning ? t('ss.patrollingNow') : t('ss.patrolNow')}
                </button>
              </>
            )}

            {!isIosNative() && (
              <>
                <div className="settings-divider" />

                <div className="settings-budget-row">
                  <div>
                    <div className="trade-label">{t('ss.fluidTitle')}</div>
                    <div className="settings-hint">
                      {t('ss.fluidDesc')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ width: '100%' }}
                    onClick={async () => {
                      hapticLight();
                      const opened = await openFluidCloudSettings();
                      if (!opened) {
                        onNotify?.(t('ss.notify.fluidPerm'));
                      }
                    }}
                  >
                    {t('ss.openFluidSettings')}
                  </button>
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={async () => {
                      hapticLight();
                      const opened = await openBatteryOptimizationSettings();
                      if (!opened) {
                        onNotify?.(t('ss.notify.batteryPerm'));
                      }
                    }}
                  >
                    {t('ss.openBatterySettings')}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </section>

      {/* 3. 长期记忆库（支持长文本折叠展开、分类搜索与单条编辑） */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('ss.memoryTitle')}</span>
          <span className="settings-card-meta num-tabular">{t('ss.memoryMeta', { count: memories.length })}</span>
        </div>
        <MemoryManagerPanel onNotify={onNotify} />
      </section>

      {/* 4. 快捷指令开关 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('ss.shortcutsTitle')}</span>
          <button
            type="button"
            className="settings-inline-reset"
            onClick={() => {
              hapticSelection();
              resetShortcuts();
              onNotify?.(t('hub.defaultsRestored'));
            }}
          >
            <RotateCcw size={12} />
            <span>{t('hub.restoreDefaults')}</span>
          </button>
        </div>

        <div className="settings-shortcut-list">
          {shortcuts.map((sc) => (
            <div key={sc.id} className="settings-toggle-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="trade-label">{sc.label}</div>
                <div className="settings-hint">{sc.prompt}</div>
              </div>
              <Switch
                {...{ 'aria-label': t('ss.shortcutAria', { label: sc.label }) }}
                checked={sc.enabled !== false}
                onCheckedChange={(checked) => {
                  hapticSelection();
                  toggleShortcut(sc.id, checked);
                }}
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
