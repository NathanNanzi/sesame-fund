/**
 * BatchTradeModal — 批量加减仓 & 截图加减仓识单抽屉
 * - Tab 1（截图识单）：上传支付宝/天天基金交易记录截图 → AI 识别多笔买入/卖出/定投 → 自动匹配基金代码
 *   → `amount ≈ shares × nav` 三元交叉验算标黄 → 按幂等指纹自动跳过重复记录 → 逐行核对后一键同步
 * - Tab 2（手动批量）：保留已有持仓列表批量加仓/减仓能力
 */

import { useState, useRef, useEffect, useMemo } from 'react';
import { Sheet, Button } from 'glisse';
import {
  ArrowUpCircle,
  ArrowDownCircle,
  Camera,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Settings2,
} from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import { formatMoney } from '../../utils/portfolioMetrics';
import { prepareOcrImageTiles } from '../../utils/ocrImageTiles';
import { buildTradeSyncFingerprint, formatDate } from '../../utils/tradeEngine';
import { crossCheckTradeRecord } from '../../utils/aiResponseParser';
import { recognizeTradeRecordsImage, isLLMConfigured } from '../../services/aiService';
import { searchFund, fetchFundInfo } from '../../services/fundService';
import { t, useI18n } from '../../i18n';

const TOP_MODES = [
  { value: 'ocr', labelKey: 'batch.tab.screenshot' },
  { value: 'manual', labelKey: 'batch.tab.manual' },
];

