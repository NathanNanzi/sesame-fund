/**
 * ActionProposalCard — 「智囊」全应用直控执行回执卡（v4.1）
 * - 支持全站全部 6 类直控回执：自选与分组 / 账本加减仓与转换 / 定时加减仓 / 多账户 / 策略库 / 全局设置
 * - 默认直接生效并附带对应 Store 的完整 Undo 快照，点击「撤销」1 秒无损还原；含关联基金时支持一键「查看详情」
 */

import { useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Undo2,
  CalendarClock,
  SlidersHorizontal,
  ArrowLeftRight,
  Star,
  Wallet,
  BookOpen,
  ExternalLink,
  CalendarDays,
  Brain,
} from 'lucide-react';
import useTradeStore from '../../store/useTradeStore';
import useFundStore from '../../store/useFundStore';
import useAccountStore from '../../store/useAccountStore';
import useStrategyStore from '../../store/useStrategyStore';
import useSettingsStore from '../../store/useSettingsStore';
import useProactiveStore from '../../store/useProactiveStore';
import useSesameStore from '../../store/useSesameStore';
import { undoExecutedAction } from '../../services/agentActionEngine';

const KIND_META = {
  watchlist: { label: '自选与分组', icon: Star },
  scheduled_plan: { label: '定时加减仓', icon: CalendarClock },
  trade_operation: { label: '模拟账本操作', icon: ArrowLeftRight },
  account: { label: '多账户管理', icon: Wallet },
  strategy: { label: '策略库管理', icon: BookOpen },
  settings_change: { label: '应用全局设置', icon: SlidersHorizontal },
  historical_pnl: { label: '历史收益补录', icon: CalendarDays },
  memory: { label: '芝麻记忆库', icon: Brain },
};

export default function ActionProposalCard({
  proposal,
  onStatusChange,
  onOpenFund,
  onNotify,
}) {
  const [status, setStatus] = useState(proposal?.status || 'executed');

  if (!proposal) return null;

  const meta = KIND_META[proposal.kind] || KIND_META.trade_operation;
  const Icon = meta.icon;
  const canUndo = status === 'executed' && Boolean(proposal.undoKind && proposal.undoSnapshot);

  const handleUndo = () => {
    if (!canUndo) return;
    const restored = undoExecutedAction(proposal.undoKind, proposal.undoSnapshot, {
      tradeStore: useTradeStore.getState(),
      fundStore: useFundStore.getState(),
      accountStore: useAccountStore.getState(),
      strategyStore: useStrategyStore.getState(),
      settingsStore: useSettingsStore.getState(),
      proactiveStore: useProactiveStore.getState(),
      sesameStore: useSesameStore.getState(),
    });
    if (restored) {
      setStatus('undone');
      onStatusChange?.(proposal.id, 'undone');
      onNotify?.('已撤销操作并恢复原状态');
    }
  };

  return (
    <div className={`action-proposal-card is-${status === 'executed' ? 'confirmed' : status}`}>
      <div className="action-proposal-head">
        <span className="action-proposal-badge">
          <Icon size={12} strokeWidth={2.2} />
          <span>{meta.label}</span>
        </span>
        <span
          className={`action-proposal-state is-${status === 'executed' ? 'confirmed' : status}`}
        >
          {status === 'undone' ? '已撤销' : '已直接执行'}
        </span>
      </div>

      <div className="action-proposal-title">{proposal.title}</div>
      <div className="action-proposal-summary num-tabular">{proposal.summary}</div>

      {Array.isArray(proposal.warnings) && proposal.warnings.length > 0 && (
        <div className="action-proposal-warnings">
          {proposal.warnings.map((w, idx) => (
            <div key={idx} className="action-proposal-warn-item">
              <AlertTriangle size={12} />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {(canUndo || (status === 'executed' && proposal.fundAction?.code)) && (
        <div className="action-proposal-done-bar">
          <span className="action-done-hint">
            <CheckCircle2 size={12} />
            <span>已同步生效</span>
          </span>
          <div style={{ display: 'inline-flex', gap: 6 }}>
            {status === 'executed' && proposal.fundAction?.code && onOpenFund && (
              <button
                type="button"
                className="action-btn-undo spring-press"
                onClick={() => onOpenFund(proposal.fundAction)}
              >
                <ExternalLink size={12} />
                <span>查看详情</span>
              </button>
            )}
            {canUndo && (
              <button type="button" className="action-btn-undo spring-press" onClick={handleUndo}>
                <Undo2 size={12} />
                <span>撤销</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
