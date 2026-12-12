/**
 * PortfolioHomeView — Tab 1: 苹果「股市」美学融合 3A 实用持仓（1A + 2A + 3A）
 * - 默认「趋势视图」：无框通栏列表（基金名+金额 | 迷你走势线 Sparkline | 持有收益 + 实色当日涨跌胶囊）
 * - 一键切换「多周期表」：冻结左列 + 横滑 3A 指标（当日涨幅 / 持有收益 / 近1年 / 近1周 / 近1月 / 今年 / 近3年）
 */

import { useState, useMemo, useEffect, useCallback, useRef, memo } from 'react';
import {
  Eye,
  EyeOff,
  Plus,
  Camera,
  Layers,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  BriefcaseBusiness,
  Compass,
  SlidersHorizontal,
  CalendarClock,
  Check,
  X,
} from 'lucide-react';
import SegmentedControl from '../ui/SegmentedControl';
import Sparkline from '../ui/Sparkline';
import SwipeableRow from '../ui/SwipeableRow';
import TiltPanel from '../ui/TiltPanel';
import RollingNumber from '../ui/RollingNumber';
import { hapticSelection, hapticLight, hapticSuccess } from '../../utils/haptics';
import AccountManageSheet from './AccountManageSheet';
import ProactiveBriefCard from '../advisor/ProactiveBriefCard';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useSettingsStore from '../../store/useSettingsStore';
import { t, useI18n } from '../../i18n';
import useProactiveStore from '../../store/useProactiveStore';
import { evaluateProactiveInsights } from '../../services/proactiveAgentEngine';
import { batchFetchFundMultiPeriods } from '../../services/marketDataService';
import {
  getCachedFundSparklines,
  batchFetchFundSparklines,
  subscribeFundSparklines,
  alignIntradaySparkline,
} from '../../services/sparklineService';
import {
  computeHoldingRow,
  summarizePortfolio,
  sortHoldingRows,
  formatSignedPct,
  formatSignedMoney,
  formatMoney,
} from '../../utils/portfolioMetrics';

// 趋势视图排序只保留与「左（仓位）·中（分时）·右（当日收益/涨幅）」严格一一对应的 3 项
const TREND_SORT_OPTIONS = [
  { key: 'weightPct', labelKey: 'portfolio.metric.weight' },
  { key: 'estChange', labelKey: 'portfolio.metric.estChange' },
  { key: 'todayProfit', labelKey: 'portfolio.metric.todayProfit' },
];

const METRIC_COLUMNS = [
  { key: 'estChange', labelKey: 'portfolio.metric.estChange' },
  { key: 'profit', labelKey: 'portfolio.metric.profit' },
  { key: 'y1', labelKey: 'portfolio.metric.y1' },
  { key: 'w1', labelKey: 'portfolio.metric.w1' },
  { key: 'm1', labelKey: 'portfolio.metric.m1' },
  { key: 'ytd', labelKey: 'portfolio.metric.ytd' },
  { key: 'y3', labelKey: 'portfolio.metric.y3' },
];

function toneOf(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num === 0) return 'flat';
  return num > 0 ? 'rise' : 'fall';
}