export default function BatchTradeModal({
  open = false,
  initialTab = 'manual',
  holdings = [],
  accountId = 'alipay',
  onClose,
  onOpenSettings,
  onCompleted,
}) {
  // 订阅语言变化：切换语言时本弹窗文案即时刷新
  useI18n();
  const funds = useFundStore((s) => s.funds);
  const addFund = useFundStore((s) => s.addFund);

  const transactions = useTradeStore((s) => s.transactions);
  const executeBuy = useTradeStore((s) => s.executeBuy);
  const executeSell = useTradeStore((s) => s.executeSell);
  const batchSyncTradeRecords = useTradeStore((s) => s.batchSyncTradeRecords);
  const createUndoSnapshot = useTradeStore((s) => s.createUndoSnapshot);

  const targetAccountId = accountId === 'all' ? 'alipay' : accountId || 'alipay';

  const [topTab, setTopTab] = useState(initialTab === 'ocr' ? 'ocr' : 'manual');
  const [mode, setMode] = useState('buy');
  const [amounts, setAmounts] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // 截图识单状态
  const fileInputRef = useRef(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrPreview, setOcrPreview] = useState('');
  const [ocrRows, setOcrRows] = useState([]);

  useEffect(() => {
    if (!open) return;
    setTopTab(initialTab === 'ocr' ? 'ocr' : 'manual');
    setOcrStatus('');
  }, [open, initialTab]);

  // 已有交易幂等指纹集合（防同张交易截图重复入账）
  const existingFpSet = useMemo(() => {
    const set = new Set();
    for (const tx of transactions) {
      if (tx.syncFingerprint) set.add(tx.syncFingerprint);
      set.add(
        buildTradeSyncFingerprint({
          accountId: tx.accountId || 'alipay',
          fundCode: tx.fundCode,
          type: tx.type,
          date: tx.confirmDate || tx.orderTime,
          amount: tx.amount,
          shares: tx.shares,
        })
      );
    }
    return set;
  }, [transactions]);

  const resolveFundCodeAndNav = async (row) => {
    const cleanName = String(row.name || '').replace(/[.…]+$/g, '').trim();
    const localHit = funds.find(
      (f) =>
        (row.code && f.code === row.code) ||
        (cleanName && (f.name === cleanName || f.name.includes(cleanName) || cleanName.includes(f.name)))
    );
    if (localHit) {
      return {
        code: localHit.code,
        name: localHit.name,
        nav: row.nav > 0 ? row.nav : localHit.nav || 1,
      };
    }
    if (row.code) {
      const info = await fetchFundInfo(row.code).catch(() => null);
      if (info) {
        addFund(info);
        return { code: info.code, name: info.name, nav: row.nav > 0 ? row.nav : info.nav || 1 };
      }
      return { code: row.code, name: row.name || row.code, nav: row.nav > 0 ? row.nav : 1 };
    }
    if (cleanName.length >= 2) {
      const hits = await searchFund(cleanName).catch(() => []);
      if (hits?.[0]?.code) {
        const info = await fetchFundInfo(hits[0].code).catch(() => null);
        if (info) {
          addFund(info);
          return { code: info.code, name: info.name, nav: row.nav > 0 ? row.nav : info.nav || 1 };
        }
        return { code: hits[0].code, name: hits[0].name || row.name, nav: row.nav > 0 ? row.nav : 1 };
      }
    }
    return { code: row.code || '', name: row.name || '', nav: row.nav > 0 ? row.nav : 1 };
  };

  const handleSelectTradeImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isLLMConfigured()) {
      setOcrStatus(t('batch.error.noKey'));
      return;
    }

    setOcrLoading(true);
    setOcrStatus(t('batch.ocr.running'));
    try {
      const { previewUrl, tiles } = await prepareOcrImageTiles(file);
      setOcrPreview(previewUrl);

      const res = await recognizeTradeRecordsImage(tiles);
      if (!res.ok || !res.items?.length) {
        setOcrStatus(res.message || t('batch.ocr.empty'));
        setOcrRows([]);
        return;
      }

      const todayStr = formatDate(new Date());
      const enriched = await Promise.all(
        res.items.map(async (it, idx) => {
          const matched = await resolveFundCodeAndNav(it);
          const date = it.date || todayStr;
          const checked = crossCheckTradeRecord({
            ...it,
            code: matched.code,
            name: matched.name || it.name,
            nav: matched.nav,
            date,
          });
          const fp = buildTradeSyncFingerprint({
            accountId: targetAccountId,
            fundCode: checked.code,
            type: checked.type,
            date: checked.date,
            amount: checked.amount,
            shares: checked.shares,
          });
          const isDuplicate = Boolean(checked.code) && existingFpSet.has(fp);
          return {
            ...checked,
            rowKey: `ocr-tr-${idx}-${Date.now()}`,
            isDuplicate,
            selected: !isDuplicate && Boolean(checked.code),
          };
        })
      );

      const dupCount = enriched.filter((r) => r.isDuplicate).length;
      const warnCount = enriched.filter((r) => r.hasWarning).length;
      setOcrRows(enriched);
      setOcrStatus(
        `${res.message}${dupCount > 0 ? t('batch.ocr.skippedDup', { count: dupCount }) : ''}${
          warnCount > 0 ? t('batch.ocr.warn', { count: warnCount }) : ''
        }`
      );
    } catch (err) {
      setOcrStatus(t('batch.ocr.failed', { message: err.message }));
    } finally {
      setOcrLoading(false);
    }
  };

  const updateOcrRow = (rowKey, patch) => {
    setOcrRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const merged = crossCheckTradeRecord({ ...row, ...patch });
        const fp = buildTradeSyncFingerprint({
          accountId: targetAccountId,
          fundCode: merged.code,
          type: merged.type,
          date: merged.date,
          amount: merged.amount,
          shares: merged.shares,
        });
        return {
          ...merged,
          rowKey: row.rowKey,
          selected: patch.selected !== undefined ? patch.selected : row.selected,
          isDuplicate: Boolean(merged.code) && existingFpSet.has(fp),
        };
      })
    );
  };

  const selectedOcrRows = ocrRows.filter((r) => r.selected && r.code && (r.amount > 0 || r.shares > 0));

  const handleConfirmOcrSync = () => {
    if (selectedOcrRows.length === 0) return;
    const result = batchSyncTradeRecords(
      selectedOcrRows.map((r) => ({
        fundCode: r.code,
        fundName: r.name,
        type: r.type,
        isDca: r.isDca,
        amount: r.amount,
        shares: r.shares,
        nav: r.nav,
        fee: r.fee,
        date: r.date,
        note: r.note || t('batch.title.screenshot'),
      })),
      targetAccountId
    );
    const msg =
      result.skippedCount > 0
        ? t('batch.doneWithDup', { count: result.addedCount, skipped: result.skippedCount })
        : t('batch.done', { count: result.addedCount });
    onCompleted?.(msg, result.undoSnapshot);
    onClose?.();
  };

  // 手动批量逻辑
  const filledEntries = holdings
    .map((row) => ({
      row,
      amount: parseFloat(amounts[row.code] || ''),
    }))
    .filter((entry) => Number.isFinite(entry.amount) && entry.amount > 0);

  const totalAmount = filledEntries.reduce((sum, e) => sum + e.amount, 0);

  const handleQuickFill = (code, val) => {
    setAmounts((prev) => ({ ...prev, [code]: String(val) }));
  };

  const handleManualSubmit = () => {
    if (filledEntries.length === 0 || submitting) return;
    setSubmitting(true);
    const undoSnapshot = createUndoSnapshot();
    let successCount = 0;

    for (const { row, amount } of filledEntries) {
      const nav = Number(row.fund?.nav) || 1;
      if (mode === 'buy') {
        executeBuy({
          fundCode: row.code,
          fundName: row.name,
          amount,
          nav,
          method: 'manual',
          accountId: targetAccountId,
        });
        successCount++;
      } else {
        const maxShares = row.shares;
        const sellShares = Math.min(maxShares, Number((amount / nav).toFixed(2)));
        if (sellShares > 0) {
          executeSell({
            fundCode: row.code,
            fundName: row.name,
            shares: sellShares,
            nav,
            accountId: targetAccountId,
          });
          successCount++;
        }
      }
    }

    setSubmitting(false);
    onCompleted?.(
      t('batch.doneBatchTotal', {
        count: successCount,
        side: mode === 'buy' ? t('batch.side.add') : t('batch.side.trim'),
        total: formatMoney(totalAmount),
      }),
      undoSnapshot
    );
    onClose?.();
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      {...{ title: t('batch.title.manual') }}
      closeButton
      snapPoints={[0.92]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        <div className="apple-sheet-segment-wrap">
          <SegmentedControl
            {...{ 'aria-label': t('batch.mode') }}
            size="sm"
            fullWidth
            value={topTab}
            onChange={setTopTab}
            options={TOP_MODES}
          />
        </div>

        {topTab === 'ocr' ? (
          <div className="ocr-trade-sync-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleSelectTradeImage}
            />

            <div className="ocr-upload-card">
              {ocrPreview ? (
                <div className="ocr-preview-strip">
                  <img src={ocrPreview} {...{ alt: t('batch.ocr.preview') }} className="ocr-thumb" />
                  <div className="ocr-preview-meta">
                    <span className="ocr-preview-title">
                      {ocrLoading
                        ? t('batch.ocr.running')
                        : t('batch.ocr.status', {
                            total: ocrRows.length,
                            picked: selectedOcrRows.length,
                          })}
                    </span>
                    <span className="ocr-preview-sub">
                      {t('batch.ocr.autoCheck')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ocr-reupload-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={ocrLoading}
                  >
                    {t('batch.ocr.reselect')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="ocr-dropzone-btn spring-press"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={ocrLoading}
                >
                  {ocrLoading ? <Loader2 size={22} className="apple-spin" /> : <Camera size={22} />}
                  <span className="ocr-drop-title">{t('batch.ocr.dropTitle')}</span>
                  <span className="ocr-drop-sub">
                    {t('batch.ocr.dropDesc')}
                  </span>
                </button>
              )}

              {!isLLMConfigured() && onOpenSettings && (
                <button
                  type="button"
                  className="ocr-config-link"
                  onClick={onOpenSettings}
                >
                  <Settings2 size={13} />
                  <span>{t('batch.ocr.noKeyHint')}</span>
                </button>
              )}
            </div>

            {ocrStatus && <div className="ocr-status-banner">{ocrStatus}</div>}

            {selectedOcrRows.length > 0 && (
              <button
                type="button"
                className="trade-submit-btn btn-buy"
                onClick={handleConfirmOcrSync}
              >
                {t('batch.ocr.confirmSync', { count: selectedOcrRows.length })}
              </button>
            )}

            {ocrRows.length > 0 && (
              <div className="ocr-rows-list">
                {ocrRows.map((row) => (
                  <div
                    key={row.rowKey}
                    className={`ocr-row-item ${row.hasWarning ? 'is-warn' : ''} ${row.isDuplicate ? 'is-dup' : ''}`}
                  >
                    <div className="ocr-row-top">
                      <label className="ocr-row-check">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => updateOcrRow(row.rowKey, { selected: e.target.checked })}
                        />
                        <span className="ocr-row-title">{row.name || t('batch.ocr.noFundName')}</span>
                      </label>

                      <button
                        type="button"
                        className={`ocr-dir-pill ${row.type === 'sell' ? 'is-sell' : 'is-buy'}`}
                        onClick={() =>
                          updateOcrRow(row.rowKey, { type: row.type === 'sell' ? 'buy' : 'sell' })
                        }
                      >
                        {row.type === 'sell'
                          ? t('batch.direction.trim')
                          : row.isDca
                            ? t('batch.direction.invest')
                            : t('batch.direction.add')}
                      </button>
                    </div>

                    {row.isDuplicate && (
                      <div className="ocr-dup-badge">
                        <CheckCircle2 size={12} />
                        <span>{t('batch.ocr.dupNote')}</span>
                      </div>
                    )}

                    {row.hasWarning && (
                      <div className="ocr-warn-badge">
                        <AlertTriangle size={12} />
                        <span>{row.warnings.join('；')}</span>
                      </div>
                    )}

                    <div className="ocr-row-inputs">
                      <label className="ocr-field-cell">
                        <span className="ocr-field-label">{t('batch.field.code')}</span>
                        <input
                          type="text"
                          className="settings-input num-tabular"
                          value={row.code}
                          onChange={(e) => updateOcrRow(row.rowKey, { code: e.target.value.trim() })}
                          {...{ placeholder: t('batch.field.codePlaceholder') }}
                        />
                      </label>
                      <label className="ocr-field-cell">
                        <span className="ocr-field-label">{t('batch.field.amount')}</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="settings-input num-tabular"
                          value={row.amount || ''}
                          onChange={(e) =>
                            updateOcrRow(row.rowKey, { amount: parseFloat(e.target.value) || 0 })
                          }
                        />
                      </label>
                      <label className="ocr-field-cell">
                        <span className="ocr-field-label">{t('batch.field.date')}</span>
                        <input
                          type="date"
                          className="settings-input num-tabular"
                          value={row.date}
                          onChange={(e) => updateOcrRow(row.rowKey, { date: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="apple-sheet-segment-wrap" style={{ marginTop: 4 }}>
              <SegmentedControl
                {...{ 'aria-label': t('batch.manual.direction') }}
                size="sm"
                fullWidth
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'buy', label: t('batch.manual.add') },
                  { value: 'sell', label: t('batch.manual.trim') },
                ]}
              />
            </div>

            {holdings.length === 0 ? (
              <div className="apple-empty-inline">
                {t('batch.manual.noHoldings')}
              </div>
            ) : (
              <div className="batch-trade-list">
                {holdings.map((row) => (
                  <div key={row.code} className="batch-trade-item">
                    <div className="batch-trade-meta">
                      <span className="batch-trade-name">{row.name}</span>
                      <span className="batch-trade-sub tabular-nums">
                        {t('batch.manual.rowInfo', { code: row.code, value: formatMoney(row.currentValue) })}{' '}
                        <span className={row.displayChangePercent >= 0 ? 'text-rise' : 'text-fall'}>
                          {row.displayChangePercent >= 0 ? '+' : ''}
                          {row.displayChangePercent.toFixed(2)}%
                        </span>
                      </span>
                    </div>

                    <div className="batch-trade-input-col">
                      <div className="batch-input-wrap">
                        <span className="batch-yen">¥</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="tabular-nums"
                          placeholder={mode === 'buy' ? t('batch.manual.amountAdd') : t('batch.manual.amountTrim')}
                          value={amounts[row.code] || ''}
                          onChange={(e) =>
                            setAmounts((prev) => ({ ...prev, [row.code]: e.target.value }))
                          }
                        />
                      </div>
                      <div className="batch-quick-chips">
                        {mode === 'buy'
                          ? [500, 1000, 2000].map((val) => (
                              <button
                                key={val}
                                type="button"
                                className="tabular-nums"
                                onClick={() => handleQuickFill(row.code, val)}
                              >
                                {val}
                              </button>
                            ))
                          : [
                              { label: '1/3', ratio: 0.333 },
                              { label: '1/2', ratio: 0.5 },
                              { label: t('batch.manual.sellAll'), ratio: 1 },
                            ].map((opt) => (
                              <button
                                key={t(opt.labelKey)}
                                type="button"
                                onClick={() =>
                                  handleQuickFill(
                                    row.code,
                                    Math.max(1, Math.round(row.currentValue * opt.ratio))
                                  )
                                }
                              >
                                {opt.label}
                              </button>
                            ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="batch-trade-footer">
              <div className="batch-summary tabular-nums">
                {t('batch.manual.filled', { count: filledEntries.length })}{' '}
                <strong>¥{formatMoney(totalAmount)}</strong>
              </div>
              <Button
                variant="primary"
                pill
                disabled={filledEntries.length === 0 || submitting}
                onClick={handleManualSubmit}
              >
                {mode === 'buy' ? <ArrowUpCircle size={15} /> : <ArrowDownCircle size={15} />}
                <span>
                  {submitting
                ? t('batch.submitting')
                : mode === 'buy'
                  ? t('batch.confirmAdd')
                  : t('batch.confirmTrim')}
                </span>
              </Button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
