/**
 * SkillProposalCard — 「喂 Skill」深度解析与确认安装卡片（v5.4.0）
 * 展示：
 *  1. 这个 Skill 是干什么用的 / 能帮你做什么
 *  2. 哪些部分值得装（默认勾选，可逐条增减）
 *  3. 哪些不值得装 / 存在冲突或冗余（标明原因，默认不勾选）
 *  4. 建议装到哪里（策略库 / 长期记忆库 / 拆分落库）
 *  5. 确认安装后落库，且支持随时一键撤销/回滚
 */

import { useState } from 'react';
import {
  FileCode2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Database,
  XCircle,
} from 'lucide-react';
import useStrategyStore from '../../store/useStrategyStore';
import useSesameStore from '../../store/useSesameStore';
import {
  applySkillInstallPlan,
  rollbackSkillInstall,
} from '../../services/skillIngestEngine';
import { hapticSelection, hapticSuccess, hapticWarning } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const TARGET_OPTIONS = [
  { id: 'strategy', label: t('sk.installStrategy') },
  { id: 'memory', label: t('sk.installMemory') },
  { id: 'both', label: t('sk.installSplit') },
];

export default function SkillProposalCard({ proposal, onUpdateProposal, onNotify }) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const [selectedIds, setSelectedIds] = useState(() =>
    (proposal?.worthItems || []).filter((i) => i.selected !== false).map((i) => i.id)
  );
  const [target, setTarget] = useState(proposal?.recommendedTarget || 'strategy');

  if (!proposal) return null;

  const isInstalled = proposal.status === 'installed';
  const isRolledBack = proposal.status === 'rolled_back';
  const isDismissed = proposal.status === 'dismissed';

  const toggleItem = (id) => {
    if (isInstalled) return;
    hapticSelection();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirmInstall = () => {
    const res = applySkillInstallPlan({
      proposal,
      selectedItemIds: selectedIds,
      targetOverride: target,
      strategyStore: useStrategyStore,
      sesameStore: useSesameStore,
    });
    if (!res.ok) {
      hapticWarning();
      onNotify?.(res.error || t('sk.pickOne'));
      return;
    }
    hapticSuccess();
    onUpdateProposal?.({
      ...proposal,
      status: 'installed',
      installedSummary: res.summary,
      undoSnapshot: res.undoSnapshot,
    });
    onNotify?.(t('sk.installed', { title: proposal.title, summary: res.summary }));
  };

  const handleRollback = () => {
    const res = rollbackSkillInstall({
      undoSnapshot: proposal.undoSnapshot,
      strategyStore: useStrategyStore,
      sesameStore: useSesameStore,
    });
    if (res.ok) {
      hapticWarning();
      onUpdateProposal?.({
        ...proposal,
        status: 'rolled_back',
        undoSnapshot: null,
      });
      onNotify?.(t('sk.rolledBack', { title: proposal.title }));
    }
  };

  const handleDismiss = () => {
    hapticSelection();
    onUpdateProposal?.({ ...proposal, status: 'dismissed' });
    onNotify?.(t('sk.dismissed'));
  };

  return (
    <div className="skill-proposal-card">
      <div className="skill-proposal-head">
        <div className="skill-proposal-title-row">
          <span className="skill-proposal-icon">
            <FileCode2 size={15} strokeWidth={2.2} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="skill-proposal-title">{proposal.title}</div>
            <div className="skill-proposal-meta">
              {t('sk.meta', { file: proposal.fileName, count: proposal.charCount || 0 })}
            </div>
          </div>
          {isInstalled && <span className="skill-status-pill is-done">{t('sk.statusInstalled')}</span>}
          {isRolledBack && <span className="skill-status-pill is-warn">{t('sk.statusRolledBack')}</span>}
          {isDismissed && <span className="skill-status-pill is-muted">{t('sk.statusDismissed')}</span>}
        </div>
      </div>

      {/* 1. 用途与价值说明 */}
      <div className="skill-proposal-sec">
        <div className="skill-sec-label">
          <Sparkles size={12} />
          <span>{t('sk.whatIsThis')}</span>
        </div>
        <p className="skill-sec-text">{proposal.whatIsIt}</p>
        {Array.isArray(proposal.whatItCanDo) && proposal.whatItCanDo.length > 0 && (
          <ul className="skill-bullet-list">
            {proposal.whatItCanDo.map((cap, idx) => (
              <li key={idx}>{cap}</li>
            ))}
          </ul>
        )}
      </div>

      {/* 2. 值得装的条目 */}
      <div className="skill-proposal-sec">
        <div className="skill-sec-label is-good">
          <CheckCircle2 size={12} />
          <span>{t('sk.worth', { count: proposal.worthItems?.length || 0 })}</span>
        </div>
        {(!proposal.worthItems || proposal.worthItems.length === 0) ? (
          <div className="skill-empty-hint">{t('sk.noNewRules')}</div>
        ) : (
          <div className="skill-check-list">
            {proposal.worthItems.map((item) => {
              const checked = selectedIds.includes(item.id);
              return (
                <label
                  key={item.id}
                  className={`skill-check-row ${checked ? 'is-checked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isInstalled}
                    onChange={() => toggleItem(item.id)}
                  />
                  <span className="skill-check-body">
                    <span className="skill-check-text">{item.text}</span>
                    <span className="skill-check-tag">
                      {t('sk.suggestionTag', {
                        target:
                          item.targetKind === 'memory' ? t('sk.targetMemory') : t('sk.targetStrategy'),
                      })}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 不值得装 / 冲突或冗余项 */}
      {Array.isArray(proposal.conflictOrRedundantItems) &&
        proposal.conflictOrRedundantItems.length > 0 && (
          <div className="skill-proposal-sec">
            <div className="skill-sec-label is-warn">
              <AlertTriangle size={12} />
              <span>{t('sk.notRecommended', { count: proposal.conflictOrRedundantItems.length })}</span>
            </div>
            <div className="skill-check-list">
              {proposal.conflictOrRedundantItems.map((item) => {
                const checked = selectedIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className={`skill-check-row is-conflict ${checked ? 'is-checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isInstalled}
                      onChange={() => toggleItem(item.id)}
                    />
                    <span className="skill-check-body">
                      <span className="skill-check-text">{item.text}</span>
                      <span className="skill-conflict-reason">{item.reason}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

      {/* 4. 建议落库目标 */}
      <div className="skill-proposal-sec">
        <div className="skill-sec-label">
          <Database size={12} />
          <span>{t('sk.target')}</span>
        </div>
        <div className="skill-target-hint">{proposal.targetReason}</div>
        <div className="skill-target-pills">
          {TARGET_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={isInstalled}
              className={`skill-target-pill ${target === opt.id ? 'is-active' : ''}`}
              onClick={() => {
                hapticSelection();
                setTarget(opt.id);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 5. 操作区（确认安装 / 随时一键撤销） */}
      <div className="skill-proposal-actions">
        {isInstalled ? (
          <>
            <span className="skill-installed-note">{proposal.installedSummary || t('sk.written')}</span>
            <button
              type="button"
              className="skill-action-btn is-undo spring-press"
              onClick={handleRollback}
            >
              <RotateCcw size={13} />
              <span>{t('sk.rollback')}</span>
            </button>
          </>
        ) : isDismissed ? (
          <button
            type="button"
            className="skill-action-btn is-secondary spring-press"
            onClick={() => onUpdateProposal?.({ ...proposal, status: 'pending' })}
          >
            {t('sk.reevaluate')}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="skill-action-btn is-secondary spring-press"
              onClick={handleDismiss}
            >
              <XCircle size={13} />
              <span>{t('sk.notNow')}</span>
            </button>
            <button
              type="button"
              className="skill-action-btn is-primary spring-press"
              disabled={selectedIds.length === 0}
              onClick={handleConfirmInstall}
            >
              <CheckCircle2 size={13} />
              <span>{t('sk.confirmInstall', { count: selectedIds.length })}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
