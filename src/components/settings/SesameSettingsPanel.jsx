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

export default function SesameSettingsPanel({ onNotify }) {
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
          <span className="settings-card-title">芝麻说话风格 / 人设</span>
          <span className="settings-card-meta">可随时切换</span>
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
                  onNotify?.(`芝麻已切换为「${p.name}」人设`);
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
          <span className="settings-card-title">主动交互、看盘与一手情报</span>
          <span className="settings-card-meta num-tabular">
            {limit === 0 ? '静默' : `上限 ${limit} 条/天`}
          </span>
        </div>

        <div className="settings-toggle-row">
          <div style={{ flex: 1 }}>
            <div className="trade-label">启用主动芝麻情境建议卡</div>
            <div className="settings-hint">
              在持有页与详情页按真实事件展示轻卡片（量化信号 / 账户身份 / 7天费率），不静默消耗 API 额度。
            </div>
          </div>
          <Switch
            aria-label="启用主动芝麻情境建议卡"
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
                <div className="trade-label">一手公告与持仓快讯主动巡检</div>
                <div className="settings-hint">
                  直连 5 路一手金融源穿透持仓，简报附带官方原文与公告 PDF 链接，底栏光晕轻提醒。
                </div>
              </div>
              <Switch
                aria-label="一手公告与持仓快讯主动巡检"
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
                    <div className="trade-label">每日 AI 主动简报润色预算</div>
                    <div className="settings-hint">
                      设为 0 纯本地零 Token（今日已用 {todayStats.aiBriefUsedToday}/{proactive.aiBriefDailyBudget ?? 5} 次）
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
                        {n === 0 ? '0(零费)' : `${n}次`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 10 }}>
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">周末/盘后重磅法定公告推送</div>
                    <div className="settings-hint">
                      非交易日白昼放行重磅法定公告；仍严格遵守每日总上限与夜间免打扰时段。
                    </div>
                  </div>
                  <Switch
                    aria-label="周末盘后重磅法定公告推送"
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
                    onNotify?.('正在直连 5 个一手金融源巡检你的持仓...');
                    try {
                      const res = await runPrimaryIntelPatrol({
                        force: true,
                        isAdvisorVisible: false,
                      });
                      if (res?.delivered > 0) {
                        hapticSuccess();
                        onNotify?.(
                          `已从 ${res.totalRaw || 0} 条一手源筛出 ${res.delivered} 条情报发入芝麻`
                        );
                      } else if (res?.skipped === 'empty_portfolio') {
                        onNotify?.('请先录入持仓后再巡检持仓关联情报');
                      } else {
                        onNotify?.(`已巡检 ${res?.totalRaw || 0} 条一手源，暂无打中持仓的高优新事件`);
                      }
                    } finally {
                      setScanning(false);
                    }
                  }}
                >
                  {scanning ? '正在巡检 5 路一手源...' : '立即巡检一次一手公告与快讯'}
                </button>
              </>
            )}

            {!isIosNative() && (
              <>
                <div className="settings-divider" />

                <div className="settings-budget-row">
                  <div>
                    <div className="trade-label">OPPO 流体云 / 后台实时任务胶囊</div>
                    <div className="settings-hint">
                      适配 Android 16 Live Updates（ColorOS 流体云），芝麻跑任务切后台时自动挂载实时胶囊。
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
                        onNotify?.('请到手机「设置 → 通知 → 流体云/实时活动」中允许芝麻养基');
                      }
                    }}
                  >
                    打开系统「流体云 / 实时活动」权限设置
                  </button>
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={async () => {
                      hapticLight();
                      const opened = await openBatteryOptimizationSettings();
                      if (!opened) {
                        onNotify?.('请到手机「设置 → 电池 → 应用耗电管理」中设为允许完全后台行为');
                      }
                    }}
                  >
                    打开系统「电池优化豁免」防熄屏杀后台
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
          <span className="settings-card-title">芝麻长期记忆库</span>
          <span className="settings-card-meta num-tabular">{memories.length} 条记忆</span>
        </div>
        <MemoryManagerPanel onNotify={onNotify} />
      </section>

      {/* 4. 快捷指令开关 */}
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">对话快捷指令栏</span>
          <button
            type="button"
            className="settings-inline-reset"
            onClick={() => {
              hapticSelection();
              resetShortcuts();
              onNotify?.('已恢复默认快捷指令');
            }}
          >
            <RotateCcw size={12} />
            <span>恢复默认</span>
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
                aria-label={`快捷指令 ${sc.label}`}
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
