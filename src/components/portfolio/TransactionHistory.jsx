/**
 * TransactionHistory - 交易历史时间线
 * 展示所有买入/卖出记录，含手续费、净值、方式标签
 */

import useTradeStore from '../../store/useTradeStore';
import useAccountStore from '../../store/useAccountStore';
import { t, useI18n } from '../../i18n';

export default function TransactionHistory({ fundCode, accountId = 'all' }) {
  // 订阅语言变化：切换语言时交易记录文案与日期格式同步刷新
  const { locale } = useI18n();
  const { getTransactionsForFund, removeTransaction } = useTradeStore();
  const accounts = useAccountStore((s) => s.accounts);
  const transactions = getTransactionsForFund(fundCode, accountId);

  const getAccName = (accId) => {
    const acc = accounts.find((a) => a.id === (accId || 'alipay'));
    return acc?.name || t('portfolio.account.alipay');
  };

  if (!fundCode || transactions.length === 0) {
    return (
      <div className="tx-history">
        <div className="tx-history-empty">
          <svg width="40" height="40" viewBox="0 0 40 40" fill="none" opacity="0.25">
            <rect x="5" y="8" width="30" height="24" rx="4" stroke="currentColor" strokeWidth="1.5" />
            <path d="M12 16H28M12 22H22M12 28H18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>{t('tx.empty')}</span>
        </div>
      </div>
    );
  }

  const handleDelete = (e, txId) => {
    e.stopPropagation();
    if (window.confirm(t('tx.confirmDelete'))) {
      removeTransaction(txId);
    }
  };

  return (
    <div className="tx-history">
      <div className="tx-history-list">
        {transactions.map((tx) => {
          const isBuy = tx.type === 'buy';
          const dateStr = new Date(tx.orderTime).toLocaleString(locale, {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });

          return (
            <div key={tx.id} className={`tx-item ${isBuy ? 'tx-buy' : 'tx-sell'}`}>
              <div className="tx-item-left">
                <div className={`tx-type-badge ${isBuy ? 'badge-buy' : 'badge-sell'}`}>
                  {isBuy ? t('tx.buy') : t('tx.sell')}
                </div>
                <div className="tx-item-info">
                  <div className="tx-item-main">
                    <span className="tx-amount">
                      {isBuy ? `¥${tx.amount.toFixed(2)}` : t('tx.shares', { shares: tx.shares.toFixed(2) })}
                    </span>
                    {tx.method === 'dca' && (
                      <span className="tx-method-tag">{t('tx.method.dca')}</span>
                    )}
                    {tx.method === 'sync' && (
                      <span className="tx-method-tag">{t('tx.method.sync')}</span>
                    )}
                    <span className="tx-method-tag">{getAccName(tx.accountId)}</span>
                  </div>
                  <div className="tx-item-detail">
                    <span>{t('tx.nav', { nav: tx.nav.toFixed(4) })}</span>
                    <span className="tx-dot">·</span>
                    <span>{isBuy
                      ? t('tx.shares', { shares: tx.shares.toFixed(2) })
                      : `¥${tx.netAmount.toFixed(2)}`}</span>
                    <span className="tx-dot">·</span>
                    <span className="tx-fee">{t('tx.fee', { fee: tx.fee.toFixed(2) })}</span>
                  </div>
                </div>
              </div>
              <div className="tx-item-right">
                <span className="tx-date">{dateStr}</span>
                <button
                  className="tx-delete-btn"
                  onClick={(e) => handleDelete(e, tx.id)}
                  {...{ title: t('tx.deleteTitle') }}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
