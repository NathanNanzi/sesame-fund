/**
 * PortfolioPanel - 基金详情内持仓与交易面板（Apple iOS 26 分组卡片，零英文占位、零 Emoji）
 */

import { useState, useEffect, useMemo } from 'react';
import {
  Wallet,
  Eye,
  EyeOff,
  TrendingUp,
  TrendingDown,
  Coins,
  ChevronDown,
  ChevronRight,
  Plus,
  Repeat,
} from 'lucide-react';
import useTradeStore from '../../store/useTradeStore';
import useAccountStore from '../../store/useAccountStore';
import TradeModal from './TradeModal';
import DCAConfigModal from './DCAConfigModal';
import TransactionHistory from './TransactionHistory';
import TiltPanel from '../ui/TiltPanel';
import RollingNumber from '../ui/RollingNumber';
import { calcAvgHoldingDays } from '../../utils/tradeEngine';

export default function PortfolioPanel({ fund, accountId = 'all', onOpenImport }) {
  const [showTradeModal, setShowTradeModal] = useState(false);
  const [showDCAModal, setShowDCAModal] = useState(false);
  const [tradeTab, setTradeTab] = useState('buy');
  const [yesterdayNav, setYesterdayNav] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [privacyMode, setPrivacyMode] = useState(
    () => localStorage.getItem('portfolio-privacy') === 'true'
  );

  const { getPosition, getDCAPlan, transactions } = useTradeStore();
  const accounts = useAccountStore((s) => s.accounts);

  const accountBadgeLabel = useMemo(() => {
    if (!accountId || accountId === 'all') return '全部账户';
    const found = accounts.find((a) => a.id === accountId);
    return found?.name || '持仓账户';
  }, [accounts, accountId]);

  useEffect(() => {
    if (fund?.nav && typeof fund.dailyChange === 'number') {
      const yesterday = fund.nav / (1 + fund.dailyChange / 100);
      setYesterdayNav(yesterday);
    }
  }, [fund?.nav, fund?.dailyChange]);

  useEffect(() => {
    localStorage.setItem('portfolio-privacy', privacyMode);
  }, [privacyMode]);

  const buyTxs = useMemo(() => {
    if (!fund?.code) return [];
    return transactions.filter(
      (tx) =>
        tx.fundCode === fund.code &&
        (accountId === 'all' || (tx.accountId || 'alipay') === accountId) &&
        tx.type === 'buy' &&
        tx.status === 'confirmed'
    );
  }, [transactions, fund?.code, accountId]);

  const avgHoldingDays = useMemo(() => calcAvgHoldingDays(buyTxs), [buyTxs]);

  if (!fund) return null;

  const position = getPosition(fund.code, fund.nav, yesterdayNav, null, accountId);
  const dcaPlan = getDCAPlan(fund.code, accountId);
  const hasPosition = position.totalShares > 0;

  const openBuy = () => {
    setTradeTab('buy');
    setShowTradeModal(true);
  };

  const openSell = () => {
    setTradeTab('sell');
    setShowTradeModal(true);
  };

  const formatValue = (val, prefix = '', suffix = '', isPnl = false, digits = 2) => {
    if (privacyMode) return '****';
    const num = Number(val) || 0;
    const absStr = Math.abs(num).toLocaleString('zh-CN', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    if (isPnl) {
      const sign = num > 0 ? '+' : num < 0 ? '-' : '';
      return `${sign}${prefix}${absStr}${suffix}`;
    }
    const neg = num < 0 ? '-' : '';
    return `${neg}${prefix}${absStr}${suffix}`;
  };

  return (
    <div className="portfolio-panel">
      {/* 面板标题与操作 */}
      <div className="portfolio-header">
        <h3 className="portfolio-title">
          <Wallet size={17} strokeWidth={2.1} className="panel-title-icon" aria-hidden="true" />
          <span>持仓与交易</span>
        </h3>
        <div className="portfolio-actions">
          {onOpenImport && (
            <button
              type="button"
              className="portfolio-action-btn btn-sync-small"
              onClick={() => onOpenImport('manual', fund)}
            >
              快捷同步
            </button>
          )}
          <button type="button" className="portfolio-action-btn btn-buy-small" onClick={openBuy}>
            买入
          </button>
          {hasPosition && (
            <button type="button" className="portfolio-action-btn btn-sell-small" onClick={openSell}>
              卖出
            </button>
          )}
        </div>
      </div>

      {hasPosition ? (
        <>
          {/* 1. 持仓市值卡（3D倾斜光影面板 + 机械码表滚动数字） */}
          <TiltPanel maxTilt={3.5} className="portfolio-hero-card">
            <div className="hero-card-header">
              <div className="hero-card-title-group">
                <span className="hero-card-label">当前持仓市值</span>
                <button
                  type="button"
                  className="privacy-toggle-btn spring-press"
                  onClick={() => setPrivacyMode(!privacyMode)}
                  aria-label={privacyMode ? '显示金额' : '隐藏金额'}
                >
                  {privacyMode ? <EyeOff size={15} strokeWidth={2} /> : <Eye size={15} strokeWidth={2} />}
                </button>
              </div>
              <span className="hero-card-brand">{accountBadgeLabel}</span>
            </div>

            <div className="hero-card-balance num-tabular">
              {privacyMode ? (
                '****'
              ) : (
                <RollingNumber value={formatValue(position.currentValue, '¥')} />
              )}
            </div>

            <div className="hero-card-grid num-tabular">
              <div className="hero-grid-item">
                <span className="grid-item-label">持有份额</span>
                <span className="grid-item-value">{formatValue(position.totalShares, '', ' 份')}</span>
              </div>
              <div className="hero-grid-item">
                <span className="grid-item-label">持有成本价</span>
                <span className="grid-item-value">{formatValue(position.costPrice, '¥', '', false, 4)}</span>
              </div>
              <div className="hero-grid-item align-right">
                <span className="grid-item-label">最新净值</span>
                <span className="grid-item-value">{(fund.nav || 0).toFixed(4)}</span>
              </div>
            </div>
          </TiltPanel>

          {/* 2. P&L 三栏核心指标 */}
          <div className="portfolio-stats-grid">
            <div className={`pnl-stat-card ${position.todayProfit >= 0 ? 'rise' : 'fall'}`}>
              <div className="pnl-stat-header">
                <span className="pnl-stat-label">
                  收益 ({fund.navDate ? fund.navDate.substring(5) : '今日'})
                </span>
                <span className="pnl-stat-icon" aria-hidden="true">
                  {position.todayProfit >= 0 ? (
                    <TrendingUp size={13} strokeWidth={2.2} />
                  ) : (
                    <TrendingDown size={13} strokeWidth={2.2} />
                  )}
                </span>
              </div>
              <span className="pnl-stat-value num-tabular">
                {formatValue(position.todayProfit, '¥', '', true)}
              </span>
            </div>

            <div className={`pnl-stat-card ${position.holdingProfit >= 0 ? 'rise' : 'fall'}`}>
              <div className="pnl-stat-header">
                <span className="pnl-stat-label">持有收益</span>
              </div>
              <span className="pnl-stat-value num-tabular">
                {formatValue(position.holdingProfit, '¥', '', true)}
              </span>
              <span className={`pnl-stat-sub num-tabular ${position.holdingProfit >= 0 ? 'text-rise' : 'text-fall'}`}>
                {formatValue(position.holdingProfitRate, '', '%', true)}
              </span>
            </div>

            <div className={`pnl-stat-card ${position.totalProfit >= 0 ? 'rise' : 'fall'}`}>
              <div className="pnl-stat-header">
                <span className="pnl-stat-label">累计收益</span>
                <span className="pnl-stat-icon" aria-hidden="true">
                  <Coins size={13} strokeWidth={2.1} />
                </span>
              </div>
              <span className="pnl-stat-value num-tabular">
                {formatValue(position.totalProfit, '¥', '', true)}
              </span>
            </div>
          </div>

          {/* 3. 资金账务 & 定投计划 */}
          <div className="portfolio-info-section">
            <div className="info-card info-financial">
              <h4 className="info-card-title">资金账务</h4>
              <div className="profile-kv-list">
                <div className="profile-kv-row">
                  <span className="info-label">总申购本金</span>
                  <span className="info-value num-tabular">{formatValue(position.totalInvested, '¥')}</span>
                </div>
                <div className="profile-kv-row">
                  <span className="info-label">已实现收益</span>
                  <span
                    className={`info-value num-tabular ${
                      position.realizedProfit >= 0 ? 'text-rise' : 'text-fall'
                    }`}
                  >
                    {formatValue(position.realizedProfit, '¥', '', true)}
                  </span>
                </div>
                <div className="profile-kv-row">
                  <span className="info-label">平均持有时间</span>
                  <span className="info-value num-tabular">
                    {privacyMode ? '****' : `${avgHoldingDays} 天`}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`info-card dca-info-card ${dcaPlan?.isActive ? 'active' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => setShowDCAModal(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setShowDCAModal(true);
              }}
            >
              <div className="dca-card-header">
                <div className="dca-title-left">
                  <Repeat size={15} strokeWidth={2} className="panel-title-icon" aria-hidden="true" />
                  <h4 className="info-card-title">定投计划</h4>
                </div>
                <span className={`dca-badge ${dcaPlan?.isActive ? 'active' : ''}`}>
                  {dcaPlan?.isActive ? '定投中' : '未开启'}
                </span>
              </div>
              {dcaPlan?.isActive ? (
                <div className="dca-details">
                  <div className="profile-kv-row">
                    <span className="info-label">定投金额</span>
                    <span className="info-value num-tabular">¥{dcaPlan.amount}</span>
                  </div>
                  <div className="profile-kv-row">
                    <span className="info-label">定投周期</span>
                    <span className="info-value">
                      {dcaPlan.frequency === 'weekly'
                        ? '每周'
                        : dcaPlan.frequency === 'biweekly'
                          ? '每两周'
                          : '每月'}
                      {dcaPlan.frequency === 'weekly' || dcaPlan.frequency === 'biweekly'
                        ? `（周${['日', '一', '二', '三', '四', '五', '六'][dcaPlan.dayOfWeek]}）`
                        : `（${dcaPlan.dayOfMonth}号）`}
                    </span>
                  </div>
                  <div className="dca-action-tip">
                    <span>点击修改定投设置</span>
                    <ChevronRight size={14} strokeWidth={2} />
                  </div>
                </div>
              ) : (
                <div className="dca-empty-card">
                  <p className="dca-empty-desc">设置定投计划，分批买入平滑持有成本</p>
                  <span className="dca-setup-link">
                    立即配置 <ChevronRight size={14} strokeWidth={2.2} />
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 4. 交易历史折叠面板 */}
          <div className="history-foldout-wrapper">
            <button
              type="button"
              className="toggle-history-btn"
              onClick={() => setShowHistory(!showHistory)}
            >
              <span>{showHistory ? '收起历史交易明细' : '展开历史交易明细'}</span>
              <ChevronDown
                size={15}
                strokeWidth={2.1}
                style={{
                  transform: showHistory ? 'rotate(180deg)' : 'none',
                  transition: 'transform 220ms var(--ease-apple)',
                }}
              />
            </button>
            {showHistory && <TransactionHistory fundCode={fund.code} accountId={accountId} />}
          </div>
        </>
      ) : (
        <div className="position-empty">
          <div className="apple-empty-icon">
            <Plus size={22} strokeWidth={2} />
          </div>
          <p className="empty-text">暂无该基金持仓记录</p>
          <p className="empty-sub">点击「买入」建仓，或点击「快捷同步」导入现有持仓</p>
          <button type="button" className="apple-primary-btn" onClick={openBuy}>
            立即买入
          </button>
        </div>
      )}

      <TradeModal
        open={showTradeModal}
        fund={fund}
        onClose={() => setShowTradeModal(false)}
        initialTab={tradeTab}
        defaultAccountId={accountId}
      />
      <DCAConfigModal
        open={showDCAModal}
        fund={fund}
        onClose={() => setShowDCAModal(false)}
        defaultAccountId={accountId}
      />
    </div>
  );
}
