/**
 * MarketView — Tab 3: 苹果分页大盘指数 + 基金涨跌分布 + 带实时迷你走势线的行业/概念板块
 * 指数区域严格按苹果翻页交互：
 *   - 每页完整显示 3 个大盘指数（绝不露半张被截断的卡片！）
 *   - 整页左右翻页 + 底部苹果页码指示点
 *   - 最后一页不足 3 个时自动补齐「+ 编辑指数」槽位（最多支持 9 个 = 3 页 × 3 个）
 */

import { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import { RefreshCw, Plus, Check, SlidersHorizontal } from 'lucide-react';
import { Sheet, Button } from 'glisse';
import SegmentedControl from '../ui/SegmentedControl';
import { t, useI18n } from '../../i18n';
import Sparkline from '../ui/Sparkline';
import useSettingsStore from '../../store/useSettingsStore';
import {
  CORE_INDICES,
  getCachedMarketIndices,
  fetchAllMarketIndices,
  getCachedSectors,
  fetchSectorRankPage,
  getCachedFundDistribution,
  fetchMarketFundDistribution,
} from '../../services/marketDataService';
import {
  getCachedSectorSparklines,
  batchFetchSectorSparklines,
} from '../../services/sparklineService';

function toneOf(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num === 0) return 'flat';
  return num > 0 ? 'rise' : 'fall';
}

