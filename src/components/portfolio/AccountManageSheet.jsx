/**
 * AccountManageSheet — 集中账户管理液态玻璃抽屉（Glisse 原生 Sheet）
 * 支持新增账户、给任意账户改名/换色、删除任意账户（含支付宝/天天基金/理财通，仅保留至少 1 个账户防空）
 */

import { useState, useMemo } from 'react';
import { Sheet, Button } from 'glisse';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import useAccountStore, { ACCOUNT_PALETTE } from '../../store/useAccountStore';
import useTradeStore from '../../store/useTradeStore';
import { hapticSelection, hapticSuccess, hapticWarning, hapticError } from '../../utils/haptics';

export default function AccountManageSheet({ open = false, onClose, onNotify }) {
  const { accounts, selectedAccountId, addAccount, renameAccount, removeAccount, setAccountRole, replaceAll: replaceAccountState } = useAccountStore();
  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const removeAccountData = useTradeStore((s) => s.removeAccountData);
  const createUndoSnapshot = useTradeStore((s) => s.createUndoSnapshot);
  const restoreUndoSnapshot = useTradeStore((s) => s.restoreUndoSnapshot);

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(ACCOUNT_PALETTE[0]);
  const [newRole, setNewRole] = useState('real');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState(ACCOUNT_PALETTE[0]);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const recordCountByAccount = useMemo(() => {
    const map = {};
    const inc = (rawId) => {
      const accId = rawId || 'alipay';
      map[accId] = (map[accId] || 0) + 1;
    };
    for (const tx of transactions) inc(tx.accountId);
    for (const p of dcaPlans) inc(p.accountId);
    for (const o of pendingOrders || []) {
      if (o.status === 'pending') inc(o.accountId);
    }
    for (const h of historicalPnl || []) inc(h.accountId);
    return map;
  }, [transactions, dcaPlans, pendingOrders, historicalPnl]);

  const handleAdd = (e) => {
    e.preventDefault();
    const created = addAccount(newName, newColor, newRole);
    if (!created) {
      hapticError();
      onNotify?.('请输入不重复的账户名称');
      return;
    }
    hapticSuccess();
    setNewName('');
    const nextColor = ACCOUNT_PALETTE[(accounts.length + 1) % ACCOUNT_PALETTE.length];
    setNewColor(nextColor);
    const roleLabel = newRole === 'real' ? '实盘' : newRole === 'sim' ? '模拟' : '未标注';
    onNotify?.(`已新增${roleLabel}账户：${created.name}`);
  };

  const startEdit = (acc) => {
    setConfirmDeleteId(null);
    setEditingId(acc.id);
    setEditName(acc.name);
    setEditColor(acc.color || ACCOUNT_PALETTE[0]);
  };

  const saveEdit = (accId) => {
    const res = renameAccount(accId, editName, editColor);
    if (!res.ok) {
      hapticError();
      onNotify?.(res.reason || '改名失败');
      return;
    }
    hapticSuccess();
    setEditingId(null);
    onNotify?.(`已更新账户名：${editName.trim()}`);
  };

  const handleConfirmDelete = (acc) => {
    if (accounts.length <= 1) {
      hapticError();
      onNotify?.('至少需保留 1 个账户');
      return;
    }
    hapticWarning();
    const prevAccountSnapshot = {
      accounts: accounts.map((a) => ({ ...a })),
      selectedAccountId,
    };
    const prevTradeSnapshot = createUndoSnapshot();
    const removed = removeAccountData(acc.id);
    const res = removeAccount(acc.id);
    setConfirmDeleteId(null);
    if (res.ok) {
      const msg = removed.totalRemoved > 0
        ? `已删除「${acc.name}」并清空其 ${removed.totalRemoved} 条关联持仓/记录`
        : `已删除账户：${acc.name}`;
      toast(msg, {
        duration: 5000,
        action: {
          label: '撤销',
          onClick: () => {
            hapticSuccess();
            replaceAccountState(prevAccountSnapshot);
            restoreUndoSnapshot(prevTradeSnapshot);
            toast(`已恢复账户「${acc.name}」及其全部记录`, { duration: 2200 });
          },
        },
      });
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setEditingId(null);
          setConfirmDeleteId(null);
          onClose?.();
        }
      }}
      title="账户管理"
      closeButton
      snapPoints={[0.86]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div
        className="glisse-sheet-inner"
        tabIndex={-1}
        autoFocus
        data-glisse-refraction="off"
        data-lg-no-drag=""
      >
        {/* 新增账户区 */}
        <form className="acc-add-box" onSubmit={handleAdd}>
          <div className="acc-add-row">
            <input
              type="text"
              className="acc-pill-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="新增账户名（如：招商银行、京东金融）"
              maxLength={14}
            />
            <Button
              type="submit"
              variant="filled"
              size="sm"
              icon={<Plus />}
              disabled={!newName.trim()}
            >
              添加
            </Button>
          </div>
          <div className="acc-add-meta-row">
            <div className="acc-color-dots" role="radiogroup" aria-label="账户标识颜色">
              {ACCOUNT_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`acc-color-dot ${newColor === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                  aria-label={`选择颜色 ${c}`}
                />
              ))}
            </div>
            <div className="acc-role-toggle" role="group" aria-label="新账户性质">
              {[
                { key: 'real', label: '实盘' },
                { key: 'sim', label: '模拟' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`acc-role-chip ${newRole === opt.key ? `is-active is-${opt.key}` : ''}`}
                  onClick={() => setNewRole(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </form>

        {/* 全部账户列表（任意账户均可改名或删除） */}
        <div className="acc-manage-list">
          <div className="acc-list-caption">
            <span>全部账户 ({accounts.length})</span>
            <span>支持任意改名或删除</span>
          </div>

          {accounts.map((acc) => {
            const isEditing = editingId === acc.id;
            const isConfirmingDel = confirmDeleteId === acc.id;
            const count = recordCountByAccount[acc.id] || 0;
            const canDelete = accounts.length > 1;

            return (
              <div key={acc.id} className="acc-manage-item">
                {isEditing ? (
                  <div className="acc-edit-block">
                    <div className="acc-add-row">
                      <input
                        type="text"
                        className="acc-pill-input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        maxLength={14}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="acc-icon-pill primary spring-press"
                        onClick={() => saveEdit(acc.id)}
                        aria-label="保存改名"
                      >
                        <Check size={15} strokeWidth={2.4} />
                      </button>
                      <button
                        type="button"
                        className="acc-icon-pill spring-press"
                        onClick={() => setEditingId(null)}
                        aria-label="取消改名"
                      >
                        <X size={15} strokeWidth={2.2} />
                      </button>
                    </div>
                    <div className="acc-color-dots">
                      {ACCOUNT_PALETTE.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`acc-color-dot ${editColor === c ? 'active' : ''}`}
                          style={{ background: c }}
                          onClick={() => setEditColor(c)}
                          aria-label={`切换颜色 ${c}`}
                        />
                      ))}
                    </div>
                  </div>
                ) : isConfirmingDel ? (
                  <div className="acc-confirm-row">
                    <div className="acc-confirm-text">
                      <strong>确认删除「{acc.name}」？</strong>
                      <span>
                        {count > 0
                          ? `将同步删除该账户下 ${count} 条持仓/记录，不会并入其他账户`
                          : '删除后可随时重新添加'}
                      </span>
                    </div>
                    <div className="acc-row-actions">
                      <button
                        type="button"
                        className="acc-action-pill spring-press"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="acc-action-pill danger spring-press"
                        onClick={() => handleConfirmDelete(acc)}
                      >
                        确认删除
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="acc-view-row">
                    <div className="acc-view-left">
                      <span className="acc-badge-dot" style={{ background: acc.color }} />
                      <div className="acc-view-meta">
                        <div className="acc-view-name-line">
                          <span className="acc-view-name">{acc.name}</span>
                          <div className="acc-role-toggle is-inline" role="group" aria-label={`${acc.name} 性质`}>
                            <button
                              type="button"
                              className={`acc-role-chip ${acc.role === 'real' ? 'is-active is-real' : ''}`}
                              onClick={() => {
                                hapticSelection();
                                const nextR = acc.role === 'real' ? 'unset' : 'real';
                                setAccountRole(acc.id, nextR);
                                onNotify?.(nextR === 'real' ? `已标注「${acc.name}」为实盘账户` : `已取消「${acc.name}」实盘标注`);
                              }}
                            >
                              实盘
                            </button>
                            <button
                              type="button"
                              className={`acc-role-chip ${acc.role === 'sim' ? 'is-active is-sim' : ''}`}
                              onClick={() => {
                                hapticSelection();
                                const nextR = acc.role === 'sim' ? 'unset' : 'sim';
                                setAccountRole(acc.id, nextR);
                                onNotify?.(nextR === 'sim' ? `已标注「${acc.name}」为模拟账户` : `已取消「${acc.name}」模拟标注`);
                              }}
                            >
                              模拟
                            </button>
                          </div>
                        </div>
                        <span className="acc-view-sub tabular-nums">
                          {count > 0 ? `${count} 笔持仓/交易记录` : '暂无记录'}
                        </span>
                      </div>
                    </div>
                    <div className="acc-row-actions">
                      <button
                        type="button"
                        className="acc-action-pill spring-press"
                        onClick={() => startEdit(acc)}
                      >
                        <Pencil size={12} strokeWidth={2.2} />
                        <span>改名</span>
                      </button>
                      <button
                        type="button"
                        className="acc-action-pill danger spring-press"
                        disabled={!canDelete}
                        title={canDelete ? `删除 ${acc.name}` : '至少需保留 1 个账户'}
                        onClick={() => setConfirmDeleteId(acc.id)}
                      >
                        <Trash2 size={12} strokeWidth={2.2} />
                        <span>删除</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
