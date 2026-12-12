/**
 * HistoricalPnlModal — 历史日/月/年收益填空补录抽屉（Glisse 液态玻璃 Sheet）
 * - 支持按月（如 2026-11）、按年（如 2025）、按日（如 2026-11-18）填空补全导入前在支付宝/天天基金的历史收益
 * - 支持一键跳转「发截图给智囊自动识别补全」，识别确认后批量写入同一账本
 */

import { useState, useMemo } from 'react';
import { Sheet } from 'glisse';
import { ImagePlus, Plus, Trash2, CalendarDays } from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import useAccountStore from '../../store/useAccountStore';
import useTradeStore from '../../store/useTradeStore';
import { t, useI18n } from '../../i18n';

const GRANULARITY_OPTIONS = [
  { value: 'month', labelKey: 'hp.tab.month' },
  { value: 'year', labelKey: 'hp.tab.year' },
  { value: 'day', labelKey: 'hp.tab.day' },
];

function defaultPeriodFor(granularity) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // previous month
  if (granularity === 'year') return String(y - 1);
  if (granularity === 'month') {
    const prevDate = new Date(y, m - 1, 1);
    return `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  }
  const yesterday = new Date(now.getTime() - 86400000);
  return `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
}

export default function HistoricalPnlModal({
  open = false,
  initialAccountId = 'alipay',
  onClose,
  onAskAdvisorImage,
  onNotify,
}) {
  // 订阅语言变化
  useI18n();
  const accounts = useAccountStore((s) => s.accounts);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const upsertHistoricalPnl = useTradeStore((s) => s.upsertHistoricalPnl);
  const removeHistoricalPnl = useTradeStore((s) => s.removeHistoricalPnl);

  const defaultAccId =
    initialAccountId && initialAccountId !== 'all'
      ? initialAccountId
      : accounts[0]?.id || 'alipay';

  const [accountId, setAccountId] = useState(defaultAccId);
  const [granularity, setGranularity] = useState('month');
  const [periodKey, setPeriodKey] = useState(() => defaultPeriodFor('month'));
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const scopedRecords = useMemo(
    () =>
      (historicalPnl || []).filter(
        (r) => (r.accountId || 'alipay') === accountId
      ),
    [historicalPnl, accountId]
  );

  const handleGranularityChange = (nextG) => {
    setGranularity(nextG);
    setPeriodKey(defaultPeriodFor(nextG));
  };

  const handleSave = (e) => {
    e.preventDefault();
    const amt = parseFloat(amountInput);
    if (!periodKey.trim() || !Number.isFinite(amt)) {
      onNotify?.(t('hp.invalidAmount'));
      return;
    }
    const saved = upsertHistoricalPnl(
      [
        {
          accountId,
          granularity,
          periodKey: periodKey.trim(),
          amount: amt,
          note: noteInput.trim() || t('hp.title'),
        },
      ],
      accountId,
      'manual'
    );
    if (saved.length > 0) {
      setAmountInput('');
      setNoteInput('');
      onNotify?.(
        t('hp.saved', {
          period: saved[0].periodKey,
          amount: `${amt >= 0 ? '+' : ''}¥${amt.toFixed(2)}`,
        })
      );
    } else {
      onNotify?.(t('hp.invalidPeriod'));
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      {...{ title: t('hp.subtitle') }}
      closeButton
      snapPoints={[0.88]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner hpnl-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        {/* 一键发支付宝截图给智囊自动识图补全 */}
        {onAskAdvisorImage && (
          <button
            type="button"
            className="hpnl-ai-banner spring-press"
            onClick={() => {
              onClose?.();
              onAskAdvisorImage(
                t('hp.askAdvisorPrompt', { name: accountMap.get(accountId)?.name || t('pa.alipay') })
              );
            }}
          >
            <div className="hpnl-ai-banner-icon">
              <ImagePlus size={18} strokeWidth={2.2} />
            </div>
            <div className="hpnl-ai-banner-copy">
              <strong>{t('hp.screenshotTitle')}</strong>
              <span>{t('hp.screenshotDesc')}</span>
            </div>
          </button>
        )}

        {/* 账户选择条 */}
        <div className="hpnl-acc-strip">
          {accounts.map((acc) => (
            <button
              key={acc.id}
              type="button"
              className={`hpnl-acc-pill ${accountId === acc.id ? 'active' : ''}`}
              onClick={() => setAccountId(acc.id)}
            >
              <span>{acc.name}</span>
              {acc.role === 'real' && <span className="acc-role-mini is-real">{t('portfolio.account.roleReal')}</span>}
              {acc.role === 'sim' && <span className="acc-role-mini is-sim">{t('portfolio.account.roleSim')}</span>}
            </button>
          ))}
        </div>

        {/* 粒度切换 */}
        <SegmentedControl
          size="sm"
          fullWidth
          value={granularity}
          onChange={handleGranularityChange}
          options={GRANULARITY_OPTIONS}
        />

        {/* 填空式补录表单 */}
        <form className="modpos-group-card" onSubmit={handleSave}>
          <label className="modpos-row">
            <span className="modpos-row-label">
              {granularity === 'year'
                ? t('hp.field.year')
                : granularity === 'month'
                  ? t('hp.field.month')
                  : t('hp.field.day')}
            </span>
            <div className="modpos-row-field">
              <input
                type={granularity === 'day' ? 'date' : granularity === 'month' ? 'month' : 'number'}
                className="modpos-input num-tabular"
                value={periodKey}
                onChange={(e) => setPeriodKey(e.target.value)}
                {...{
                  placeholder:
                    granularity === 'year'
                      ? t('hp.placeholder.year')
                      : granularity === 'month'
                        ? '2026-11'
                        : '2026-11-18',
                }}
              />
            </div>
          </label>

          <label className="modpos-row">
            <span className="modpos-row-label">{t('hp.field.amount')}</span>
            <div className="modpos-row-field">
              <span className="modpos-unit">¥</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                className="modpos-input num-tabular"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                {...{ placeholder: t('hp.placeholder.amount') }}
              />
            </div>
          </label>

          <label className="modpos-row">
            <span className="modpos-row-label">{t('hp.field.note')}</span>
            <div className="modpos-row-field">
              <input
                type="text"
                className="modpos-input"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                {...{ placeholder: t('hp.placeholder.note') }}
                maxLength={40}
              />
            </div>
          </label>

          <div className="hpnl-submit-wrap">
            <button type="submit" className="modpos-save-btn spring-press">
              <Plus size={15} strokeWidth={2.4} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
              {t('hp.save')}
            </button>
          </div>
        </form>

        {/* 已补录记录列表 */}
        <div className="hpnl-list-section">
          <div className="hpnl-list-head">
            <span>
              <CalendarDays size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
              {t('hp.backfilledCount', { name: accountMap.get(accountId)?.name || t('pa.alipay'), count: scopedRecords.length })}
            </span>
            <span>{t('hp.footnote')}</span>
          </div>

          {scopedRecords.length === 0 ? (
            <div className="apple-empty-inline">{t('hp.empty')}</div>
          ) : (
            <div className="hpnl-records-list">
              {scopedRecords.map((rec) => (
                <div key={rec.id} className="hpnl-record-row">
                  <div className="hpnl-record-left">
                    <span className="hpnl-gran-tag">
                      {rec.granularity === 'year'
                        ? t('hp.unit.year')
                        : rec.granularity === 'month'
                          ? t('hp.unit.month')
                          : t('hp.unit.day')}
                    </span>
                    <div>
                      <div className="hpnl-record-key num-tabular">{rec.periodKey}</div>
                      {rec.note && <div className="hpnl-record-note">{rec.note}</div>}
                    </div>
                  </div>
                  <div className="hpnl-record-right num-tabular">
                    <span className={rec.amount >= 0 ? 'text-rise' : 'text-fall'}>
                      {rec.amount >= 0 ? '+' : '-'}¥{Math.abs(rec.amount).toFixed(2)}
                    </span>
                    <button
                      type="button"
                      className="hpnl-del-btn"
                      onClick={() => {
                        removeHistoricalPnl({ id: rec.id });
                        onNotify?.(t('hp.removed', { period: rec.periodKey }));
                      }}
                      aria-label={t('hp.deleteAria', { period: rec.periodKey })}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