function MarketView({ onOpenIndex, onOpenSector, onNotify }) {
  // 订阅语言变化：切换语言时本页文案即时刷新
  useI18n();
  const selectedIndexIds = useSettingsStore((s) => s.selectedIndexIds);
  const setSelectedIndexIds = useSettingsStore((s) => s.setSelectedIndexIds);

  const [indices, setIndices] = useState(() => getCachedMarketIndices());
  const [activePage, setActivePage] = useState(0);
  const [editIndicesOpen, setEditIndicesOpen] = useState(false);
  const pagerRef = useRef(null);

  const [boardType, setBoardType] = useState('hy2');
  const [sortDir, setSortDir] = useState('down');
  const [sectors, setSectors] = useState(() => getCachedSectors('hy2', 'down'));
  const [sectorTotal, setSectorTotal] = useState(0);
  const [sectorHasMore, setSectorHasMore] = useState(false);
  const [loadingMoreSectors, setLoadingMoreSectors] = useState(false);
  const loadMoreSentinelRef = useRef(null);
  const loadingMoreRef = useRef(false);
  const [sparkMap, setSparkMap] = useState(() => getCachedSectorSparklines());

  const [dist, setDist] = useState(() => getCachedFundDistribution());
  const [loadingDist, setLoadingDist] = useState(false);

  const loadIndices = useCallback(async () => {
    try {
      const list = await fetchAllMarketIndices();
      if (list.length > 0) setIndices(list);
    } catch {
      if (indices.length === 0) onNotify?.(t('market.error.indices'));
    }
  }, [indices.length, onNotify]);

  const sparkAbortRef = useRef(null);

  const SECTOR_PAGE_SIZE = 40;

  const fetchSparksForBatch = useCallback((codes, controller) => {
    if (!codes || codes.length === 0) return;
    batchFetchSectorSparklines(codes, {
      signal: controller.signal,
      onChunk: (chunk) => {
        if (!controller.signal.aborted) {
          setSparkMap((prev) => ({ ...prev, ...chunk }));
        }
      },
    }).then((sparks) => {
      if (!controller.signal.aborted) {
        setSparkMap((prev) => ({ ...prev, ...sparks }));
      }
    });
  }, []);

  const loadSectors = useCallback(async (type, dir) => {
    sparkAbortRef.current?.abort();
    const controller = new AbortController();
    sparkAbortRef.current = controller;
    loadingMoreRef.current = false;
    setLoadingMoreSectors(false);

    const cached = getCachedSectors(type, dir);
    if (cached.length > 0) {
      setSectors(cached);
      fetchSparksForBatch(cached.map((s) => s.code), controller);
    } else {
      setSectors([]);
    }
    try {
      const page = await fetchSectorRankPage(type, dir, 0, SECTOR_PAGE_SIZE);
      if (controller.signal.aborted) return;
      setSectors(page.list);
      setSectorTotal(page.total);
      setSectorHasMore(page.hasMore);
      fetchSparksForBatch(page.list.map((s) => s.code), controller);
    } catch {}
  }, [fetchSparksForBatch]);

  const loadMoreSectors = useCallback(async () => {
    if (loadingMoreRef.current || !sectorHasMore) return;
    const controller = sparkAbortRef.current;
    if (!controller || controller.signal.aborted) return;

    loadingMoreRef.current = true;
    setLoadingMoreSectors(true);
    try {
      const nextOffset = sectors.length;
      const page = await fetchSectorRankPage(boardType, sortDir, nextOffset, SECTOR_PAGE_SIZE);
      if (controller.signal.aborted) return;

      const existing = new Set(sectors.map((s) => s.code));
      const appended = page.list.filter((s) => !existing.has(s.code));
      if (appended.length > 0) {
        setSectors((prev) => [...prev, ...appended]);
        fetchSparksForBatch(appended.map((s) => s.code), controller);
      }
      setSectorTotal(page.total);
      setSectorHasMore(page.hasMore && appended.length > 0);
    } catch {
      // 网络波动允许用户稍后重试加载
    } finally {
      loadingMoreRef.current = false;
      setLoadingMoreSectors(false);
    }
  }, [boardType, sortDir, sectors, sectorHasMore, fetchSparksForBatch]);

  useEffect(() => {
    const el = loadMoreSentinelRef.current;
    if (!el || !sectorHasMore || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreSectors();
        }
      },
      { rootMargin: '220px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [sectorHasMore, loadMoreSectors]);

  useEffect(() => {
    return () => sparkAbortRef.current?.abort();
  }, []);

  const loadDistribution = useCallback(async (force = false) => {
    setLoadingDist(true);
    try {
      const data = await fetchMarketFundDistribution(force);
      if (data) setDist(data);
    } catch {}
    setLoadingDist(false);
  }, []);

  useEffect(() => {
    loadIndices();
    const timer = setInterval(loadIndices, 45000);
    return () => clearInterval(timer);
  }, [loadIndices]);

  useEffect(() => {
    loadSectors(boardType, sortDir);
  }, [boardType, sortDir, loadSectors]);

  useEffect(() => {
    loadDistribution(false);
  }, [loadDistribution]);

  // 根据用户自选列表（最多 9 个）切分成每页严格 3 个的分页数组，不满 3 个补「+ 编辑」槽
  const indexPages = useMemo(() => {
    const byId = new Map(indices.map((i) => [i.id, i]));
    const selected = selectedIndexIds
      .slice(0, 9)
      .map((id) => byId.get(id) || CORE_INDICES.find((c) => c.id === id))
      .filter(Boolean);

    const items = selected.map((idx) => ({ type: 'index', data: idx }));
    if (items.length < 9) {
      items.push({ type: 'edit' });
    }

    const pages = [];
    for (let i = 0; i < items.length; i += 3) {
      pages.push(items.slice(i, i + 3));
    }
    return pages;
  }, [indices, selectedIndexIds]);

  const handlePagerScroll = () => {
    const el = pagerRef.current;
    if (!el || el.clientWidth <= 0) return;
    const page = Math.round(el.scrollLeft / el.clientWidth);
    if (page !== activePage) setActivePage(page);
  };

  const scrollToPage = (pageIdx) => {
    const el = pagerRef.current;
    if (!el) return;
    el.scrollTo({ left: pageIdx * el.clientWidth, behavior: 'smooth' });
    setActivePage(pageIdx);
  };

  const handleToggleIndexPick = (id) => {
    const exists = selectedIndexIds.includes(id);
    if (exists) {
      if (selectedIndexIds.length <= 1) {
        onNotify?.(t('market.indices.notifyMin'));
        return;
      }
      setSelectedIndexIds(selectedIndexIds.filter((x) => x !== id));
    } else {
      if (selectedIndexIds.length >= 9) {
        onNotify?.(t('market.indices.notifyMax'));
        return;
      }
      setSelectedIndexIds([...selectedIndexIds, id]);
    }
  };

  const maxBucket = dist ? Math.max(1, ...dist.buckets.map((b) => b.count)) : 1;
  const fallPct = dist && dist.total > 0 ? (dist.fallCount / dist.total) * 100 : 0;
  const flatPct = dist && dist.total > 0 ? (dist.flatCount / dist.total) * 100 : 0;
  const risePct = dist && dist.total > 0 ? (dist.riseCount / dist.total) * 100 : 0;

  return (
    <div className="stocks-page">
      {/* 1. 苹果 3 个/页整页翻页大盘指数（绝无半张截断 + 最后一页自动补编辑槽，最多 9 个） */}
      <section className="market-pager-section" {...{ 'aria-label': t('market.indices.aria') }}>
        <div
          ref={pagerRef}
          className="market-indices-pager"
          onScroll={handlePagerScroll}
        >
          {indexPages.map((page, pIdx) => (
            <div key={pIdx} className="market-indices-page">
              {page.map((slot, sIdx) => {
                if (slot.type === 'edit') {
                  return (
                    <button
                      key="edit-slot"
                      type="button"
                      className="index-card-apple index-card-edit-slot"
                      onClick={() => setEditIndicesOpen(true)}
                    >
                      <span className="edit-slot-plus">
                        <Plus size={18} strokeWidth={2.3} />
                      </span>
                      <span className="edit-slot-label">{t('market.indices.edit')}</span>
                      <span className="edit-slot-sub tabular-nums">
                        {selectedIndexIds.length}/9
                      </span>
                    </button>
                  );
                }

                const idx = slot.data;
                const tone = idx.isLive ? toneOf(idx.changePercent) : 'flat';
                return (
                  <button
                    key={idx.id || sIdx}
                    type="button"
                    className="index-card-apple spring-press"
                    onClick={() => onOpenIndex?.(idx)}
                  >
                    <div className="index-card-name">{idx.name}</div>
                    <div className="index-card-val tabular-nums">
                      {idx.isLive && Number.isFinite(idx.value) ? idx.value.toFixed(2) : '--'}
                    </div>
                    <span className={`stocks-solid-pill compact tone-${tone} tabular-nums`}>
                      {idx.isLive && Number.isFinite(idx.changePercent)
                        ? `${idx.changePercent >= 0 ? '+' : ''}${idx.changePercent.toFixed(2)}%`
                        : '--'}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* 苹果翻页小圆点 + 满 9 个时的快捷编辑入口 */}
        <div className="pager-dots-bar">
          <div className="pager-dots">
            {indexPages.map((_, idx) => (
              <button
                key={idx}
                type="button"
                className={`pager-dot ${activePage === idx ? 'active' : ''}`}
                onClick={() => scrollToPage(idx)}
                {...{ 'aria-label': t('market.indices.pageAria', { page: idx + 1 }) }}
              />
            ))}
          </div>
          <button
            type="button"
            className="pager-edit-link"
            onClick={() => setEditIndicesOpen(true)}
          >
            <SlidersHorizontal size={12} />
            <span>{t('market.indices.manage', { count: selectedIndexIds.length })}</span>
          </button>
        </div>
      </section>

      {/* 2. 全市场基金涨跌分布 */}
      <section className="stocks-padded-x">
        <div className="apple-section-flat dist-card">
          <div className="section-card-head">
            <h2 className="section-card-title">{t('market.dist.title')}</h2>
            <div className="dist-meta-right">
              <span className="dist-date tabular-nums">
                {dist
                  ? t('market.dist.updated', { date: dist.navDate })
                  : loadingDist
                    ? t('market.dist.summarizing')
                    : '--'}
              </span>
              <button
                type="button"
                className="mini-icon-btn"
                onClick={() => loadDistribution(true)}
                disabled={loadingDist}
                {...{ 'aria-label': t('market.dist.ariaRefresh') }}
              >
                <RefreshCw size={13} className={loadingDist ? 'apple-spin' : ''} />
              </button>
            </div>
          </div>

          {dist ? (
            <>
              <div className="dist-bars-grid" role="img" {...{ 'aria-label': t('market.dist.ariaChart') }}>
                {dist.buckets.map((b) => {
                  const heightPct =
                    b.count > 0 ? Math.max(6, Math.round((b.count / maxBucket) * 100)) : 2;
                  return (
                    <div key={b.label} className="dist-col">
                      <span className="dist-count tabular-nums">{b.count}</span>
                      <div className="dist-bar-track">
                        <div
                          className={`dist-bar-fill tone-${b.tone}`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span className="dist-label tabular-nums">{b.label}</span>
                    </div>
                  );
                })}
              </div>

              <div className="dist-breadth-row">
                <span className="dist-breadth-fall tabular-nums">
                  {t('market.dist.fall')} <strong>{dist.fallCount}</strong>
                </span>
                <div className="dist-breadth-track">
                  <span className="breadth-seg-fall" style={{ width: `${fallPct}%` }} />
                  <span className="breadth-seg-flat" style={{ width: `${Math.max(1, flatPct)}%` }} />
                  <span className="breadth-seg-rise" style={{ width: `${risePct}%` }} />
                </div>
                <span className="dist-breadth-rise tabular-nums">
                  <strong>{dist.riseCount}</strong> {t('market.dist.rise')}
                </span>
              </div>
            </>
          ) : (
            <div className="dist-loading-placeholder">
              <div className="skeleton-line" style={{ width: '100%', height: 96 }} />
              <span className="dist-loading-hint">
                {t('market.dist.firstLoadHint')}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* 3. 行业 / 概念板块（苹果通栏 + 实时迷你走势线 + 实色涨跌胶囊） */}
      <section className="stocks-list-section">
        <div className="stocks-list-toolbar">
          <SegmentedControl
            layoutId="market-board-type"
            size="sm"
            value={boardType}
            onChange={setBoardType}
            options={[
              { value: 'hy2', label: t('market.sector.industry') },
              { value: 'gn', label: t('market.sector.concept') },
            ]}
          />
          <SegmentedControl
            layoutId="market-sort-dir"
            size="sm"
            value={sortDir}
            onChange={setSortDir}
            options={[
              { value: 'down', label: t('market.rank.gainers') },
              { value: 'up', label: t('market.rank.losers') },
            ]}
          />
        </div>

        {sectors.length === 0 ? (
          <div className="stocks-padded-x" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="skeleton-line" style={{ height: 52 }} />
            ))}
          </div>
        ) : (
          <div className="stocks-editorial-list">
            {sectors.map((sec) => {
              const tone = toneOf(sec.changePercent);
              const spark = sparkMap[sec.code];
              return (
                <button
                  key={sec.code}
                  type="button"
                  className="stocks-row-item spring-press"
                  onClick={() => onOpenSector?.(sec)}
                >
                  <div className="stocks-row-left">
                    <div className="stocks-row-title">{sec.name}</div>
                    <div className="stocks-row-sub">
                      {sec.leadStock ? (
                        <>
                          <span>{sec.leadStock.name}</span>
                          <span
                            className={`tabular-nums text-${toneOf(sec.leadStock.changePercent)}`}
                          >
                            {sec.leadStock.changePercent >= 0 ? '+' : ''}
                            {sec.leadStock.changePercent.toFixed(2)}%
                          </span>
                        </>
                      ) : (
                        <span className="tabular-nums">
                          {t('market.sector.turnover', {
                            rate: Number.isFinite(sec.turnoverRate)
                              ? `${sec.turnoverRate.toFixed(2)}%`
                              : '--',
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="stocks-row-spark">
                    <Sparkline
                      values={spark?.values}
                      baseline={spark?.baseline}
                      positive={tone !== 'fall'}
                      width={64}
                      height={28}
                    />
                  </div>

                  <div className="stocks-row-right tabular-nums">
                    <span className={`stocks-solid-pill tone-${tone}`}>
                      {Number.isFinite(sec.changePercent)
                        ? `${sec.changePercent > 0 ? '+' : ''}${sec.changePercent.toFixed(2)}%`
                        : '--'}
                    </span>
                  </div>
                </button>
              );
            })}

            <div ref={loadMoreSentinelRef} className="sector-load-more-wrap">
              {sectorHasMore ? (
                <button
                  type="button"
                  className="sector-load-more-btn spring-press"
                  onClick={loadMoreSectors}
                  disabled={loadingMoreSectors}
                >
                  {loadingMoreSectors
                    ? t('market.sector.loadingMore')
                    : t('market.sector.loadMore', {
                        shown: sectors.length,
                        total: sectorTotal || sectors.length,
                      })}
                </button>
              ) : sectorTotal > 0 ? (
                <span className="sector-list-end-note tabular-nums">
                  {t('market.sector.allShown', {
                    count: sectors.length,
                    suffix:
                      boardType === 'hy2'
                        ? t('market.sector.suffixIndustry')
                        : t('market.sector.suffixConcept'),
                  })}
                </span>
              ) : null}
            </div>
          </div>
        )}
      </section>

      {/* 编辑大盘指数：Glisse 原生阻尼弹性液态玻璃 Sheet（最多 9 个） */}
      <Sheet
        open={editIndicesOpen}
        onOpenChange={setEditIndicesOpen}
        {...{ title: t('market.indices.sheetTitle') }}
        closeButton
        snapPoints={[0.86]}
        fadeFromIndex={0}
        className="yangji-glisse-sheet"
      >
        <div className="glisse-sheet-inner" data-lg-no-drag="">
          <p className="apple-sheet-subtitle" style={{ marginBottom: 10 }}>
            {t('market.indices.pickerHint', { count: selectedIndexIds.length })}
          </p>

          <div className="index-picker-grid">
            {CORE_INDICES.map((item) => {
              const picked = selectedIndexIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`index-picker-chip spring-press ${picked ? 'active' : ''}`}
                  onClick={() => handleToggleIndexPick(item.id)}
                >
                  <div className="index-picker-meta">
                    <span className="index-picker-name">{item.name}</span>
                    <span className="index-picker-code tabular-nums">{item.code}</span>
                  </div>
                  <span className={`index-picker-check ${picked ? 'active' : ''}`}>
                    {picked ? <Check size={14} strokeWidth={2.5} /> : <Plus size={14} />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="apple-sheet-footer">
            <span className="batch-summary">
              {t('market.indices.pagesBefore')}{' '}
              <strong>
                {Math.ceil(
                  Math.min(9, selectedIndexIds.length + (selectedIndexIds.length < 9 ? 1 : 0)) / 3
                )}
              </strong>{' '}
              {t('market.indices.pagesAfter')}
            </span>
            <Button variant="filled" onClick={() => setEditIndicesOpen(false)}>
              {t('market.indices.done')}
            </Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

export default memo(MarketView);
