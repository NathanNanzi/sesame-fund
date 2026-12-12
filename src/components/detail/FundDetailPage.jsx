/**
 * FundDetailPage - 基金全屏深度详情页（Apple iOS 26 液态玻璃 + 完整内页精细化）
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { ChevronLeft, Star, RefreshCw } from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import ProgressiveBlur from '../ui/ProgressiveBlur';
import FundChart from '../chart/FundChart';
import PortfolioPanel from '../portfolio/PortfolioPanel';
import StrategyPanel from '../strategy/StrategyPanel';
import QuantSignalPanel from './QuantSignalPanel';
import FundThresholdCard from './FundThresholdCard';
import ProactiveBriefCard from '../advisor/ProactiveBriefCard';
import ModifyPositionModal from '../portfolio/ModifyPositionModal';
import DCAConfigModal from '../portfolio/DCAConfigModal';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useSettingsStore from '../../store/useSettingsStore';
import useProactiveStore from '../../store/useProactiveStore';
import { evaluateProactiveInsights } from '../../services/proactiveAgentEngine';
import { fetchFundProfile, fetchFundEstimation } from '../../services/fundProfileService';
import { fetchFundInfo } from '../../services/fundService';
import { isValidLiveEstimation } from '../../utils/marketHours';
import { t, useI18n } from '../../i18n';

const SUB_TABS = [
  { key: 'chart', labelKey: 'fd.tab.chart' },
  { key: 'holdings', labelKey: 'fd.tab.holdings' },
  { key: 'trade', labelKey: 'fd.tab.trade' },
  { key: 'profile', labelKey: 'fd.tab.profile' },
];

export default function FundDetailPage({
  fund: initialFund,
  onBack,
  onOpenImport,
  onOpenBatchTrade,
  onOpenSettings,
  onAskAdvisor,
  strategyRefreshKey = 0,
  onNotify,
  onLedgerChanged,
}) {
  // 订阅语言变化：切换语言时详情页文案即时刷新
  useI18n();
  const { accounts, selectedAccountId } = useAccountStore();
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const addFund = useFundStore((s) => s.addFund);
  const removeFund = useFundStore((s) => s.removeFund);
  const setEstimation = useFundStore((s) => s.setEstimation);
  const updateFundData = useFundStore((s) => s.updateFundData);

  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const getPosition = useTradeStore((s) => s.getPosition);
  const settings = useSettingsStore();
  const proactivePrefs = useProactiveStore();

  const [subTab, setSubTab] = useState('chart');
  const [liveFund, setLiveFund] = useState(initialFund);
  const [profile, setProfile] = useState(null);
  const [loadingEst, setLoadingEst] = useState(false);
  const [modifyOpen, setModifyOpen] = useState(false);
  const [dcaOpen, setDcaOpen] = useState(false);

  const storedFund = funds.find((f) => f.code === initialFund?.code);
  const fund = storedFund || liveFund || initialFund;
  const fundCode = fund?.code;
  const isWatchlisted = Boolean(storedFund);

  const loadDetailData = useCallback(
    async (force = false) => {
      if (!fundCode) return;
      setLoadingEst(true);

      const [freshInfo, prof] = await Promise.all([
        force || !fund?.nav || fund.nav <= 0
          ? fetchFundInfo(fundCode).catch(() => null)
          : Promise.resolve(null),
        fetchFundProfile(fundCode, force).catch(() => null),
      ]);

      const mergedNav = freshInfo?.nav || fund?.nav || 0;
      const mergedDate = freshInfo?.navDate || fund?.navDate || '';

      if (freshInfo) {
        setLiveFund((prev) => ({ ...(prev || {}), ...freshInfo }));
        if (storedFund) updateFundData(fundCode, freshInfo);
      }
      if (prof) setProfile(prof);

      const est = await fetchFundEstimation(fundCode, mergedNav, mergedDate, force).catch(
        () => null
      );
      if (est) {
        setEstimation(fundCode, est);
      }

      setLoadingEst(false);
    },
    [fundCode, fund?.nav, fund?.navDate, storedFund, updateFundData, setEstimation]
  );

  useEffect(() => {
    setLiveFund(initialFund);
    setProfile(null);
    loadDetailData(false);
  }, [initialFund?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const estimation = fundCode ? estimations[fundCode] : null;

  const position = useMemo(() => {
    if (!fund?.code) return null;
    return getPosition(fund.code, fund.nav || 0, 0, null, selectedAccountId);
  }, [fund?.code, fund?.nav, fund?.navDate, transactions, selectedAccountId, getPosition]);

  const costPrice = position?.costPrice || 0;
  const hasPosition = (position?.totalShares || 0) > 0;

  const fundInsight = useMemo(() => {
    if (!fund?.code) return null;
    const list = evaluateProactiveInsights({
      funds,
      estimations,
      transactions,
      dcaPlans,
      pendingOrders,
      historicalPnl,
      accounts,
      selectedAccountId,
      settings,
      quantSignalsByFund: proactivePrefs.quantSignalsByFund,
      proactivePrefs,
      scopeFundCode: fund.code,
    });
    return list[0] || null;
  }, [
    accounts,
    dcaPlans,
    estimations,
    fund?.code,
    funds,
    historicalPnl,
    pendingOrders,
    proactivePrefs,
    selectedAccountId,
    settings,
    transactions,
  ]);

  if (!fund) return null;

  const handleToggleWatchlist = () => {
    if (isWatchlisted) {
      removeFund(fund.code);
      onNotify?.(t('fd.notify.unwatchlisted', { name: fund.name }));
    } else {
      addFund(fund);
      onNotify?.(t('fd.notify.watchlisted', { name: fund.name }));
    }
  };

  const hasEst = isValidLiveEstimation(estimation, fund?.navDate || '');

  return (
    <div className="detail-page">
      {/* 顶部浮动液态玻璃返回栏 */}
      <div className="subpage-topbar-wrap">
        <GlassSurface pill lens={false} className="subpage-topbar-glass fund-detail-topbar-glass">
          <button type="button" className="subpage-back-btn" onClick={onBack} {...{ 'aria-label': t('fd.back') }}>
            <ChevronLeft size={21} strokeWidth={2.2} />
          </button>

          <div className="detail-topbar-title">
            <div className="detail-topbar-name-row">
              <h2 className="detail-topbar-name">{fund.name}</h2>
              {fund.type && <span className="detail-fund-type">{fund.type}</span>}
            </div>
            <span className="detail-fund-code num-tabular">{fund.code}</span>
          </div>

          <div className="detail-topbar-actions">
            <button
              type="button"
              className={`detail-star-btn ${isWatchlisted ? 'active' : ''}`}
              onClick={handleToggleWatchlist}
              {...{ 'aria-label': isWatchlisted ? t('fd.watchOff') : t('fd.watchOn') }}
            >
              <Star
                size={16}
                strokeWidth={2}
                fill={isWatchlisted ? 'currentColor' : 'none'}
              />
            </button>
            <button
              type="button"
              className="header-import-btn"
              onClick={() => {
                if (hasPosition) {
                  setModifyOpen(true);
                } else {
                  onOpenImport?.('manual', fund);
                }
              }}
            >
              {hasPosition ? t('fd.editPosition') : t('fd.addPosition')}
            </button>
          </div>
        </GlassSurface>
      </div>

      <ProgressiveBlur position="top" className="pb-subpage" />
      <div className="subpage-scroll-area">
        <div className="detail-page-scroll-inner">
          {/* 官方净值 + 盘中重仓估算卡 */}
        <section className="detail-valuation-card">
          <div className="valuation-split">
            <div className="valuation-col">
              <span className="valuation-label">
                {t('fd.navLine', { date: fund.navDate ? `(${fund.navDate.slice(5)})` : '' })}
              </span>
              <div className="valuation-main-row num-tabular">
                <span className={`valuation-num ${(fund.dailyChange || 0) >= 0 ? 'text-rise' : 'text-fall'}`}>
                  {(fund.nav || 0).toFixed(4)}
                </span>
                <span className={`valuation-pct ${(fund.dailyChange || 0) >= 0 ? 'text-rise' : 'text-fall'}`}>
                  {(fund.dailyChange || 0) >= 0 ? '+' : ''}
                  {(fund.dailyChange || 0).toFixed(2)}%
                </span>
              </div>
            </div>

            <div className="valuation-divider" />

            <div className="valuation-col">
              <div className="valuation-label-row">
                <span className="valuation-label">{t('fd.valuationLabel')}</span>
                <button
                  type="button"
                  className="inline-refresh-link"
                  onClick={() => loadDetailData(true)}
                  disabled={loadingEst}
                >
                  <RefreshCw size={12} strokeWidth={2.2} className={loadingEst ? 'apple-spin' : ''} />
                  <span>{loadingEst ? t('fd.calculating') : t('fd.refresh')}</span>
                </button>
              </div>

              {estimation?.marketClosed ? (
                <div className="valuation-main-row">
                  <span className="est-tag tag-nav">{t('fd.marketClosed')}</span>
                </div>
              ) : estimation?.isOfficialUpdated ? (
                <div className="valuation-main-row">
                  <span className="est-tag tag-nav">{t('fd.navUpdated')}</span>
                </div>
              ) : hasEst ? (
                <div className="valuation-main-row num-tabular">
                  <span className={`valuation-num ${estimation.estChangePercent >= 0 ? 'text-rise' : 'text-fall'}`}>
                    {estimation.estNav ? estimation.estNav.toFixed(4) : '--'}
                  </span>
                  <span className={`valuation-pct ${estimation.estChangePercent >= 0 ? 'text-rise' : 'text-fall'}`}>
                    {estimation.estChangePercent >= 0 ? '+' : ''}
                    {estimation.estChangePercent.toFixed(2)}%
                  </span>
                </div>
              ) : (
                <div className="valuation-main-row">
                  <span className="valuation-empty-hint">
                    {loadingEst ? t('fd.estimating') : t('fd.noEquity')}
                  </span>
                </div>
              )}
            </div>
          </div>

          {hasPosition && (
            <div className="valuation-holding-strip num-tabular">
              <div className="holding-strip-cell">
                <span className="strip-k">{t('fd.strip.value')}</span>
                <span className="strip-v">¥{position.currentValue.toFixed(2)}</span>
              </div>
              <div className="holding-strip-cell">
                <span className="strip-k">{t('fd.strip.cost')}</span>
                <span className="strip-v">{costPrice.toFixed(4)}</span>
              </div>
              <div className="holding-strip-cell align-right">
                <span className="strip-k">{t('fd.strip.pnl')}</span>
                <span className={`strip-v ${position.holdingProfit >= 0 ? 'text-rise' : 'text-fall'}`}>
                  {position.holdingProfit >= 0 ? '+' : ''}¥{position.holdingProfit.toFixed(2)} (
                  {position.holdingProfitRate >= 0 ? '+' : ''}
                  {position.holdingProfitRate.toFixed(2)}%)
                </span>
              </div>
            </div>
          )}
        </section>

        {/* 单基情境化主动提醒（量化买卖信号 / 止盈止损 / 7天免罚金窗口） */}
        {fundInsight && (
          <div className="detail-proactive-slot">
            <ProactiveBriefCard
              compact
              insight={fundInsight}
              onAction={(action) => {
                proactivePrefs.recordAccepted();
                if (action.type === 'ask_advisor' && action.prompt) {
                  onBack?.();
                  onAskAdvisor?.({ prompt: action.prompt });
                } else if (action.type === 'open_fund') {
                  setModifyOpen(true);
                }
              }}
              onSnooze={(key) => {
                proactivePrefs.snoozeTrigger(key, 24);
                onNotify?.(t('fd.notify.snoozed'));
              }}
              onMuteCategory={(cat) => {
                proactivePrefs.muteCategory(cat);
                onNotify?.(t('fd.notify.muted'));
              }}
            />
          </div>
        )}

        {/* 4 子 Tab 栏 */}
        <div className="detail-subtabs">
          {SUB_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`detail-subtab-btn ${subTab === t.key ? 'active' : ''}`}
              onClick={() => setSubTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* 子 Tab 内容 */}
        {subTab === 'chart' && (
          <div className="detail-subtab-body">
            <FundChart
              fundCode={fund.code}
              fundName={fund.name}
              costPrice={costPrice}
              navDate={fund.navDate}
              profile={profile}
              holdings={estimation?.holdings || null}
              stockRatio={estimation?.stockRatio ?? profile?.assetAllocation?.stock ?? null}
              targetChangePct={
                !estimation?.isOfficialUpdated &&
                hasEst &&
                typeof estimation?.estChangePercent === 'number' &&
                Number.isFinite(estimation.estChangePercent)
                  ? estimation.estChangePercent
                  : typeof fund.dailyChange === 'number' && Number.isFinite(fund.dailyChange)
                    ? fund.dailyChange
                    : null
              }
              accountId={selectedAccountId}
            />
          </div>
        )}

        {subTab === 'holdings' && (
          <div className="detail-subtab-body">
            <div className="holdings-panel-card">
              <div className="holding-toolbar">
                <div>
                  <h4 className="info-card-title">{t('fd.holdings.title')}</h4>
                  <span className="holdings-meta-sub">
                    {estimation?.quarterLabel || t('fd.holdings.latest')}{' '}
                    {estimation?.reportDate ? `(${estimation.reportDate})` : ''}
                    {estimation?.stockRatio !== null && estimation?.stockRatio !== undefined
                      ? t('fd.holdings.stockRatio', { pct: estimation.stockRatio.toFixed(1) })
                      : ''}
                  </span>
                </div>
                {estimation?.top10Ratio > 0 && (
                  <span className="est-tag tag-est num-tabular">
                    {t('fd.holdings.top10', { pct: estimation.top10Ratio.toFixed(1) })}
                  </span>
                )}
              </div>

              {loadingEst && !estimation?.holdings?.length ? (
                <div className="chart-loading" style={{ height: 120 }}>
                  <div className="loading-spinner" />
                  <span>{t('fd.holdings.loading')}</span>
                </div>
              ) : estimation?.holdings && estimation.holdings.length > 0 ? (
                <>
                  <div className="holdings-table-head">
                    <span>{t('fd.col.stock')}</span>
                    <span className="align-right">{t('fd.col.weight')}</span>
                    <span className="align-right">{t('fd.col.change')}</span>
                    <span className="align-right">{t('fd.col.contribution')}</span>
                  </div>
                  <div className="holdings-table-list">
                    {estimation.holdings.map((h) => (
                      <div key={`${h.code}-${h.name}`} className="holdings-table-row">
                        <div className="holding-stock-info">
                          <span className="holding-stock-name">{h.name}</span>
                          <span className="holding-stock-code num-tabular">
                            {h.code} {h.price !== null ? `· ${h.price.toFixed(2)}` : ''}
                          </span>
                        </div>
                        <span className="holding-stock-ratio num-tabular">{h.ratio.toFixed(2)}%</span>
                        <span
                          className={`holding-stock-chg num-tabular ${
                            h.changePercent === null
                              ? 'text-muted'
                              : h.changePercent >= 0
                                ? 'text-rise'
                                : 'text-fall'
                          }`}
                        >
                          {h.changePercent === null
                            ? '--'
                            : `${h.changePercent >= 0 ? '+' : ''}${h.changePercent.toFixed(2)}%`}
                        </span>
                        <span
                          className={`holding-stock-contrib num-tabular ${
                            h.contribution === null
                              ? 'text-muted'
                              : h.contribution >= 0
                                ? 'text-rise'
                                : 'text-fall'
                          }`}
                        >
                          {h.contribution === null
                            ? '--'
                            : `${h.contribution >= 0 ? '+' : ''}${h.contribution.toFixed(2)}%`}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="detail-footnote">
                    {t('fd.holdings.disclaimer')}
                  </p>
                </>
              ) : (
                <div className="card-empty">
                  {t('fd.holdings.empty')}
                </div>
              )}
            </div>
          </div>
        )}

        {subTab === 'trade' && (
          <div className="detail-subtab-body detail-stack-body">
            <FundThresholdCard
              fundCode={fund.code}
              fundName={fund.name}
              onNotify={onNotify}
            />
            <QuantSignalPanel
              fund={fund}
              estimation={estimation}
              position={position}
              accountId={selectedAccountId}
            />
            <PortfolioPanel
              fund={fund}
              accountId={selectedAccountId}
              onOpenImport={onOpenImport}
            />
            <StrategyPanel
              fund={fund}
              position={position}
              transactions={transactions}
              onOpenSettings={() => onOpenSettings?.('ai')}
              refreshTrigger={strategyRefreshKey}
            />
          </div>
        )}

        {subTab === 'profile' && (
          <div className="detail-subtab-body detail-stack-body">
            {/* 资产配置 */}
            <div className="holdings-panel-card">
              <div className="holding-toolbar">
                <h4 className="info-card-title">{t('fd.alloc.title')}</h4>
                {profile?.assetAllocation?.date && (
                  <span className="holdings-meta-sub num-tabular">{t('fd.alloc.asOf', { date: profile.assetAllocation.date })}</span>
                )}
              </div>
              {profile?.assetAllocation ? (
                <>
                  <div className="alloc-stacked-bar">
                    {profile.assetAllocation.stock > 0 && (
                      <div
                        className="alloc-seg seg-stock"
                        style={{ width: `${Math.min(100, profile.assetAllocation.stock)}%` }}
                      />
                    )}
                    {profile.assetAllocation.bond > 0 && (
                      <div
                        className="alloc-seg seg-bond"
                        style={{ width: `${Math.min(100, profile.assetAllocation.bond)}%` }}
                      />
                    )}
                    {profile.assetAllocation.cash > 0 && (
                      <div
                        className="alloc-seg seg-cash"
                        style={{ width: `${Math.min(100, profile.assetAllocation.cash)}%` }}
                      />
                    )}
                  </div>
                  <div className="alloc-legend-row num-tabular">
                    <span className="alloc-legend-item">
                      <span className="legend-dot seg-stock" />
                      {t('fd.alloc.stock', { pct: profile.assetAllocation.stock.toFixed(2) })}
                    </span>
                    <span className="alloc-legend-item">
                      <span className="legend-dot seg-bond" />
                      {t('fd.alloc.bond', { pct: profile.assetAllocation.bond.toFixed(2) })}
                    </span>
                    <span className="alloc-legend-item">
                      <span className="legend-dot seg-cash" />
                      {t('fd.alloc.cash', { pct: profile.assetAllocation.cash.toFixed(2) })}
                    </span>
                  </div>
                </>
              ) : (
                <div className="card-empty">{t('fd.alloc.empty')}</div>
              )}
            </div>

            {/* 基金经理 */}
            <div className="holdings-panel-card">
              <h4 className="info-card-title">{t('fd.manager.title')}</h4>
              {profile?.managers && profile.managers.length > 0 ? (
                <div className="managers-list">
                  {profile.managers.map((m) => (
                    <div key={m.name} className="manager-card">
                      <div className="manager-header">
                        <div className="manager-avatar">{m.name.slice(0, 1)}</div>
                        <div className="manager-meta-col">
                          <div className="manager-name-row">
                            <span className="manager-name">{m.name}</span>
                            {m.star > 0 && (
                              <span className="manager-stars" {...{ 'aria-label': t('fd.manager.starsAria', { count: m.star }) }}>
                                {'★'.repeat(Math.min(5, m.star))}
                              </span>
                            )}
                          </div>
                          <span className="holdings-meta-sub num-tabular">
                            {t('fd.manager.tenure', { since: m.workTime || '--', size: m.fundSize || '--' })}
                          </span>
                        </div>
                        {m.powerAvg && (
                          <div className="manager-score-pill num-tabular">{t('fd.manager.score', { score: m.powerAvg })}</div>
                        )}
                      </div>

                      {m.powerCategories?.length > 0 && (
                        <div className="manager-powers">
                          {m.powerCategories.map((cat, idx) => {
                            const val = Number(m.powerData[idx]) || 0;
                            return (
                              <div key={cat} className="manager-power-row">
                                <span className="power-cat">{cat}</span>
                                <div className="power-track">
                                  <div className="power-fill" style={{ width: `${Math.min(100, val)}%` }} />
                                </div>
                                <span className="power-val num-tabular">{val.toFixed(0)}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="card-empty">{t('fd.manager.empty')}</div>
              )}
            </div>

            {/* 规模变化与费率 */}
            <div className="holdings-panel-card">
              <h4 className="info-card-title">{t('fd.fee.title')}</h4>
              <div className="profile-kv-list">
                <div className="profile-kv-row">
                  <span className="info-label">{t('fd.fee.subRate')}</span>
                  <span className="info-value num-tabular">
                    {profile?.rate ? `${profile.rate}%` : '--'}
                    {profile?.sourceRate ? t('fd.fee.origRate', { rate: profile.sourceRate }) : ''}
                  </span>
                </div>
                <div className="profile-kv-row">
                  <span className="info-label">{t('fd.fee.minAmount')}</span>
                  <span className="info-value num-tabular">
                    {profile?.minPurchase ? `¥${profile.minPurchase}` : '--'}
                  </span>
                </div>
                <div className="profile-kv-row">
                  <span className="info-label">{t('fd.fee.company')}</span>
                  <span className="info-value">{fund.company || '--'}</span>
                </div>
              </div>

              {profile?.scaleHistory && profile.scaleHistory.length > 0 && (
                <div className="scale-list">
                  <div className="scale-list-heading">{t('fd.scale.history')}</div>
                  {profile.scaleHistory.slice(-4).reverse().map((s) => (
                    <div key={s.date} className="scale-row num-tabular">
                      <span className="scale-date">{s.date}</span>
                      <span className="scale-amount">{t('fd.scale.amount', { value: s.scale.toFixed(2) })}</span>
                      <span
                        className={`scale-mom ${
                          s.mom.startsWith('-') ? 'text-fall' : 'text-rise'
                        }`}
                      >
                        {t('fd.scale.mom', { value: s.mom || '--' })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      {/* 已持仓基金「修改持仓」苹果液态玻璃抽屉 */}
      <ModifyPositionModal
        open={modifyOpen}
        fund={fund}
        accountId={selectedAccountId}
        onClose={() => setModifyOpen(false)}
        onOpenDCA={() => setDcaOpen(true)}
        onOpenScreenshotSync={(accId) => onOpenBatchTrade?.([], accId, 'ocr')}
        onNotify={onNotify}
        onLedgerChanged={onLedgerChanged}
      />

      <DCAConfigModal
        open={dcaOpen}
        fund={fund}
        defaultAccountId={selectedAccountId}
        onClose={() => setDcaOpen(false)}
        onSaved={(msg) => onNotify?.(msg)}
      />
    </div>
  );
}
