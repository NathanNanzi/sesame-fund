/**
 * TradeModal - 买入/卖出交易弹窗
 * 支持买入（手动/定投）和卖出两个 Tab
 * 实时计算手续费、预估份额/到账金额
 */

import { useState, useMemo, useEffect } from 'react';
import { Sheet } from 'glisse';
import SegmentedControl from '../ui/SegmentedControl';
import { t, useI18n } from '../../i18n';
import useTradeStore from '../../store/useTradeStore';
import useAccountStore from '../../store/useAccountStore';
import {
  calcBuyFee,
  calcAvgHoldingDays,
  BUY_FEE_RATE,
  getSellFeeRate,
  calcNavDate,
} from '../../utils/tradeEngine';
import { fetchFundHistory } from '../../services/fundService';

export default function TradeModal({
  open = false,
  fund,
  onClose,
  initialTab = 'buy',
  defaultAccountId = 'alipay',
}) {
  // 订阅语言变化
  const { locale } = useI18n();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [buyAmount, setBuyAmount] = useState('');
  const [sellSharesInput, setSellSharesInput] = useState('');
  const [tradeAccountId, setTradeAccountId] = useState(
    defaultAccountId && defaultAccountId !== 'all' ? defaultAccountId : 'alipay'
  );

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab || 'buy');
    setTradeAccountId(
      defaultAccountId && defaultAccountId !== 'all' ? defaultAccountId : 'alipay'
    );
  }, [open, initialTab, defaultAccountId]);
  const [orderTime, setOrderTime] = useState(() => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  });
  const [historyData, setHistoryData] = useState([]);
  
  const { executeBuy, executeSell, getAvailableShares, getTransactionsForFund } = useTradeStore();
  const accounts = useAccountStore((s) => s.accounts);

  // 获取基金1年内的历史净值数据以支持历史交易补录
  useEffect(() => {
    if (!fund?.code) return;
    fetchFundHistory(fund.code, '1y').then((data) => {
      if (data) setHistoryData(data);
    });
  }, [fund?.code]);

  const availableShares = fund ? getAvailableShares(fund.code, null, tradeAccountId) : 0;

  // 解析并确定所选交易时间的实际确认净值 (T日净值)
  const resolvedNav = useMemo(() => {
    if (!fund?.nav) return 0;
    if (!orderTime) return fund.nav;

    const navDateStr = calcNavDate(new Date(orderTime).toISOString());
    const todayStr = new Date().toISOString().split('T')[0];

    // 如果 T 日是今天或未来，直接使用最新的实时净值
    if (navDateStr >= todayStr) {
      return fund.nav;
    }

    if (historyData.length === 0) return fund.nav;

    // 查找精确的交易日历史净值
    const match = historyData.find((item) => item.date === navDateStr);
    if (match) return match.nav;

    // 如果未找到（理论上 calcNavDate 会跳过周末），顺延匹配
    const nextMatch = historyData.find((item) => item.date >= navDateStr);
    if (nextMatch) return nextMatch.nav;

    return fund.nav;
  }, [orderTime, historyData, fund?.nav]);

  // === 买入计算 ===
  const buyPreview = useMemo(() => {
    const amount = parseFloat(buyAmount);
    if (!amount || amount <= 0 || !resolvedNav) return null;
    const { fee, netAmount } = calcBuyFee(amount);
    const shares = parseFloat((netAmount / resolvedNav).toFixed(2));
    return { amount, fee, netAmount, shares };
  }, [buyAmount, resolvedNav]);

  // === 卖出计算 ===
  const sellPreview = useMemo(() => {
    const shares = parseFloat(sellSharesInput);
    if (!fund?.code || !shares || shares <= 0 || shares > availableShares || !resolvedNav) return null;

    const buyTxs = getTransactionsForFund(fund.code, tradeAccountId).filter(
      (tx) => tx.type === 'buy' && tx.status === 'confirmed'
    );
    const holdingDays = calcAvgHoldingDays(buyTxs, new Date(orderTime));
    const feeRate = getSellFeeRate(holdingDays);
    const grossAmount = parseFloat((shares * resolvedNav).toFixed(2));
    const fee = parseFloat((grossAmount * feeRate).toFixed(2));
    const netAmount = parseFloat((grossAmount - fee).toFixed(2));

    return { shares, grossAmount, fee, netAmount, feeRate, holdingDays };
  }, [sellSharesInput, availableShares, resolvedNav, fund?.code, getTransactionsForFund, orderTime, tradeAccountId]);

  if (!fund) return null;

  const handleBuy = () => {
    if (!buyPreview || !resolvedNav) return;
    executeBuy({
      fundCode: fund.code,
      fundName: fund.name,
      amount: buyPreview.amount,
      nav: resolvedNav,
      method: 'manual',
      orderTime: new Date(orderTime).toISOString(),
      accountId: tradeAccountId,
    });
    setBuyAmount('');
    onClose();
  };

  const handleSell = () => {
    if (!sellPreview || !resolvedNav) return;
    executeSell({
      fundCode: fund.code,
      fundName: fund.name,
      shares: sellPreview.shares,
      nav: resolvedNav,
      orderTime: new Date(orderTime).toISOString(),
      accountId: tradeAccountId,
    });
    setSellSharesInput('');
    onClose();
  };

  const handleSellAll = () => {
    setSellSharesInput(availableShares.toString());
  };

  // 快捷金额按钮
  const quickAmounts = [100, 500, 1000, 5000, 10000];

  return (
    <Sheet
      open={Boolean(open && fund)}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      title={fund.name}
      closeButton
      snapPoints={[0.9]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        <p className="sheet-subtitle-note tabular-nums">
          {t('trade.fundCode', { code: fund.code })}
        </p>

        {/* Tab 切换 */}
        <div className="apple-sheet-segment-wrap">
          <SegmentedControl
            {...{ 'aria-label': t('trade.direction') }}
            size="sm"
            fullWidth
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'buy', label: t('tx.buy') },
              { value: 'sell', label: t('tx.sell') },
            ]}
          />
        </div>

        {/* 当前净值 / 历史确认日净值 */}
        <div className="trade-nav-info">
          <div className="trade-nav-row">
            <span className="nav-label">{t('nav.latest')}</span>
            <span className={`nav-value tabular-nums ${fund.dailyChange >= 0 ? 'text-rise' : 'text-fall'}`}>
              {fund.nav.toFixed(4)}
            </span>
            <span className={`nav-change tabular-nums ${fund.dailyChange >= 0 ? 'text-rise' : 'text-fall'}`}>
              {fund.dailyChange >= 0 ? '+' : ''}{fund.dailyChange.toFixed(2)}%
            </span>
          </div>
          {resolvedNav !== fund.nav && (
            <div className="historical-nav-badge tabular-nums">
              <span>{t('trade.costDayNav')}</span>
              <strong>¥{resolvedNav.toFixed(4)}</strong>
            </div>
          )}
        </div>

        {/* === 买入面板 === */}
        {activeTab === 'buy' && (
          <div className="trade-panel">
            <div className="trade-input-group">
              <label className="trade-label">{t('trade.account')}</label>
              <select
                className="settings-input"
                value={tradeAccountId}
                onChange={(e) => setTradeAccountId(e.target.value)}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="trade-input-group">
              <label className="trade-label">{t('trade.time')}</label>
              <div className="trade-input-wrapper">
                <input
                  type="datetime-local"
                  className="trade-input trade-input-bare"
                  value={orderTime}
                  onChange={(e) => setOrderTime(e.target.value)}
                />
              </div>
            </div>

            <div className="trade-input-group">
              <label className="trade-label">{t('trade.amountBuy')}</label>
              <div className="trade-input-wrapper">
                <span className="trade-currency">¥</span>
                <input
                  type="number"
                  className="trade-input trade-input-bare tabular-nums"
                  {...{ placeholder: t('trade.amountPlaceholder') }}
                  value={buyAmount}
                  onChange={(e) => setBuyAmount(e.target.value)}
                  min="10"
                  step="0.01"
                  autoFocus
                />
              </div>
            </div>

            {/* 快捷金额 */}
            <div className="quick-amounts">
              {quickAmounts.map((amt) => (
                <button
                  key={amt}
                  className={`quick-amount-btn ${buyAmount === String(amt) ? 'active' : ''}`}
                  onClick={() => setBuyAmount(String(amt))}
                >
                  ¥{compactAmount(amt, locale)}
                </button>
              ))}
            </div>

            {/* 买入预览 */}
            {buyPreview && (
              <div className="trade-preview">
                <div className="preview-row">
                  <span className="preview-label">{t('trade.feeRate')}</span>
                  <span className="preview-value">{(BUY_FEE_RATE * 100).toFixed(2)}%</span>
                </div>
                <div className="preview-row">
                  <span className="preview-label">{t('trade.fee')}</span>
                  <span className="preview-value text-warning">¥{buyPreview.fee.toFixed(2)}</span>
                </div>
                <div className="preview-row">
                  <span className="preview-label">{t('trade.netAmount')}</span>
                  <span className="preview-value">¥{buyPreview.netAmount.toFixed(2)}</span>
                </div>
                <div className="preview-row preview-row-highlight">
                  <span className="preview-label">{t('trade.estShares')}</span>
                  <span className="preview-value text-accent">{t('tx.shares', { shares: buyPreview.shares.toFixed(2) })}</span>
                </div>
              </div>
            )}

            {/* 提示 */}
            <p className="trade-tip">
              {t('trade.tPlusNote')}
            </p>

            <button
              className="trade-submit-btn btn-buy"
              disabled={!buyPreview || buyPreview.amount < 10}
              onClick={handleBuy}
            >
              {t('trade.confirmBuy')}
            </button>
          </div>
        )}

        {/* === 卖出面板 === */}
        {activeTab === 'sell' && (
          <div className="trade-panel">
            <div className="trade-available">
              <span>{t('trade.availableShares')}</span>
              <span className="available-shares">{t('tx.shares', { shares: availableShares.toFixed(2) })}</span>
            </div>

            {availableShares <= 0 ? (
              <div className="trade-empty">
                <span>{t('trade.noHolding')}</span>
              </div>
            ) : (
              <>
                <div className="trade-input-group">
                  <label className="trade-label">{t('trade.time')}</label>
                  <div className="trade-input-wrapper">
                    <input
                      type="datetime-local"
                      className="trade-input trade-input-bare"
                      value={orderTime}
                      onChange={(e) => setOrderTime(e.target.value)}
                    />
                  </div>
                </div>

                <div className="trade-input-group">
                  <label className="trade-label">{t('trade.sellShares')}</label>
                  <div className="trade-input-wrapper">
                    <input
                      type="number"
                      className="trade-input trade-input-bare tabular-nums"
                      {...{ placeholder: t('trade.sellPlaceholder') }}
                      value={sellSharesInput}
                      onChange={(e) => setSellSharesInput(e.target.value)}
                      max={availableShares}
                      min="0.01"
                      step="0.01"
                      autoFocus
                    />
                    <button type="button" className="sell-all-btn" onClick={handleSellAll}>
                      {t('trade.sellAll')}
                    </button>
                  </div>
                </div>

                {/* 卖出预览 */}
                {sellPreview && (
                  <div className="trade-preview">
                    <div className="preview-row">
                      <span className="preview-label">{t('trade.holdingDays')}</span>
                      <span className="preview-value">{t('trade.days', { count: sellPreview.holdingDays })}</span>
                    </div>
                    <div className="preview-row">
                      <span className="preview-label">{t('trade.redeemRate')}</span>
                      <span className="preview-value">
                        {(sellPreview.feeRate * 100).toFixed(2)}%
                        {sellPreview.holdingDays < 7 && (
                          <span className="fee-warning"> {t('trade.penaltyRate')}</span>
                        )}
                      </span>
                    </div>
                    <div className="preview-row">
                      <span className="preview-label">{t('trade.redeemFee')}</span>
                      <span className="preview-value text-warning">¥{sellPreview.fee.toFixed(2)}</span>
                    </div>
                    <div className="preview-row preview-row-highlight">
                      <span className="preview-label">{t('trade.estArrival')}</span>
                      <span className="preview-value text-accent">¥{sellPreview.netAmount.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {sellPreview && sellPreview.holdingDays < 7 && (
                  <p className="trade-tip trade-tip-warning">
                    {t('trade.shortTermWarn')}
                  </p>
                )}

                <button
                  className="trade-submit-btn btn-sell"
                  disabled={!sellPreview}
                  onClick={handleSell}
                >
                  {t('trade.confirmSell')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** 快捷金额短标签：中文「1万」、英文「10K」，交给 Intl 而不是手拼 */
function compactAmount(amount, locale) {
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
      amount
    );
  } catch {
    return String(amount);
  }
}
