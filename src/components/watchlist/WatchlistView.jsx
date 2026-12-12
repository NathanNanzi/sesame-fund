/**
 * WatchlistView — Tab 2: 苹果「股市」风格自选基金列表（2A 含行内迷你走势线）
 * 无框通栏列表：左（基金名+代码+持有标签）| 中（真实20日迷你走势线）| 右（最新净值 + 实色涨跌胶囊）
 */

import { useState, useMemo, useCallback, useEffect, memo } from 'react';
import { Search, Plus, X } from 'lucide-react';
import Sparkline from '../ui/Sparkline';
import SwipeableRow from '../ui/SwipeableRow';
import SegmentedControl from '../ui/SegmentedControl';
import useFundStore, { ALL_GROUP_SENTINEL } from '../../store/useFundStore';
import { t, useI18n } from '../../i18n';
import useTradeStore from '../../store/useTradeStore';
import { searchFund, fetchFundInfo } from '../../services/fundService';
import {
  getCachedFundSparklines,
  batchFetchFundSparklines,
  alignIntradaySparkline,
} from '../../services/sparklineService';
import { formatSignedPct } from '../../utils/portfolioMetrics';
import { isValidLiveEstimation } from '../../utils/marketHours';
import { hapticLight, hapticSuccess } from '../../utils/haptics';

function toneOf(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num === 0) return 'flat';
  return num > 0 ? 'rise' : 'fall';
}

const SwipeableWatchlistRow = memo(function SwipeableWatchlistRow({
  fund,
  isHeld,
  hasEst,
  chg,
  nav,
  tone,
  spark,
  isOpen,
  hasAnyOpen,
  onOpenChange,
  onCloseAll,
  onSelect,
  onDelete,
}) {
  return (
    <SwipeableRow
      itemKey={fund.code}
      deleteLabel={t('portfolio.delete')}
      deleteAriaLabel={t('wl.removeAria', { name: fund.name })}
      isOpen={isOpen}
      hasAnyOpen={hasAnyOpen}
      onOpenChange={onOpenChange}
      onCloseAll={onCloseAll}
      onPress={() => {
        hapticLight();
        onSelect?.(fund);
      }}
      onDelete={() => onDelete?.(fund)}
    >
      <div className="stocks-row-left">
        <div className="stocks-row-title">{fund.name}</div>
        <div className="stocks-row-sub tabular-nums">
          <span>{fund.code}</span>
          {isHeld && <span className="held-mini-dot">{t('nav.portfolio')}</span>}
          {hasEst && <span className="est-mini-dot">{t('pa.estBadge')}</span>}
        </div>
      </div>

      <div className="stocks-row-spark">
        <Sparkline
          values={spark?.values}
          baseline={0}
          positive={tone !== 'fall'}
          width={66}
          height={28}
        />
      </div>

      <div className="stocks-row-right tabular-nums">
        <div className="stocks-row-primary">
          {Number.isFinite(nav) && nav > 0 ? nav.toFixed(4) : '--'}
        </div>
        <span className={`stocks-solid-pill tone-${tone}`}>
          {formatSignedPct(chg)}
        </span>
      </div>
    </SwipeableRow>
  );
});

