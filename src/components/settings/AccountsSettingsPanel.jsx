/**
 * AccountsSettingsPanel — 设置二级页：多账户管理（与持仓页账户管理抽屉共享同一数据源）
 * 支持新增账户、改名换色、标注实盘/模拟性质、安全删除账户（清除名下持仓不并入其他账户 + 5 秒撤销）
 */

import { useState, useMemo } from 'react';
import { Button } from 'glisse';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import useAccountStore, { ACCOUNT_PALETTE } from '../../store/useAccountStore';
import useTradeStore from '../../store/useTradeStore';
import {
  hapticSelection,
  hapticSuccess,
  hapticWarning,
  hapticError,
} from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

export default function AccountsSettingsPanel({ onNotify }) {
  // 订阅语言变化：切换语言时本面板文案即时刷新
  useI18n();
  const {
    accounts,
    selectedAccountId,
    selectAccount,
    addAccount,
    renameAccount,
    removeAccount,
    setAccountRole,
    replaceAll: replaceAccountState,
  } = useAccountStore();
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
      onNotify?.(t('acc.duplicate'));
      return;
    }
    hapticSuccess();
    setNewName('');
    setNewColor(ACCOUNT_PALETTE[(accounts.length + 1) % ACCOUNT_PALETTE.length]);
    const roleLabel =
      newRole === 'real' ? t('acc.role.real') : newRole === 'sim' ? t('acc.role.sim') : t('acc.role.none');
    onNotify?.(t('acc.created', { role: roleLabel, name: created.name }));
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
      onNotify?.(res.reason || t('acc.renameFailed'));
      return;
    }
    hapticSuccess();
    setEditingId(null);
    onNotify?.(t('acc.renamed', { name: editName.trim() }));
  };

  const handleConfirmDelete = (acc) => {
    if (accounts.length <= 1) {
      hapticError();
      onNotify?.(t('acc.keepOne'));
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
      const msg =
        removed.totalRemoved > 0
          ? t('acc.deleted', { name: acc.name, count: removed.totalRemoved })
          : t('acc.deletedSimple', { name: acc.name });
      toast(msg, {
        duration: 5000,
        action: {
          label: t('acc.undo'),
          onClick: () => {
            hapticSuccess();
            replaceAccountState(prevAccountSnapshot);
            restoreUndoSnapshot(prevTradeSnapshot);
            toast(t('acc.restored', { name: acc.name }), { duration: 2200 });
          },
        },
      });
    }
  };

  return (
    <div key="settings-accounts" className="settings-sub-stack cal-pane-motion">
      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('acc.addTitle')}</span>
          <span className="settings-card-meta">{t('acc.addMeta')}</span>
        </div>

        <form className="acc-add-box" onSubmit={handleAdd} style={{ marginBottom: 0 }}>
          <div className="acc-add-row">
            <input
              type="text"
              className="acc-pill-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              {...{ placeholder: t('acc.namePlaceholder') }}
              maxLength={14}
            />
            <Button
              type="submit"
              variant="filled"
              size="sm"
              icon={<Plus />}
              disabled={!newName.trim()}
            >
              {t('acc.add')}
            </Button>
          </div>
          <div className="acc-add-meta-row">
            <div className="acc-color-dots" role="radiogroup" {...{ 'aria-label': t('acc.color') }}>
              {ACCOUNT_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`acc-color-dot ${newColor === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => {
                    hapticSelection();
                    setNewColor(c);
                  }}
                  {...{ 'aria-label': t('acc.colorPick', { color: c }) }}
                />
              ))}
            </div>
            <div className="acc-role-toggle" role="group" {...{ 'aria-label': t('acc.roleLabel') }}>
              {[
                { key: 'real', label: t('acc.role.real') },
                { key: 'sim', label: t('acc.role.sim') },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`acc-role-chip ${newRole === opt.key ? `is-active is-${opt.key}` : ''}`}
                  onClick={() => {
                    hapticSelection();
                    setNewRole(opt.key);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </form>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <span className="settings-card-title">{t('acc.listTitle', { count: accounts.length })}</span>
          <span className="settings-card-meta">
            {t('acc.currentView', {
              name:
                selectedAccountId === 'all'
                  ? t('portfolio.account.all')
                  : accounts.find((a) => a.id === selectedAccountId)?.name ||
                    t('portfolio.account.allShort'),
            })}
          </span>
        </div>

        <div className="settings-account-quick-strip" role="group" {...{ 'aria-label': t('acc.ariaQuickSwitch') }}>
          <button
            type="button"
            className={`settings-budget-pill ${selectedAccountId === 'all' ? 'active' : ''}`}
            onClick={() => {
              hapticSelection();
              selectAccount('all');
            }}
          >
            {t('portfolio.account.all')}
          </button>
          {accounts.map((acc) => (
            <button
              key={acc.id}
              type="button"
              className={`settings-budget-pill ${selectedAccountId === acc.id ? 'active' : ''}`}
              onClick={() => {
                hapticSelection();
                selectAccount(acc.id);
              }}
            >
              {acc.name}
            </button>
          ))}
        </div>

        <div className="acc-manage-list" style={{ marginTop: 10 }}>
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
                        {...{ 'aria-label': t('acc.saveRename') }}
                      >
                        <Check size={15} strokeWidth={2.4} />
                      </button>
                      <button
                        type="button"
                        className="acc-icon-pill spring-press"
                        onClick={() => setEditingId(null)}
                        {...{ 'aria-label': t('acc.cancelRename') }}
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
                          onClick={() => {
                            hapticSelection();
                            setEditColor(c);
                          }}
                          {...{ 'aria-label': t('acc.colorSwitch', { color: c }) }}
                        />
                      ))}
                    </div>
                  </div>
                ) : isConfirmingDel ? (
                  <div className="acc-confirm-row">
                    <div className="acc-confirm-text">
                      <strong>{t('acc.confirmDeleteTitle', { name: acc.name })}</strong>
                      <span>
                        {count > 0
                          ? t('acc.confirmDeleteBody', { count })
                          : t('acc.confirmDeleteNote')}
                      </span>
                    </div>
                    <div className="acc-row-actions">
                      <button
                        type="button"
                        className="acc-action-pill spring-press"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {t('acc.cancel')}
                      </button>
                      <button
                        type="button"
                        className="acc-action-pill danger spring-press"
                        onClick={() => handleConfirmDelete(acc)}
                      >
                        {t('acc.confirmDelete')}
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
                          <div className="acc-role-toggle is-inline" role="group" {...{ 'aria-label': t('acc.roleOf', { name: acc.name }) }}>
                            <button
                              type="button"
                              className={`acc-role-chip ${acc.role === 'real' ? 'is-active is-real' : ''}`}
                              onClick={() => {
                                hapticSelection();
                                const nextR = acc.role === 'real' ? 'unset' : 'real';
                                setAccountRole(acc.id, nextR);
                                onNotify?.(
                                  nextR === 'real'
                                    ? t('acc.markedReal', { name: acc.name })
                                    : t('acc.unmarkedReal', { name: acc.name })
                                );
                              }}
                            >
                              {t('acc.role.real')}
                            </button>
                            <button
                              type="button"
                              className={`acc-role-chip ${acc.role === 'sim' ? 'is-active is-sim' : ''}`}
                              onClick={() => {
                                hapticSelection();
                                const nextR = acc.role === 'sim' ? 'unset' : 'sim';
                                setAccountRole(acc.id, nextR);
                                onNotify?.(
                                  nextR === 'sim'
                                    ? t('acc.markedSim', { name: acc.name })
                                    : t('acc.unmarkedSim', { name: acc.name })
                                );
                              }}
                            >
                              {t('acc.role.sim')}
                            </button>
                          </div>
                        </div>
                        <span className="acc-view-sub tabular-nums">
                          {count > 0 ? t('acc.recordCountLong', { count }) : t('acc.noRecords')}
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
                        <span>{t('acc.rename')}</span>
                      </button>
                      <button
                        type="button"
                        className="acc-action-pill danger spring-press"
                        disabled={!canDelete}
                        {...{ title: canDelete ? t('acc.deleteAria', { name: acc.name }) : t('acc.keepOne') }}
                        onClick={() => setConfirmDeleteId(acc.id)}
                      >
                        <Trash2 size={12} strokeWidth={2.2} />
                        <span>{t('acc.delete')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