function PortfolioHomeView({
  onSelectFund,
  onOpenImport,
  onOpenBatchTrade,
  onOpenProfitAnalysis,
  onOpenHistoricalPnl,
  onAskAdvisor,
  onGoWatchlist,
  onNotify,
  onLedgerChanged,
}) {
  // 订阅语言变化：切换语言时持仓主屏文案即时刷新
  useI18n();
  const { accounts, selectedAccountId, selectAccount, setAccountRole } = useAccountStore();
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const confirmPendingOrder = useTradeStore((s) => s.confirmPendingOrder);
  const dismissPendingOrder = useTradeStore((s) => s.dismissPendingOrder);
  const removeHolding = useTradeStore((s) => s.removeHolding);
  const getPosition = useTradeStore((s) => s.getPosition);
  const getHeldFundsMeta = useTradeStore((s) => s.getHeldFundsMeta);
  const settings = useSettingsStore();
  const proactivePrefs = useProactiveStore();

  const activePendingOrders = useMemo(
    () =>
      (pendingOrders || []).filter(
        (o) =>
          o.status === 'pending' &&
          (selectedAccountId === 'all' || (o.accountId || 'alipay') === selectedAccountId)
      ),
    [pendingOrders, selectedAccountId]
  );

  const [privacyMode, setPrivacyMode] = useState(() => {
    const saved = localStorage.getItem('portfolio-privacy');
    if (saved === 'true' || saved === 'false') return saved === 'true';
    return Boolean(settings.privacyModeDefault);
  });
  const prevPrivacyDefaultRef = useRef(Boolean(settings.privacyModeDefault));

  useEffect(() => {
    const nextDefault = Boolean(settings.privacyModeDefault);
    if (prevPrivacyDefaultRef.current !== nextDefault) {
      prevPrivacyDefaultRef.current = nextDefault;
      setPrivacyMode(nextDefault);
    }
  }, [settings.privacyModeDefault]);
  // 'stocks' = 1A trend list view, 'matrix' = 3A multi-period table
  const [viewMode, setViewMode] = useState('stocks');
  const [sortKey, setSortKey] = useState('weightPct');
  const [sortDir, setSortDir] = useState('desc');
  const [manageOpen, setManageOpen] = useState(false);
  const [openSwipeCode, setOpenSwipeCode] = useState(null);
  const [periodMap, setPeriodMap] = useState({});
  const [sparkMap, setSparkMap] = useState(() => getCachedFundSparklines());

  const handleCloseAllSwipes = useCallback(() => {
    setOpenSwipeCode(null);
  }, []);

  useEffect(() => {
    setOpenSwipeCode(null);
  }, [selectedAccountId, sortKey, sortDir, viewMode]);

  useEffect(() => {
    if (!openSwipeCode) return undefined;
    const onScroll = () => setOpenSwipeCode(null);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [openSwipeCode]);

  useEffect(() => {
    localStorage.setItem('portfolio-privacy', String(privacyMode));
  }, [privacyMode]);

  const fundMap = useMemo(() => {
    const map = new Map();
    funds.forEach((f) => map.set(f.code, f));
    return map;
  }, [funds]);

  const accountMap = useMemo(() => {
    const map = new Map();
    accounts.forEach((a) => map.set(a.id, a));
    return map;
  }, [accounts]);

  const heldMetas = useMemo(
    () => getHeldFundsMeta(selectedAccountId),
    [transactions, selectedAccountId, getHeldFundsMeta]
  );

  const heldCodesKey = useMemo(
    () => heldMetas.map((m) => m.fundCode).sort().join(','),
    [heldMetas]
  );

  useEffect(() => {
    return subscribeFundSparklines((patch) => {
      if (patch) setSparkMap((prev) => ({ ...prev, ...patch }));
    });
  }, []);

  // 并行加载多周期业绩 + 迷你走势线（均带按日缓存，切回 0ms 瞬现）
  useEffect(() => {
    if (!heldCodesKey) return;
    let alive = true;
    const codes = heldCodesKey.split(',').filter(Boolean);

    batchFetchFundMultiPeriods(codes).then((res) => {
      if (alive && res && Object.keys(res).length > 0) {
        setPeriodMap((prev) => ({ ...prev, ...res }));
      }
    });

    batchFetchFundSparklines(codes, {
      onChunk: (chunk) => {
        if (alive && chunk) setSparkMap((prev) => ({ ...prev, ...chunk }));
      },
    }).then((res) => {
      if (alive && res) {
        setSparkMap((prev) => ({ ...prev, ...res }));
      }
    });

    return () => {
      alive = false;
    };
  }, [heldCodesKey]);

  const holdingRows = useMemo(() => {
    const rawRows = [];
    for (const meta of heldMetas) {
      const f = fundMap.get(meta.fundCode) || {
        code: meta.fundCode,
        name: meta.fundName || t('portfolio.fundFallbackName', { code: meta.fundCode }),
        nav: 1,
        dailyChange: 0,
        navDate: '',
      };

      const est = estimations[meta.fundCode];
      const latestNav = f.nav || 0;
      const yesterdayNav =
        latestNav > 0 && typeof f.dailyChange === 'number'
          ? latestNav / (1 + f.dailyChange / 100)
          : latestNav;

      const pos = getPosition(meta.fundCode, latestNav, yesterdayNav, null, selectedAccountId);
      const accountLabels = meta.accounts.map((id) => accountMap.get(id)?.name || t('portfolio.account.alipay'));

      const row = computeHoldingRow({
        meta,
        fund: f,
        estimation: est,
        position: pos,
        periodReturns: periodMap[meta.fundCode] || null,
        accountLabels,
      });
      if (row) rawRows.push(row);
    }

    const totalVal = rawRows.reduce((sum, r) => sum + (Number(r.currentValue) || 0), 0);
    const enriched = rawRows.map((r) => ({
      ...r,
      weightPct: totalVal > 0 ? Number(((r.currentValue / totalVal) * 100).toFixed(2)) : 0,
    }));

    return sortHoldingRows(enriched, sortKey, sortDir);
  }, [
    heldMetas,
    fundMap,
    estimations,
    selectedAccountId,
    accountMap,
    periodMap,
    sortKey,
    sortDir,
    getPosition,
  ]);

  const summary = useMemo(() => summarizePortfolio(holdingRows), [holdingRows]);

  // 零 Token 消耗本地规则引擎：首页同屏最多展示 1 条最高优主动建议卡
  const topInsight = useMemo(() => {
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
    });
    return list[0] || null;
  }, [
    accounts,
    dcaPlans,
    estimations,
    funds,
    historicalPnl,
    pendingOrders,
    proactivePrefs,
    selectedAccountId,
    settings,
    transactions,
  ]);

  const handleProactiveAction = useCallback(
    (action, insight) => {
      proactivePrefs.recordAccepted();
      if (action.type === 'open_import_ocr') {
        onOpenImport?.('ocr');
        return;
      }
      if (action.type === 'open_historical_pnl') {
        onOpenHistoricalPnl?.(selectedAccountId);
        return;
      }
      if (action.type === 'open_fund' && action.fundCode) {
        const f = fundMap.get(action.fundCode) || { code: action.fundCode, name: insight?.fundName || action.fundCode };
        onSelectFund?.(f);
        return;
      }
      if (action.type === 'ask_advisor_image') {
        onAskAdvisor?.({
          openImagePicker: true,
          prefillPrompt: action.prompt || '',
        });
        return;
      }
      if (action.type === 'ask_advisor' && action.prompt) {
        onAskAdvisor?.({ prompt: action.prompt });
      }
    },
    [fundMap, onAskAdvisor, onOpenHistoricalPnl, onOpenImport, onSelectFund, proactivePrefs, selectedAccountId]
  );

  const handleInlineRoleSet = useCallback(
    (accId, role, accName) => {
      hapticSuccess();
      setAccountRole(accId, role);
      proactivePrefs.recordAccepted();
      onNotify?.(
        role === 'real'
          ? t('portfolio.account.markedReal', { name: accName })
          : t('portfolio.account.markedSim', { name: accName })
      );
    },
    [onNotify, proactivePrefs, setAccountRole]
  );

  const handleDeleteHolding = useCallback(
    (row) => {
      setOpenSwipeCode(null);
      const res = removeHolding(row.code, selectedAccountId);
      if (res.totalRemoved <= 0) return;
      const scopeLabel =
        selectedAccountId === 'all'
          ? t('portfolio.account.all')
          : accountMap.get(selectedAccountId)?.name || t('portfolio.account.current');
      onLedgerChanged?.(
        t('portfolio.account.deleted', { name: row.name, scope: scopeLabel }),
        res.undoSnapshot
      );
    },
    [accountMap, onLedgerChanged, removeHolding, selectedAccountId]
  );

  const handleToggleSort = useCallback(
    (key) => {
      hapticSelection();
      if (sortKey === key) {
        setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
      } else {
        setSortKey(key);
        setSortDir('desc');
      }
    },
    [sortKey]
  );

  const mask = (text) => (privacyMode ? '****' : text);
  const todayTone = toneOf(summary.todayProfit);

  return (
    <div className="stocks-page">
      {/* 多账户分组切换（无逐项叉号，最右侧纯圆形图标按钮打开账户管理） */}
      <div className="stocks-padded-x">
        <div className="account-bar-wrap">
          <div className="account-strip" role="tablist" {...{ 'aria-label': t('portfolio.account.ariaSwitch') }}>
            <button
              type="button"
              role="tab"
              aria-selected={selectedAccountId === 'all'}
              className={`account-tab ${selectedAccountId === 'all' ? 'active' : ''}`}
              onClick={() => {
                if (selectedAccountId !== 'all') hapticSelection();
                selectAccount('all');
              }}
            >
              <span>{t('portfolio.account.allShort')}</span>
            </button>

            {accounts.map((acc) => {
              const active = selectedAccountId === acc.id;
              return (
                <button
                  key={acc.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`account-tab ${active ? 'active' : ''}`}
                  onClick={() => {
                    if (!active) hapticSelection();
                    selectAccount(acc.id);
                  }}
                >
                  <span>{acc.name}</span>
                  {acc.role === 'real' && <span className="acc-role-mini is-real">{t('portfolio.account.roleReal')}</span>}
                  {acc.role === 'sim' && <span className="acc-role-mini is-sim">{t('portfolio.account.roleSim')}</span>}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="account-manage-circle-btn spring-press"
            onClick={() => {
              hapticLight();
              setManageOpen(true);
            }}
            {...{ 'aria-label': t('portfolio.account.manage') }}
            {...{ title: t('portfolio.account.manage') }}
          >
            <SlidersHorizontal size={14} strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* 编辑式总资产头（3D 倾斜光影面板 + 机械码表滚动数字） */}
      <TiltPanel as="section" maxTilt={3.2} className="stocks-hero-section">
        <div className="stocks-hero-eyebrow">
          <div className="asset-label-group">
            <span className="asset-label">{t('portfolio.assetLabel')}</span>
            <button
              type="button"
              className="asset-eye-btn spring-press"
              onClick={() => {
                hapticSelection();
                setPrivacyMode((v) => !v);
              }}
              {...{ 'aria-label': privacyMode ? t('portfolio.showAmount') : t('portfolio.hideAmount') }}
            >
              {privacyMode ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <span className={`valuation-pill ${summary.hasEst ? 'is-est' : 'is-official'}`}>
            {summary.hasEst
              ? t('portfolio.estimateLine', { count: summary.estCount })
              : t('portfolio.officialNav')}
          </span>
        </div>

        <div className="stocks-hero-main">
          <div className="stocks-hero-balance tabular-nums">
            {privacyMode ? '****' : <RollingNumber value={formatMoney(summary.totalValue)} />}
          </div>
          <div className="stocks-hero-right">
            <span className={`stocks-solid-pill tone-${todayTone} tabular-nums`}>
              {formatSignedPct(summary.todayRate)}
            </span>
          </div>
        </div>

        <div className="stocks-hero-meta-grid tabular-nums">
          <button
            type="button"
            className="stocks-meta-item stocks-meta-link spring-press"
            onClick={() => onOpenProfitAnalysis?.()}
            {...{ 'aria-label': t('portfolio.viewAnalysis') }}
          >
            <span className="stocks-meta-link-body">
              <span className="stocks-meta-k">{t('portfolio.meta.todayPnl')}</span>
              <span className={`stocks-meta-v text-${todayTone}`}>
                {mask(formatSignedMoney(summary.todayProfit))}
              </span>
            </span>
            <ChevronRight size={14} strokeWidth={2.2} className="stocks-meta-chevron" aria-hidden="true" />
          </button>
          <div className="stocks-meta-item">
            <span className="stocks-meta-k">{t('portfolio.meta.totalPnl')}</span>
            <span className={`stocks-meta-v text-${toneOf(summary.holdingProfit)}`}>
              {mask(formatSignedMoney(summary.holdingProfit))}
              <small> ({formatSignedPct(summary.holdingRate)})</small>
            </span>
          </div>
          <div className="stocks-meta-item align-right">
            <span className="stocks-meta-k">{t('portfolio.meta.cost')}</span>
            <span className="stocks-meta-v">{mask(formatMoney(summary.totalInvested))}</span>
          </div>
        </div>
      </TiltPanel>

      {/* 主动式智囊情境轻卡片（零 Token 规则前置 + Progressive Disclosure，首页同屏最多 1 张） */}
      {topInsight && (
        <div className="stocks-padded-x proactive-home-slot">
          <ProactiveBriefCard
            insight={topInsight}
            onAction={handleProactiveAction}
            onSetAccountRole={handleInlineRoleSet}
            onSnooze={(key) => {
              proactivePrefs.snoozeTrigger(key, 24);
              onNotify?.(t('portfolio.toast.collapsed'));
            }}
            onMuteCategory={(cat) => {
              proactivePrefs.muteCategory(cat);
              onNotify?.(t('portfolio.toast.muted'));
            }}
          />
        </div>
      )}

      {/* 到点自动生成的「待确认定时加减仓账单」复核条 */}
      {activePendingOrders.length > 0 && (
        <section className="pending-orders-card">
          <div className="pending-orders-head">
            <span className="pending-orders-title">
              <CalendarClock size={14} className="text-accent" />
              <span>{t('portfolio.pending.title', { count: activePendingOrders.length })}</span>
            </span>
            <span className="pending-orders-sub">{t('portfolio.pending.sub')}</span>
          </div>
          <div className="pending-orders-list">
            {activePendingOrders.map((ord) => {
              const isSell = ord.direction === 'sell';
              const liveNav = funds.find((f) => f.code === ord.fundCode)?.nav || ord.nav || 1;
              return (
                <div key={ord.id} className="pending-order-row">
                  <div className="pending-order-info">
                    <div className="pending-order-name-row">
                      <span className={`pending-dir-tag ${isSell ? 'is-sell' : 'is-buy'}`}>
                        {isSell ? t('portfolio.pending.sell') : t('portfolio.pending.buy')}
                      </span>
                      <span className="pending-order-name">{ord.fundName}</span>
                    </div>
                    <span className="pending-order-meta num-tabular">
                      ¥{formatMoney(ord.amount)} · {ord.scheduledDate} {ord.scheduledTime}
                    </span>
                  </div>
                  <div className="pending-order-actions">
                    <button
                      type="button"
                      className="pending-btn-skip spring-press"
                      {...{ 'aria-label': t('portfolio.pending.skip') }}
                      onClick={() => {
                        dismissPendingOrder(ord.id);
                        onNotify?.(t('portfolio.pending.skipped', { name: ord.fundName }));
                      }}
                    >
                      <X size={13} />
                    </button>
                    <button
                      type="button"
                      className="pending-btn-ok spring-press"
                      onClick={() => {
                        const res = confirmPendingOrder(ord.id, liveNav);
                        if (res) {
                          onLedgerChanged?.(
                            t('portfolio.pending.confirmed', {
                              name: ord.fundName,
                              side: isSell
                                ? t('portfolio.pending.sideSell')
                                : t('portfolio.pending.sideBuy'),
                              amount: formatMoney(ord.amount),
                            }),
                            res.undoSnapshot
                          );
                        } else {
                          onNotify?.(t('portfolio.pending.confirmFailed'));
                        }
                      }}
                    >
                      <Check size={13} />
                      <span>{t('portfolio.pending.confirm')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 持仓主体 */}
      {holdingRows.length === 0 ? (
        <div className="stocks-padded-x">
          <section className="apple-empty-card">
            <div className="apple-empty-icon">
              <BriefcaseBusiness size={26} strokeWidth={1.8} />
            </div>
            <h3 className="apple-empty-title">{t('portfolio.empty.title')}</h3>
            <p className="apple-empty-desc">
              {t('portfolio.empty.desc')}
            </p>
            <div className="apple-empty-actions">
              <button
                type="button"
                className="apple-primary-btn"
                onClick={() => onOpenImport?.('manual')}
              >
                <Plus size={16} />
                <span>{t('portfolio.action.addHolding')}</span>
              </button>
              <button
                type="button"
                className="apple-secondary-btn"
                onClick={() => onOpenImport?.('ocr')}
              >
                <Camera size={16} />
                <span>{t('portfolio.action.importScreenshot')}</span>
              </button>
              <button
                type="button"
                className="apple-secondary-btn"
                onClick={onGoWatchlist}
              >
                <Compass size={16} />
                <span>{t('portfolio.action.browseWatchlist')}</span>
              </button>
            </div>
          </section>
        </div>
      ) : (
        <section className="stocks-list-section">
          {/* 视图切换条（1A：默认苹果趋势视图 <-> 按需展开多周期表） */}
          <div className="stocks-list-toolbar">
            <span className="stocks-section-heading">
                {t('portfolio.holdingsHeading', { count: holdingRows.length })}
              </span>
            <SegmentedControl
              layoutId="portfolio-view-mode"
              size="sm"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'stocks', label: t('portfolio.view.trend') },
                { value: 'matrix', label: t('portfolio.view.table') },
              ]}
            />
          </div>

          {viewMode === 'stocks' ? (
            <>
              <div className="trend-sort-bar trend-sort-3col" role="group" {...{ 'aria-label': t('portfolio.view.sortAria') }}>
                {TREND_SORT_OPTIONS.map((opt) => {
                  const isActive =
                    sortKey === opt.key || (opt.key === 'weightPct' && sortKey === 'value');
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className={`trend-sort-chip ${isActive ? 'active' : ''}`}
                      onClick={() => handleToggleSort(opt.key)}
                    >
                      <span>{t(opt.labelKey)}</span>
                      <SortChevron active={isActive} dir={sortDir} />
                    </button>
                  );
                })}
              </div>

              <div className="stocks-editorial-list view-crossfade">
                {holdingRows.map((row) => {
                  const chgTone = toneOf(row.displayChangePercent);
                  const todayMoneyTone = toneOf(row.todayProfit);
                  const spark = alignIntradaySparkline(
                    sparkMap[row.code],
                    row.displayChangePercent
                  );
                  return (
                    <SwipeableRow
                      key={row.code}
                      itemKey={row.code}
                      deleteLabel={t('portfolio.delete')}
                      deleteAriaLabel={t('portfolio.deleteAria', { name: row.name })}
                      isOpen={openSwipeCode === row.code}
                      hasAnyOpen={openSwipeCode !== null}
                      onOpenChange={setOpenSwipeCode}
                      onCloseAll={handleCloseAllSwipes}
                      onPress={() => {
                        hapticLight();
                        onSelectFund?.(row.fund);
                      }}
                      onDelete={() => handleDeleteHolding(row)}
                    >
                      <div className="stocks-row-left">
                        <div className="stocks-row-title">{row.name}</div>
                        <div className="stocks-row-sub tabular-nums">
                          <span>¥{mask(formatMoney(row.currentValue))}</span>
                          <span className="weight-pct-badge">
                            {row.weightPct.toFixed(1)}%
                          </span>
                          {row.isEstimated && <span className="est-mini-dot">{t('portfolio.estBadge')}</span>}
                        </div>
                      </div>

                      <div className="stocks-row-spark">
                        <Sparkline
                          values={spark?.values}
                          baseline={0}
                          positive={chgTone !== 'fall'}
                          width={66}
                          height={28}
                        />
                      </div>

                      <div className="stocks-row-right tabular-nums">
                        <div className={`stocks-row-primary text-${todayMoneyTone}`}>
                          {mask(formatSignedMoney(row.todayProfit))}
                        </div>
                        <span className={`stocks-solid-pill tone-${chgTone}`}>
                          {formatSignedPct(row.displayChangePercent)}
                        </span>
                      </div>
                    </SwipeableRow>
                  );
                })}
              </div>
            </>
          ) : (
            <div
              className="holdings-matrix-scroll view-crossfade"
              role="region"
              {...{ 'aria-label': t('portfolio.table.aria') }}
            >
                <table className="holdings-matrix-table">
                  <thead>
                    <tr>
                      <th className="col-sticky-left">
                        <button
                          type="button"
                          className={`matrix-th-btn align-left ${sortKey === 'value' ? 'active' : ''}`}
                          onClick={() => handleToggleSort('value')}
                        >
                          <span>{t('portfolio.table.fundValue')}</span>
                          <SortChevron active={sortKey === 'value'} dir={sortDir} />
                        </button>
                      </th>
                      {METRIC_COLUMNS.map((col) => (
                        <th key={col.key} className="col-metric">
                          <button
                            type="button"
                            className={`matrix-th-btn ${sortKey === col.key ? 'active' : ''}`}
                            onClick={() => handleToggleSort(col.key)}
                          >
                            <span>{t(col.labelKey)}</span>
                            <SortChevron active={sortKey === col.key} dir={sortDir} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {holdingRows.map((row) => (
                      <tr
                        key={row.code}
                        className="matrix-row"
                        onClick={() => onSelectFund?.(row.fund)}
                      >
                        <td className="col-sticky-left">
                          <div className="matrix-fund-name">{row.name}</div>
                          <div className="matrix-fund-sub tabular-nums">
                            <span>¥{mask(formatMoney(row.currentValue))}</span>
                            {row.isEstimated && <span className="est-mini-dot">{t('portfolio.estBadge')}</span>}
                          </div>
                        </td>
                        <td className="col-metric tabular-nums">
                          <div className={`matrix-val-main text-${toneOf(row.displayChangePercent)}`}>
                            {formatSignedPct(row.displayChangePercent)}
                          </div>
                          <div className={`matrix-val-sub text-${toneOf(row.todayProfit)}`}>
                            {mask(formatSignedMoney(row.todayProfit))}
                          </div>
                        </td>
                        <td className="col-metric tabular-nums">
                          <div className={`matrix-val-main text-${toneOf(row.holdingProfit)}`}>
                            {mask(formatSignedMoney(row.holdingProfit))}
                          </div>
                          <div className={`matrix-val-sub text-${toneOf(row.holdingProfitRate)}`}>
                            {formatSignedPct(row.holdingProfitRate)}
                          </div>
                        </td>
                        <td className={`col-metric tabular-nums matrix-val-single text-${toneOf(row.y1)}`}>
                          {formatSignedPct(row.y1)}
                        </td>
                        <td className={`col-metric tabular-nums matrix-val-single text-${toneOf(row.w1)}`}>
                          {formatSignedPct(row.w1)}
                        </td>
                        <td className={`col-metric tabular-nums matrix-val-single text-${toneOf(row.m1)}`}>
                          {formatSignedPct(row.m1)}
                        </td>
                        <td className={`col-metric tabular-nums matrix-val-single text-${toneOf(row.ytd)}`}>
                          {formatSignedPct(row.ytd)}
                        </td>
                        <td className={`col-metric tabular-nums matrix-val-single text-${toneOf(row.y3)}`}>
                          {formatSignedPct(row.y3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
          )}

          {/* 快捷操作行（纯圆胶囊按钮） */}
          <div className="stocks-footer-actions">
            <button
              type="button"
              className="holdings-foot-btn spring-press"
              onClick={() => onOpenImport?.('manual')}
            >
              <Plus size={15} strokeWidth={2.2} />
              <span>{t('portfolio.action.addHolding')}</span>
            </button>
            <button
              type="button"
              className="holdings-foot-btn spring-press"
              onClick={() => onOpenImport?.('ocr')}
            >
              <Camera size={15} strokeWidth={2} />
              <span>{t('portfolio.action.importScreenshot')}</span>
            </button>
            <button
              type="button"
              className="holdings-foot-btn primary spring-press"
              onClick={() => onOpenBatchTrade?.(holdingRows, selectedAccountId, 'ocr')}
            >
              <Layers size={15} strokeWidth={2} />
              <span>{t('portfolio.action.adjustScreenshot')}</span>
            </button>
          </div>
        </section>
      )}
      <AccountManageSheet
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}

function SortChevron({ active, dir }) {
  if (!active) return <ArrowUpDown size={11} className="sort-icon-idle" />;
  return dir === 'asc' ? (
    <ChevronUp size={12} className="sort-icon-active" />
  ) : (
    <ChevronDown size={12} className="sort-icon-active" />
  );
}

export default memo(PortfolioHomeView);
