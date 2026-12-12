/**
 * ModifyPositionModal — 已持仓基金「修改持仓」极简苹果风抽屉
 * - 支持金额/份额切换、持有收益、持有天数校准、2×2 同步加仓/减仓/定投/转换与底部截图批量同步
 * - 统一采用本应用 Apple Stocks + Glisse iOS 26 液态玻璃质感与严格账本不变量（守护 7 天赎回费、原子转换、一键撤销）
 */

import { useState, useEffect, useMemo } from 'react';
import { Sheet } from 'glisse';
import {
  ArrowLeftRight,
  PlusCircle,
  MinusCircle,
  CalendarClock,
  Repeat2,
  ImagePlus,
  ShieldAlert,
  CheckCircle2,
  Search,
  Info,
} from 'lucide-react';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import { calcAvgHoldingDays, calcSellFee } from '../../utils/tradeEngine';
import { searchFund, fetchFundInfo } from '../../services/fundService';
import { t, useI18n } from '../../i18n';

const QUICK_BUY_AMOUNTS = [500, 1000, 2000, 5000, 10000];
const QUICK_SELL_RATIOS = [
  { label: '1/4', ratio: 0.25 },
  { label: '1/3', ratio: 0.3333 },
  { label: '1/2', ratio: 0.5 },
  { label: t('portfolio.account.allShort'), ratio: 1 },
];