function WatchlistView({ onSelectFund, onNotify }) {
  // 订阅语言变化：切换语言时本页文案即时刷新
  useI18n();
  const {
    funds,
    groups,
    estimations,
    addFund,
    removeFund,
    addGroup,
    removeGroup,
  } = useFundStore();
  const transactions = useTradeStore((s) => s.transactions);
  const getHeldFundCodes = useTradeStore((s) => s.getHeldFundCodes);

  const [selectedGroup, setSelectedGroup] = useState(ALL_GROUP_SENTINEL);
  const [sortMode, setSortMode] = useState('default'); // 'default' | 'desc' | 'asc'
  const [searchCode, setSearchCode] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showResults, setShowResults] = useState(false);

  const [showAddGroup, setShowAddGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [sparkMap, setSparkMap] = useState(() => getCachedFundSparklines());
  const [openSwipeCode, setOpenSwipeCode] = useState(null);

  const handleCloseAllSwipes = useCallback(() => {
    setOpenSwipeCode(null);
  }, []);

  const handleDeleteFund = useCallback(
    (fund) => {
      setOpenSwipeCode(null);
      removeFund(fund.code);
      onNotify?.(t('fd.notify.unwatchlisted', { name: fund.name }));
    },
    [removeFund, onNotify]
  );

  // 切换分组、排序或页面滚动时自动收起已滑开的删除项
  useEffect(() => {
    setOpenSwipeCode(null);
  }, [selectedGroup, sortMode]);

  useEffect(() => {
    if (!openSwipeCode) return undefined;
    const onScroll = () => setOpenSwipeCode(null);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [openSwipeCode]);

  const heldSet = useMemo(() => new Set(getHeldFundCodes('all')), [transactions, getHeldFundCodes]);

  const fundCodesKey = useMemo(() => funds.map((f) => f.code).sort().join(','), [funds]);

  useEffect(() => {
    if (!fundCodesKey) return;
    const controller = new AbortController();
    batchFetchFundSparklines(fundCodesKey.split(','), {
      signal: controller.signal,
      onChunk: (chunk) => {
        if (!controller.signal.aborted && chunk) {
          setSparkMap((prev) => ({ ...prev, ...chunk }));
        }
      },
    }).then((res) => {
      if (!controller.signal.aborted && res) setSparkMap((prev) => ({ ...prev, ...res }));
    });
    return () => {
      controller.abort();
    };
  }, [fundCodesKey]);

  const handleSearch = useCallback(async () => {
    const clean = searchCode.trim();
    if (!clean) return;
    setIsSearching(true);
    setShowResults(true);
    try {
      const results = await searchFund(clean);
      setSearchResults(results || []);
    } catch {
      setSearchResults([]);
    }
    setIsSearching(false);
  }, [searchCode]);

  const handleAddToWatchlist = async (code) => {
    const info = await fetchFundInfo(code);
    if (info) {
      const targetGroup = selectedGroup !== ALL_GROUP_SENTINEL ? selectedGroup : groups[0];
      addFund({ ...info, group: targetGroup });
      hapticSuccess();
      setSearchCode('');
      setShowResults(false);
      setSearchResults([]);
      onNotify?.(t('mk.addedTo', { name: info.name }));
    }
  };

  const handleInspectResult = async (result) => {
    const existing = funds.find((f) => f.code === result.code);
    if (existing) {
      onSelectFund?.(existing);
      return;
    }
    const info = await fetchFundInfo(result.code);
    onSelectFund?.(info || result);
  };

  const handleCreateGroup = (e) => {
    e.preventDefault();
    if (addGroup(newGroupName)) {
      setSelectedGroup(newGroupName.trim());
      setNewGroupName('');
      setShowAddGroup(false);
      onNotify?.(t('wl.groupAdded'));
    }
  };

  const filteredFunds = useMemo(() => {
    const list =
      selectedGroup === ALL_GROUP_SENTINEL
        ? [...funds]
        : funds.filter((f) => (f.group || groups[0]) === selectedGroup);

    const getEstChange = (f) => {
      const est = estimations[f.code];
      if (isValidLiveEstimation(est, f.navDate || '')) {
        return est.estChangePercent;
      }
      return f.dailyChange || 0;
    };

    if (sortMode === 'desc') list.sort((a, b) => getEstChange(b) - getEstChange(a));
    else if (sortMode === 'asc') list.sort((a, b) => getEstChange(a) - getEstChange(b));
    return list;
  }, [funds, groups, selectedGroup, sortMode, estimations]);

  return (
    <div className="stocks-page">
      {/* 苹果风格圆角搜索栏 */}
      <div className="stocks-padded-x">
        <div className="apple-search-bar">
          <Search size={16} className="apple-search-icon" />
          <input
            type="search"
            value={searchCode}
            onChange={(e) => {
              setSearchCode(e.target.value);
              if (!e.target.value.trim()) setShowResults(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            {...{ placeholder: t('wl.searchPlaceholder') }}
            enterKeyHint="search"
          />
          {searchCode && (
            <button
              type="button"
              className="apple-search-clear"
              onClick={() => {
                setSearchCode('');
                setShowResults(false);
              }}
              {...{ 'aria-label': t('mm.clearSearch') }}
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            className="apple-search-submit"
            onClick={handleSearch}
            disabled={isSearching}
          >
            {isSearching ? t('wl.searching') : t('mp.search')}
          </button>
        </div>

        {/* 搜索结果浮层 */}
        {showResults && (
          <div className="apple-search-results">
            {isSearching ? (
              <div className="apple-empty-inline">{t('wl.searchingLibrary')}</div>
            ) : searchResults.length === 0 ? (
              <div className="apple-empty-inline">{t('wl.noMatch')}</div>
            ) : (
              searchResults.slice(0, 8).map((item) => {
                const exists = funds.some((f) => f.code === item.code);
                return (
                  <div
                    key={item.code}
                    className="search-result-row"
                    onClick={() => handleInspectResult(item)}
                  >
                    <div className="stocks-row-left">
                      <div className="stocks-row-title">{item.name}</div>
                      <div className="stocks-row-sub tabular-nums">
                        {item.code} · {item.type || t('pa.fund')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`apple-pill-mini ${exists ? 'is-muted' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!exists) handleAddToWatchlist(item.code);
                      }}
                    >
                      {exists ? t('wl.watching') : t('wl.addWatch')}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* 分组与排序条 */}
        <div className="watchlist-controls-row">
          <div className="account-strip" style={{ flex: 1 }}>
            <button
              type="button"
              className={`account-tab ${selectedGroup === ALL_GROUP_SENTINEL ? 'active' : ''}`}
              onClick={() => setSelectedGroup(ALL_GROUP_SENTINEL)}
            >
              {t('portfolio.account.allShort')}
            </button>
            {groups.map((g) => (
              <button
                key={g}
                type="button"
                className={`account-tab ${selectedGroup === g ? 'active' : ''}`}
                onClick={() => setSelectedGroup(g)}
              >
                <span>{g}</span>
                {groups.length > 1 && selectedGroup === g && (
                  <span
                    className="account-del-x"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeGroup(g);
                      setSelectedGroup(ALL_GROUP_SENTINEL);
                    }}
                  >
                    <X size={12} />
                  </span>
                )}
              </button>
            ))}
            <button
              type="button"
              className="account-add-btn"
              onClick={() => setShowAddGroup((v) => !v)}
              {...{ 'aria-label': t('wl.newGroup') }}
            >
              <Plus size={15} />
            </button>
          </div>
        </div>

        {showAddGroup && (
          <form className="inline-add-account" onSubmit={handleCreateGroup}>
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              {...{ placeholder: t('wl.groupPlaceholder') }}
              maxLength={12}
              autoFocus
            />
            <button type="submit" className="apple-pill-primary">{t('acc.add')}</button>
            <button type="button" className="apple-pill-ghost" onClick={() => setShowAddGroup(false)}>
              {t('acc.cancel')}
            </button>
          </form>
        )}
      </div>

      {/* 自选通栏列表 */}
      <section className="stocks-list-section">
        <div className="stocks-list-toolbar">
          <span className="stocks-section-heading">{t('wl.heading', { count: filteredFunds.length })}</span>
          <SegmentedControl
            layoutId="watchlist-sort-mode"
            size="sm"
            value={sortMode}
            onChange={setSortMode}
            options={[
              { value: 'default', label: t('wl.default') },
              { value: 'desc', label: t('wl.gain') },
              { value: 'asc', label: t('wl.loss') },
            ]}
          />
        </div>

        {filteredFunds.length === 0 ? (
          <div className="apple-empty-inline">{t('wl.emptyGroup')}</div>
        ) : (
          <div className="stocks-editorial-list">
            {filteredFunds.map((f) => {
              const est = estimations[f.code];
              const hasEst = isValidLiveEstimation(est, f.navDate || '');
              const chg = hasEst ? est.estChangePercent : f.dailyChange;
              const nav = hasEst && est.estNav ? est.estNav : f.nav;
              const tone = toneOf(chg);
              const spark = alignIntradaySparkline(sparkMap[f.code], chg);

              return (
                <SwipeableWatchlistRow
                  key={f.code}
                  fund={f}
                  isHeld={heldSet.has(f.code)}
                  hasEst={hasEst}
                  chg={chg}
                  nav={nav}
                  tone={tone}
                  spark={spark}
                  isOpen={openSwipeCode === f.code}
                  hasAnyOpen={openSwipeCode !== null}
                  onOpenChange={setOpenSwipeCode}
                  onCloseAll={handleCloseAllSwipes}
                  onSelect={onSelectFund}
                  onDelete={handleDeleteFund}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default memo(WatchlistView);