export default function ModifyPositionModal({
  open = false,
  fund,
  accountId = 'alipay',
  onClose,
  onOpenDCA,
  onOpenScreenshotSync,
  onNotify,
  onLedgerChanged,
}) {
  // 订阅语言变化：切换语言时本弹窗文案即时刷新
  useI18n();
  const accounts = useAccountStore((s) => s.accounts);
  const funds = useFundStore((s) => s.funds);
  const addFund = useFundStore((s) => s.addFund);

  const transactions = useTradeStore((s) => s.transactions);
  const getPosition = useTradeStore((s) => s.getPosition);
  const calibratePosition = useTradeStore((s) => s.calibratePosition);
  const executeBuy = useTradeStore((s) => s.executeBuy);
  const executeSell = useTradeStore((s) => s.executeSell);
  const executeConvert = useTradeStore((s) => s.executeConvert);
  const createUndoSnapshot = useTradeStore((s) => s.createUndoSnapshot);

  const targetAccountId = accountId === 'all' ? 'alipay' : accountId || 'alipay';
  const accountName = useMemo(
    () => accounts.find((a) => a.id === targetAccountId)?.name || t('pa.alipay'),
    [accounts, targetAccountId]
  );

  const nav = Number(fund?.nav) > 0 ? Number(fund.nav) : 1;

  const position = useMemo(() => {
    if (!fund?.code) return null;
    return getPosition(fund.code, nav, 0, null, targetAccountId);
  }, [fund?.code, nav, transactions, targetAccountId, getPosition]);

  const currentHoldingDays = useMemo(() => {
    if (!fund?.code) return 0;
    const buyTxs = transactions.filter(
      (tx) =>
        tx.fundCode === fund.code &&
        (tx.accountId || 'alipay') === targetAccountId &&
        tx.type === 'buy' &&
        tx.status === 'confirmed'
    );
    return Math.max(0, calcAvgHoldingDays(buyTxs));
  }, [fund?.code, transactions, targetAccountId]);

  const [inputMode, setInputMode] = useState('amount'); // 'amount' | 'shares'
  const [amountInput, setAmountInput] = useState('');
  const [profitInput, setProfitInput] = useState('');
  const [sharesInput, setSharesInput] = useState('');
  const [costInput, setCostInput] = useState('');
  const [holdingDaysInput, setHoldingDaysInput] = useState('0');
  const [dirty, setDirty] = useState(false);

  // 快捷子面板：null | 'buy' | 'sell' | 'convert'
  const [activeAction, setActiveAction] = useState(null);
  const [actionAmount, setActionAmount] = useState('');
  const [actionShares, setActionShares] = useState('');

  // 基金转换目标{t('mp.search')}
  const [convertQuery, setConvertQuery] = useState('');
  const [convertResults, setConvertResults] = useState([]);
  const [convertTarget, setConvertTarget] = useState(null);
  const [searchingConvert, setSearchingConvert] = useState(false);

  useEffect(() => {
    if (!open || !fund?.code || !position) return;
    setAmountInput(position.currentValue > 0 ? position.currentValue.toFixed(2) : '');
    setProfitInput(position.holdingProfit !== 0 ? position.holdingProfit.toFixed(2) : '0.00');
    setSharesInput(position.totalShares > 0 ? position.totalShares.toFixed(2) : '');
    setCostInput(position.costPrice > 0 ? position.costPrice.toFixed(4) : nav.toFixed(4));
    setHoldingDaysInput(String(currentHoldingDays));
    setDirty(false);
    setActiveAction(null);
    setActionAmount('');
    setActionShares('');
    setConvertQuery('');
    setConvertResults([]);
    setConvertTarget(null);
  }, [open, fund?.code, targetAccountId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 金额/份额切换时保持数值同步
  const handleToggleMode = () => {
    if (inputMode === 'amount') {
      const amt = parseFloat(amountInput) || 0;
      const prof = parseFloat(profitInput) || 0;
      const sh = nav > 0 ? amt / nav : 0;
      const invested = amt - prof;
      const cp = sh > 0 ? invested / sh : nav;
      setSharesInput(sh > 0 ? sh.toFixed(2) : '');
      setCostInput(cp > 0 ? cp.toFixed(4) : nav.toFixed(4));
      setInputMode('shares');
    } else {
      const sh = parseFloat(sharesInput) || 0;
      const cp = parseFloat(costInput) || nav;
      const val = sh * nav;
      const prof = val - sh * cp;
      setAmountInput(val > 0 ? val.toFixed(2) : '');
      setProfitInput(Number.isFinite(prof) ? prof.toFixed(2) : '0.00');
      setInputMode('amount');
    }
  };

  if (!fund) return null;

  const daysVal = Math.max(0, parseInt(holdingDaysInput, 10) || 0);
  const underSevenDays = daysVal < 7;
  const availShares = position?.totalShares || 0;

  const handleSaveCalibration = () => {
    let finalShares = 0;
    let finalInvested = 0;
    let finalCost = nav;

    if (inputMode === 'amount') {
      const amt = parseFloat(amountInput);
      const prof = parseFloat(profitInput) || 0;
      if (!Number.isFinite(amt) || amt <= 0) {
        onNotify?.(t('mp.invalidAmount'));
        return;
      }
      finalShares = amt / nav;
      finalInvested = Math.max(0.01, amt - prof);
      finalCost = finalInvested / finalShares;
    } else {
      const sh = parseFloat(sharesInput);
      const cp = parseFloat(costInput);
      if (!Number.isFinite(sh) || sh <= 0 || !Number.isFinite(cp) || cp <= 0) {
        onNotify?.(t('mp.invalidShares'));
        return;
      }
      finalShares = sh;
      finalCost = cp;
      finalInvested = sh * cp;
    }

    const res = calibratePosition({
      fundCode: fund.code,
      fundName: fund.name,
      accountId: targetAccountId,
      shares: finalShares,
      costPrice: finalCost,
      amount: finalInvested,
      holdingDays: daysVal,
    });
    if (res) {
      setDirty(false);
      onLedgerChanged?.(t('mp.calibrated', { name: fund.name }), res.undoSnapshot);
      onClose?.();
    }
  };

  const handleQuickBuySubmit = () => {
    const amt = parseFloat(actionAmount);
    if (!Number.isFinite(amt) || amt < 1) {
      onNotify?.(t('mp.invalidAdd'));
      return;
    }
    const snap = createUndoSnapshot();
    executeBuy({
      fundCode: fund.code,
      fundName: fund.name,
      amount: amt,
      nav,
      method: 'manual',
      note: t('mp.noteAdd'),
      accountId: targetAccountId,
    });
    onLedgerChanged?.(t('mp.doneAdd', { name: fund.name, amount: amt.toFixed(2) }), snap);
    onClose?.();
  };

  const handleQuickSellSubmit = () => {
    const sh = parseFloat(actionShares);
    if (!Number.isFinite(sh) || sh <= 0 || sh > availShares + 0.01) {
      onNotify?.(t('mp.invalidTrim', { shares: availShares.toFixed(2) }));
      return;
    }
    const snap = createUndoSnapshot();
    const safeShares = Math.min(availShares, sh);
    executeSell({
      fundCode: fund.code,
      fundName: fund.name,
      shares: safeShares,
      nav,
      method: 'manual',
      note: t('mp.noteTrim'),
      accountId: targetAccountId,
    });
    onLedgerChanged?.(t('mp.doneTrim', { name: fund.name, shares: safeShares.toFixed(2) }), snap);
    onClose?.();
  };

  const handleSearchConvertTarget = async () => {
    const q = convertQuery.trim();
    if (!q) return;
    setSearchingConvert(true);
    try {
      const localHits = funds
        .filter(
          (f) =>
            f.code !== fund.code &&
            (f.code.includes(q) || (f.name || '').toLowerCase().includes(q.toLowerCase()))
        )
        .slice(0, 4);
      const remoteHits = await searchFund(q).catch(() => []);
      const map = new Map();
      for (const f of [...localHits, ...(remoteHits || [])]) {
        if (f?.code && f.code !== fund.code && !map.has(f.code)) {
          map.set(f.code, f);
        }
      }
      setConvertResults(Array.from(map.values()).slice(0, 5));
    } finally {
      setSearchingConvert(false);
    }
  };

  const handleSelectConvertTarget = async (item) => {
    const existing = funds.find((f) => f.code === item.code);
    if (existing?.nav > 0) {
      setConvertTarget(existing);
      setConvertResults([]);
      return;
    }
    const fetched = await fetchFundInfo(item.code).catch(() => null);
    if (fetched) {
      addFund(fetched);
      setConvertTarget(fetched);
    } else {
      setConvertTarget({ code: item.code, name: item.name, nav: 1 });
    }
    setConvertResults([]);
  };

  const handleConfirmConvert = () => {
    if (!convertTarget?.code) {
      onNotify?.(t('mp.noTarget'));
      return;
    }
    const sh = parseFloat(actionShares);
    if (!Number.isFinite(sh) || sh <= 0 || sh > availShares + 0.01) {
      onNotify?.(t('mp.invalidConvert', { shares: availShares.toFixed(2) }));
      return;
    }
    const safeShares = Math.min(availShares, sh);
    const toNav = Number(convertTarget.nav) > 0 ? Number(convertTarget.nav) : 1;
    const res = executeConvert({
      fromFundCode: fund.code,
      fromFundName: fund.name,
      toFundCode: convertTarget.code,
      toFundName: convertTarget.name,
      shares: safeShares,
      fromNav: nav,
      toNav,
      accountId: targetAccountId,
    });
    if (res) {
      onLedgerChanged?.(
        t('mp.doneConvert', { shares: safeShares.toFixed(2), name: convertTarget.name }),
        res.undoSnapshot
      );
      onClose?.();
    }
  };

  const sellSharesNum = parseFloat(actionShares) || 0;
  const sellPreview =
    sellSharesNum > 0 ? calcSellFee(Math.min(availShares, sellSharesNum), nav, currentHoldingDays) : null;

  return (
    <Sheet
      open={Boolean(open && fund)}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      title={t('mp.title', { account: accountName })}
      closeButton
      snapPoints={[0.92]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner modpos-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        {/* 顶部轻提示条 */}
        <div className="modpos-notice-bar">
          <Info size={13} strokeWidth={2.2} />
          <span>{t('mp.disclaimer')}</span>
        </div>

        {/* 基金身份条 + 金额/份额模式切换 */}
        <div className="modpos-fund-head">
          <div className="modpos-fund-meta">
            <div className="modpos-fund-name-row">
              <span className="modpos-fund-name">{fund.name}</span>
              <span className="modpos-fund-code num-tabular">{fund.code}</span>
            </div>
            <div className="modpos-fund-nav num-tabular">
              {t('mp.navLine', {
                  date: fund.navDate ? `(${fund.navDate.slice(5)})` : '',
                  nav: nav.toFixed(4),
                })}
              <span className={(fund.dailyChange || 0) >= 0 ? 'text-rise' : 'text-fall'}>
                {' '}
                {(fund.dailyChange || 0) >= 0 ? '+' : ''}
                {(fund.dailyChange || 0).toFixed(2)}%
              </span>
            </div>
          </div>

          <button
            type="button"
            className="modpos-mode-pill spring-press"
            onClick={handleToggleMode}
          >
            <ArrowLeftRight size={13} strokeWidth={2.2} />
            <span>{inputMode === 'amount' ? t('mp.switchToShares') : t('mp.switchToAmount')}</span>
          </button>
        </div>

        {/* iOS Inset Grouped 持仓校准表单 */}
        <div className="modpos-group-card">
          {inputMode === 'amount' ? (
            <>
              <label className="modpos-row">
                <span className="modpos-row-label">{t('mp.field.amount')}</span>
                <div className="modpos-row-field">
                  <span className="modpos-unit">¥</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    className="modpos-input num-tabular"
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="0.00"
                  />
                </div>
              </label>

              <label className="modpos-row">
                <span className="modpos-row-label">{t('portfolio.meta.totalPnl')}</span>
                <div className="modpos-row-field">
                  <span className="modpos-unit">¥</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    className="modpos-input num-tabular"
                    value={profitInput}
                    onChange={(e) => {
                      setProfitInput(e.target.value);
                      setDirty(true);
                    }}
                    {...{ placeholder: t('mp.placeholder.amount') }}
                  />
                </div>
              </label>
            </>
          ) : (
            <>
              <label className="modpos-row">
                <span className="modpos-row-label">{t('panel.shares')}</span>
                <div className="modpos-row-field">
                  <input
                    type="number"
                    inputMode="decimal"
                    className="modpos-input num-tabular"
                    value={sharesInput}
                    onChange={(e) => {
                      setSharesInput(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="0.00"
                  />
                  <span className="modpos-unit">{t('mp.unit.share')}</span>
                </div>
              </label>

              <label className="modpos-row">
                <span className="modpos-row-label">{t('mp.field.cost')}</span>
                <div className="modpos-row-field">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.0001"
                    className="modpos-input num-tabular"
                    value={costInput}
                    onChange={(e) => {
                      setCostInput(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="1.0000"
                  />
                </div>
              </label>
            </>
          )}

          <div className="modpos-row modpos-row-days">
            <label className="modpos-days-main">
              <span className="modpos-row-label">{t('trade.holdingDays')}</span>
              <div className="modpos-row-field">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  className="modpos-input num-tabular"
                  value={holdingDaysInput}
                  onChange={(e) => {
                    setHoldingDaysInput(e.target.value);
                    setDirty(true);
                  }}
                />
                <span className="modpos-unit">{t('mp.unit.day')}</span>
              </div>
            </label>
            <div className="modpos-days-hint">
              <span className={`modpos-fee-chip ${underSevenDays ? 'is-warn' : 'is-safe'}`}>
                {underSevenDays ? (
                  <>
                    <ShieldAlert size={11} />
                    <span>{t('mp.warn.short')}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={11} />
                    <span>{t('mp.warn.ok')}</span>
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        {dirty && (
          <button
            type="button"
            className="modpos-save-btn spring-press"
            onClick={handleSaveCalibration}
          >
            {t('mp.saveCalibration')}
          </button>
        )}

        {/* 2×2 快捷同步操作矩阵 */}
        <div className="modpos-action-grid">
          <button
            type="button"
            className={`modpos-action-tile tone-buy spring-press ${activeAction === 'buy' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveAction(activeAction === 'buy' ? null : 'buy');
              setActionAmount('1000');
            }}
          >
            <PlusCircle size={17} strokeWidth={2.1} />
            <span>{t('mp.tab.add')}</span>
          </button>

          <button
            type="button"
            className={`modpos-action-tile tone-sell spring-press ${activeAction === 'sell' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveAction(activeAction === 'sell' ? null : 'sell');
              setActionShares(availShares > 0 ? (availShares * 0.5).toFixed(2) : '');
            }}
          >
            <MinusCircle size={17} strokeWidth={2.1} />
            <span>{t('mp.tab.trim')}</span>
          </button>

          <button
            type="button"
            className="modpos-action-tile tone-dca spring-press"
            onClick={() => {
              onClose?.();
              onOpenDCA?.(fund, targetAccountId);
            }}
          >
            <CalendarClock size={17} strokeWidth={2.1} />
            <span>{t('mp.tab.dca')}</span>
          </button>

          <button
            type="button"
            className={`modpos-action-tile tone-convert spring-press ${activeAction === 'convert' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveAction(activeAction === 'convert' ? null : 'convert');
              setActionShares(availShares > 0 ? (availShares * 0.5).toFixed(2) : '');
            }}
          >
            <Repeat2 size={17} strokeWidth={2.1} />
            <span>{t('mp.tab.convert')}</span>
          </button>
        </div>

        {/* 内联展开面板：同步加仓 */}
        {activeAction === 'buy' && (
          <div className="modpos-inline-panel">
            <div className="modpos-inline-title">{t('mp.addTitle', { nav: nav.toFixed(4) })}</div>
            <div className="trade-input-wrapper">
              <span className="trade-currency">¥</span>
              <input
                type="number"
                inputMode="decimal"
                className="trade-input trade-input-bare num-tabular"
                value={actionAmount}
                onChange={(e) => setActionAmount(e.target.value)}
                {...{ placeholder: t('mp.placeholder.addAmount') }}
              />
            </div>
            <div className="quick-amounts">
              {QUICK_BUY_AMOUNTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={actionAmount === String(a) ? 'active' : ''}
                  onClick={() => setActionAmount(String(a))}
                >
                  ¥{a}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="trade-submit-btn btn-buy"
              onClick={handleQuickBuySubmit}
            >
              {t('mp.confirmAdd')}
            </button>
          </div>
        )}

        {/* 内联展开面板：同步减仓 */}
        {activeAction === 'sell' && (
          <div className="modpos-inline-panel">
            <div className="modpos-inline-title num-tabular">
              {t('mp.trimTitle', { shares: availShares.toFixed(2) })}
            </div>
            <div className="trade-input-wrapper">
              <input
                type="number"
                inputMode="decimal"
                className="trade-input trade-input-bare num-tabular"
                value={actionShares}
                onChange={(e) => setActionShares(e.target.value)}
                {...{ placeholder: t('mp.placeholder.trimShares') }}
              />
              <span className="input-suffix">{t('mp.unit.share')}</span>
            </div>
            <div className="quick-amounts">
              {QUICK_SELL_RATIOS.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => setActionShares((availShares * r.ratio).toFixed(2))}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {sellPreview && (
              <div className="modpos-preview-strip num-tabular">
                <span>{t('mp.estArrival', { amount: sellPreview.netAmount.toFixed(2) })}</span>
                <span className={sellPreview.feeRate >= 0.015 ? 'text-rise' : ''}>
                  {t('mp.redeemFee', { fee: sellPreview.fee.toFixed(2), rate: (sellPreview.feeRate * 100).toFixed(2) })}
                </span>
              </div>
            )}
            <button
              type="button"
              className="trade-submit-btn btn-sell"
              onClick={handleQuickSellSubmit}
            >
              {t('mp.confirmTrim')}
            </button>
          </div>
        )}

        {/* 内联展开面板：同步转换（原子转出旧基 + 净值转入新基） */}
        {activeAction === 'convert' && (
          <div className="modpos-inline-panel">
            <div className="modpos-inline-title">{t('mp.convertTitle')}</div>
            <div className="modpos-search-row">
              <div className="trade-input-wrapper" style={{ flex: 1 }}>
                <Search size={14} className="model-search-icon" />
                <input
                  type="text"
                  className="trade-input trade-input-bare"
                  value={convertQuery}
                  onChange={(e) => setConvertQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchConvertTarget()}
                  {...{ placeholder: t('mp.searchPlaceholder') }}
                />
              </div>
              <button
                type="button"
                className="modpos-search-btn"
                onClick={handleSearchConvertTarget}
                disabled={searchingConvert}
              >
                {searchingConvert ? '...' : t('mp.search')}
              </button>
            </div>

            {convertResults.length > 0 && (
              <div className="modpos-search-list">
                {convertResults.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    className="modpos-search-item"
                    onClick={() => handleSelectConvertTarget(item)}
                  >
                    <span className="modpos-search-name">{item.name}</span>
                    <span className="modpos-search-code num-tabular">{item.code}</span>
                  </button>
                ))}
              </div>
            )}

            {convertTarget && (
              <div className="modpos-target-pill">
                <span>{t('mp.convertTarget', { name: convertTarget.name, code: convertTarget.code })}</span>
                <span className="num-tabular">{t('mp.convertNav', { nav: (convertTarget.nav || 1).toFixed(4) })}</span>
              </div>
            )}

            <div className="trade-input-wrapper">
              <input
                type="number"
                inputMode="decimal"
                className="trade-input trade-input-bare num-tabular"
                value={actionShares}
                onChange={(e) => setActionShares(e.target.value)}
                placeholder={t('mp.outShares', { shares: availShares.toFixed(2) })}
              />
              <span className="input-suffix">{t('mp.unit.share')}</span>
            </div>
            <div className="quick-amounts">
              {QUICK_SELL_RATIOS.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => setActionShares((availShares * r.ratio).toFixed(2))}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="trade-submit-btn btn-buy"
              disabled={!convertTarget || !(parseFloat(actionShares) > 0)}
              onClick={handleConfirmConvert}
            >
              {t('mp.confirmConvert')}
            </button>
          </div>
        )}

        {/* 底部满宽 CTA：截图批量同步加减仓 */}
        <button
          type="button"
          className="modpos-batch-cta spring-press"
          onClick={() => {
            onClose?.();
            onOpenScreenshotSync?.(targetAccountId);
          }}
        >
          <ImagePlus size={16} strokeWidth={2.2} />
          <span>{t('mp.screenshot')}</span>
        </button>
      </div>
    </Sheet>
  );
}
