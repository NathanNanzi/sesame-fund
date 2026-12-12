/**
 * IndexDetailPage — 指数全屏详情页（腾讯主源 + 东财备源双容灾，Android 真机 100% 出曲线）
 * 液态玻璃吸顶导航 + 紧凑 OHLC/量额 + 分时/五日/日K/周K/月K 双图 + 实时成分股
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, ArrowUpDown } from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import SegmentedControl from '../ui/SegmentedControl';
import LiteChart from '../ui/LiteChart';
import RollingNumber from '../ui/RollingNumber';
import ProgressiveBlur from '../ui/ProgressiveBlur';
import CommunityDanmakuOverlay, { DanmakuToggleButton } from '../chart/CommunityDanmakuOverlay';
import useSettingsStore from '../../store/useSettingsStore';
import { t, useI18n } from '../../i18n';
import {
  CORE_INDICES,
  fetchIndexDetailQuote,
  fetchIndexIntraday,
  fetchIndexKline,
  fetchBoardConstituents,
  formatBigNumber,
} from '../../services/marketDataService';

const CHART_TABS = [
  { value: '1d', label: t('mk.tab.intraday') },
  { value: '5d', label: t('mk.tab.fiveday') },
  { value: 'day', label: t('mk.tab.dailyK') },
  { value: 'week', label: t('mk.tab.weeklyK') },
  { value: 'month', label: t('mk.tab.monthlyK') },
];

export default function IndexDetailPage({ index: initialIndex, onBack }) {
  // 订阅语言变化：切换语言时本页文案即时刷新
  useI18n();
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const danmakuEnabled = useSettingsStore((s) => s.danmakuEnabled);
  const setDanmakuEnabled = useSettingsStore((s) => s.setDanmakuEnabled);
  const isDark = effectiveTheme === 'dark';

  const [currentIdx, setCurrentIdx] = useState(initialIndex || CORE_INDICES[0]);
  const [quote, setQuote] = useState(null);
  const [chartTab, setChartTab] = useState('1d');
  const [intraday, setIntraday] = useState({ preClose: null, points: [] });
  const [klines, setKlines] = useState([]);
  const [loadingChart, setLoadingChart] = useState(true);

  const [stocks, setStocks] = useState([]);
  const [loadingStocks, setLoadingStocks] = useState(false);
  const [stockSort, setStockSort] = useState({ key: 'changePercent', dir: 'desc' });
  const [scrubIndex, setScrubIndex] = useState(null);
  const [danmakuStatus, setDanmakuStatus] = useState({ loading: false, count: 0 });
  const handleDanmakuStatus = useCallback((st) => setDanmakuStatus(st), []);

  const idxPosition = CORE_INDICES.findIndex((i) => i.id === currentIdx.id);

  const loadAll = useCallback(async (idxObj, tab) => {
    setLoadingChart(true);
    const quotePromise = fetchIndexDetailQuote(idxObj);

    let chartPromise;
    if (tab === '1d') chartPromise = fetchIndexIntraday(idxObj, 1);
    else if (tab === '5d') chartPromise = fetchIndexIntraday(idxObj, 5);
    else if (tab === 'day') chartPromise = fetchIndexKline(idxObj, 'day', 100);
    else if (tab === 'week') chartPromise = fetchIndexKline(idxObj, 'week', 80);
    else chartPromise = fetchIndexKline(idxObj, 'month', 60);

    const [q, cData] = await Promise.all([
      quotePromise.catch(() => null),
      chartPromise.catch(() => (tab === '1d' || tab === '5d' ? { preClose: null, points: [] } : [])),
    ]);

    if (q) setQuote(q);
    if (tab === '1d' || tab === '5d') {
      setIntraday(cData || { preClose: null, points: [] });
    } else {
      setKlines(Array.isArray(cData) ? cData : []);
    }
    setLoadingChart(false);
  }, []);

  useEffect(() => {
    loadAll(currentIdx, chartTab);
  }, [currentIdx, chartTab, loadAll]);

  useEffect(() => {
    if (!currentIdx?.boardCode) {
      setStocks([]);
      return;
    }
    let alive = true;
    setLoadingStocks(true);
    fetchBoardConstituents(currentIdx.boardCode, 'priceRatio', 'down', 30)
      .then((list) => {
        if (alive) setStocks(list);
      })
      .catch(() => {
        if (alive) setStocks([]);
      })
      .finally(() => {
        if (alive) setLoadingStocks(false);
      });
    return () => {
      alive = false;
    };
  }, [currentIdx?.boardCode]);

  const sortedStocks = useMemo(() => {
    const dir = stockSort.dir === 'asc' ? 1 : -1;
    return [...stocks].sort((a, b) => {
      const va = a[stockSort.key] ?? -Infinity;
      const vb = b[stockSort.key] ?? -Infinity;
      return (va - vb) * dir;
    });
  }, [stocks, stockSort]);

  const displayPrice = quote?.price ?? currentIdx?.value;
  const displayChange = quote?.change ?? currentIdx?.change;
  const displayPct = quote?.changePercent ?? currentIdx?.changePercent;

  const riseColor = isDark ? '#ff564e' : '#d7261e';
  const fallColor = isDark ? '#30d158' : '#057a44';
  const lineMainColor = isDark ? '#ffffff' : '#000000';
  const avgColor = isDark ? '#ffd60a' : '#d97706';
  const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(60,60,67,0.09)';
  const axisColor = isDark ? '#98989f' : '#595962';

  const chartOption = useMemo(() => {
    const tooltipStyle = {
      backgroundColor: isDark ? 'rgba(28,28,32,0.92)' : 'rgba(255,255,255,0.94)',
      borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(60,60,67,0.16)',
      borderWidth: 1,
      textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
      extraCssText: 'border-radius:12px;backdrop-filter:blur(12px);',
    };

    const chartAnim =
      motionFps === 'off'
        ? { animation: false }
        : {
            animation: true,
            animationDuration: 420,
            animationEasing: 'cubicOut',
            animationDurationUpdate: 380,
            animationEasingUpdate: 'cubicInOut',
          };

    if (chartTab === '1d' || chartTab === '5d') {
      const pts = intraday.points;
      if (!pts || pts.length === 0) return null;
      const preClose = intraday.preClose || pts[0].price;
      const times = pts.map((p) => (chartTab === '1d' ? p.time.slice(-5) : p.time.slice(0, 11)));
      const prices = pts.map((p) => p.price);
      const avgs = pts.map((p) => p.avg);
      const vols = pts.map((p, idx) => {
        const prev = idx > 0 ? pts[idx - 1].price : preClose;
        return {
          value: p.volume,
          itemStyle: { color: p.price >= prev ? riseColor : fallColor },
        };
      });

      const allYs = [...prices, ...avgs].filter((v) => Number.isFinite(v));
      const maxDiff = Math.max(...allYs.map((v) => Math.abs(v - preClose)), preClose * 0.004);
      const yMin = Number((preClose - maxDiff * 1.15).toFixed(2));
      const yMax = Number((preClose + maxDiff * 1.15).toFixed(2));

      return {
        ...chartAnim,
        tooltip: {
          trigger: 'axis',
          ...tooltipStyle,
          axisPointer: { type: 'cross' },
          formatter: (params) => {
            if (!Array.isArray(params) || params.length === 0) return '';
            const idx = params[0].dataIndex;
            const pt = pts[idx];
            if (!pt) return '';
            const diffPct = preClose > 0 ? ((pt.price - preClose) / preClose) * 100 : 0;
            const clr = diffPct >= 0 ? riseColor : fallColor;
            return `<div style="line-height:1.6">
              <div style="font-weight:700;margin-bottom:2px">${pt.time}</div>
              <div>${t('mk.ohlc.latest')}<strong style="color:${clr}">${pt.price.toFixed(2)}</strong>（<span style="color:${clr}">${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%</span>）</div>
              ${Number.isFinite(pt.avg) ? `<div>${t('mk.ohlc.avg')}<strong>${pt.avg.toFixed(2)}</strong></div>` : ''}
              <div>${t('mk.ohlc.volume')}<strong>${formatBigNumber(pt.volume)}</strong></div>
            </div>`;
          },
        },
        axisPointer: { link: [{ xAxisIndex: 'all' }] },
        grid: [
          { left: 6, right: 8, top: 14, height: '60%', containLabel: true },
          { left: 6, right: 8, top: '76%', height: '18%', containLabel: true },
        ],
        xAxis: [
          {
            type: 'category',
            data: times,
            boundaryGap: false,
            axisLine: { lineStyle: { color: gridColor } },
            axisTick: { show: false },
            axisLabel: { color: axisColor, fontSize: 10, interval: Math.max(1, Math.floor(times.length / 4)) },
          },
          {
            type: 'category',
            gridIndex: 1,
            data: times,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { show: false },
          },
        ],
        yAxis: [
          {
            type: 'value',
            min: yMin,
            max: yMax,
            splitNumber: 3,
            axisLabel: { color: axisColor, fontSize: 10 },
            splitLine: { lineStyle: { color: gridColor } },
          },
          {
            type: 'value',
            gridIndex: 1,
            splitNumber: 2,
            axisLabel: { show: false },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: t('mk.latest'),
            type: 'line',
            data: prices,
            showSymbol: false,
            lineStyle: { color: lineMainColor, width: 1.7 },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,102,214,0.12)' },
                  { offset: 1, color: 'rgba(0,0,0,0)' },
                ],
              },
            },
            markLine: {
              silent: true,
              symbol: 'none',
              label: { show: false },
              lineStyle: { type: 'dashed', color: axisColor, width: 1 },
              data: [{ yAxis: preClose }],
            },
          },
          {
            name: t('mk.avg'),
            type: 'line',
            data: avgs,
            showSymbol: false,
            lineStyle: { color: avgColor, width: 1.25 },
          },
          {
            name: t('mk.volume'),
            type: 'bar',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: vols,
            barMaxWidth: 4,
          },
        ],
      };
    }

    if (!klines || klines.length === 0) return null;
    const dates = klines.map((k) => k.date.slice(2));
    const ohlc = klines.map((k) => [k.open, k.close, k.low, k.high]);
    const vols = klines.map((k) => ({
      value: k.volume,
      itemStyle: { color: k.close >= k.open ? riseColor : fallColor },
    }));

    return {
      ...chartAnim,
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle,
        axisPointer: { type: 'cross' },
        formatter: (params) => {
          if (!Array.isArray(params) || params.length === 0) return '';
          const idx = params[0].dataIndex;
          const k = klines[idx];
          if (!k) return '';
          const prevClose = idx > 0 ? klines[idx - 1].close : k.open;
          const pct = prevClose > 0 ? ((k.close - prevClose) / prevClose) * 100 : 0;
          const clr = pct >= 0 ? riseColor : fallColor;
          return `<div style="line-height:1.65;min-width:136px">
            <div style="font-weight:700;margin-bottom:2px">${k.date}</div>
            <div>${t('mk.ohlc.open')}<strong>${k.open.toFixed(2)}</strong></div>
            <div>${t('mk.ohlc.close')}<strong style="color:${clr}">${k.close.toFixed(2)}</strong>（<span style="color:${clr}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</span>）</div>
            <div>${t('mk.ohlc.high')}<strong style="color:${riseColor}">${k.high.toFixed(2)}</strong></div>
            <div>${t('mk.ohlc.low')}<strong style="color:${fallColor}">${k.low.toFixed(2)}</strong></div>
            <div>${t('mk.ohlc.volume')}<strong>${formatBigNumber(k.volume)}</strong></div>
          </div>`;
        },
      },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { left: 6, right: 8, top: 14, height: '60%', containLabel: true },
        { left: 6, right: 8, top: '76%', height: '18%', containLabel: true },
      ],
      xAxis: [
        {
          type: 'category',
          data: dates,
          axisLine: { lineStyle: { color: gridColor } },
          axisTick: { show: false },
          axisLabel: { color: axisColor, fontSize: 10 },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: dates,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { show: false },
        },
      ],
      yAxis: [
        {
          type: 'value',
          scale: true,
          splitNumber: 3,
          axisLabel: { color: axisColor, fontSize: 10 },
          splitLine: { lineStyle: { color: gridColor } },
        },
        {
          type: 'value',
          gridIndex: 1,
          splitNumber: 2,
          axisLabel: { show: false },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: t('mk.kline'),
          type: 'candlestick',
          data: ohlc,
          itemStyle: {
            color: riseColor,
            color0: fallColor,
            borderColor: riseColor,
            borderColor0: fallColor,
          },
        },
        {
          name: t('mk.volume'),
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: vols,
        },
      ],
    };
  }, [chartTab, intraday, klines, isDark, riseColor, fallColor, lineMainColor, avgColor, gridColor, axisColor, motionFps]);

  const switchIndex = (delta) => {
    const nextPos = (idxPosition + delta + CORE_INDICES.length) % CORE_INDICES.length;
    setScrubIndex(null);
    setCurrentIdx(CORE_INDICES[nextPos]);
  };

  // 磁吸游标联动：手指在分时/K 线滑动时顶部现价像机械码表般跳变，松手还原最新价
  const activeScrub = useMemo(() => {
    if (scrubIndex === null) return null;
    if (chartTab === '1d' || chartTab === '5d') {
      const pt = intraday?.points?.[scrubIndex];
      if (!pt || !Number.isFinite(pt.price)) return null;
      const base = intraday?.preClose || quote?.preClose || pt.price;
      const diff = pt.price - base;
      const pct = base > 0 ? (diff / base) * 100 : 0;
      return { price: pt.price, change: diff, pct };
    }
    const bar = klines?.[scrubIndex];
    if (!bar || !Number.isFinite(bar.close)) return null;
    const prev = scrubIndex > 0 ? klines[scrubIndex - 1]?.close : bar.open;
    const diff = bar.close - (prev || bar.open);
    const pct = prev > 0 ? (diff / prev) * 100 : 0;
    return { price: bar.close, change: diff, pct };
  }, [scrubIndex, chartTab, intraday, klines, quote]);

  const shownPrice = activeScrub ? activeScrub.price : displayPrice;
  const shownPct = activeScrub ? activeScrub.pct : displayPct;
  const shownChange = activeScrub ? activeScrub.change : displayChange;
  const shownTone = !Number.isFinite(shownPct) || shownPct === 0 ? 'flat' : shownPct > 0 ? 'rise' : 'fall';

  const toggleStockSort = (key) => {
    setStockSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: 'desc' }
    );
  };

  return (
    <div className="subpage-shell">
      <header className="subpage-topbar-wrap">
        <GlassSurface pill lens rim={20} className="subpage-topbar-glass">
          <button type="button" className="subpage-back-btn" onClick={onBack} {...{ 'aria-label': t('mk.back') }}>
            <ChevronLeft size={20} strokeWidth={2.3} />
          </button>

          <div className="subpage-switcher">
            <button type="button" className="switcher-arrow" onClick={() => switchIndex(-1)} {...{ 'aria-label': t('mk.prevIndex') }}>
              <ChevronLeft size={16} />
            </button>
            <div className="subpage-title-stack">
              <span className="subpage-title">{currentIdx.name}</span>
              <span className="subpage-code tabular-nums">{currentIdx.code}</span>
            </div>
            <button type="button" className="switcher-arrow" onClick={() => switchIndex(1)} {...{ 'aria-label': t('mk.nextIndex') }}>
              <ChevronRight size={16} />
            </button>
          </div>

          <button
            type="button"
            className="subpage-back-btn"
            onClick={() => loadAll(currentIdx, chartTab)}
            {...{ 'aria-label': t('mk.refresh') }}
          >
            <RefreshCw size={16} className={loadingChart ? 'apple-spin' : ''} />
          </button>
        </GlassSurface>
      </header>

      <ProgressiveBlur position="top" className="pb-subpage" />
      <div className="subpage-scroll-area">
        <div className="subpage-scroll-inner">
          {/* 两段式 OHLC + 量额行情卡（绝不溢出卡片右边缘，磁吸游标联动滚动码表） */}
          <section className="apple-section-flat index-hero-card">
            <div className="index-hero-top">
              <div className={`index-hero-price tabular-nums text-${shownTone}`}>
                {Number.isFinite(shownPrice) ? (
                  <RollingNumber value={shownPrice.toFixed(2)} />
                ) : (
                  '--'
                )}
              </div>
              <div className="index-hero-badges">
                <span className={`stocks-solid-pill compact tone-${shownTone} tabular-nums`}>
                  {Number.isFinite(shownPct)
                    ? `${shownPct >= 0 ? '+' : ''}${shownPct.toFixed(2)}%`
                    : '--'}
                </span>
                <span className={`index-hero-diff tabular-nums text-${shownTone}`}>
                  {Number.isFinite(shownChange)
                    ? `${shownChange >= 0 ? '+' : ''}${shownChange.toFixed(2)}`
                    : ''}
                </span>
              </div>
            </div>

            <div className="index-ohlc-grid tabular-nums">
              <div className="ohlc-cell">
                <span>{t('mk.quote.high')}</span>
                <strong className="text-rise">{quote?.high ? quote.high.toFixed(2) : '--'}</strong>
              </div>
              <div className="ohlc-cell">
                <span>{t('mk.quote.open')}</span>
                <strong>{quote?.open ? quote.open.toFixed(2) : '--'}</strong>
              </div>
              <div className="ohlc-cell">
                <span>{t('mk.quote.vol')}</span>
                <strong>{quote?.volume ? formatBigNumber(quote.volume) : '--'}</strong>
              </div>
              <div className="ohlc-cell">
                <span>{t('mk.quote.low')}</span>
                <strong className="text-fall">{quote?.low ? quote.low.toFixed(2) : '--'}</strong>
              </div>
              <div className="ohlc-cell">
                <span>{t('mk.quote.prev')}</span>
                <strong>{quote?.preClose ? quote.preClose.toFixed(2) : '--'}</strong>
              </div>
              <div className="ohlc-cell">
                <span>{t('mk.quote.amount')}</span>
                <strong>{quote?.turnover ? formatBigNumber(quote.turnover) : '--'}</strong>
              </div>
            </div>
          </section>

        {/* 分时 / 五日 / 日K / 周K / 月K 图表 */}
        <section className="apple-section-flat index-chart-card">
          <div className="chart-head-row">
            <SegmentedControl
              layoutId="index-chart-tab"
              size="sm"
              fullWidth
              value={chartTab}
              onChange={setChartTab}
              options={CHART_TABS}
            />
          </div>
          <div className="index-chart-meta-row">
            <span className="chart-tradedate-note tabular-nums">
              {chartTab === '1d' && intraday.tradeDate
                ? t('mk.intraday.asOf', { date: intraday.tradeDate })
                : t('mk.index.liveTrend', { name: currentIdx.name })}
            </span>
            <DanmakuToggleButton
              enabled={danmakuEnabled}
              loading={danmakuStatus.loading}
              count={danmakuStatus.count}
              onToggle={setDanmakuEnabled}
            />
          </div>

          <div className="index-chart-canvas">
            <CommunityDanmakuOverlay
              enabled={danmakuEnabled}
              kind="index"
              id={currentIdx.id}
              code={currentIdx.code}
              name={currentIdx.name}
              onStatusChange={handleDanmakuStatus}
            />
            {loadingChart && !chartOption ? (
              <div className="skeleton-line" style={{ height: 268 }} />
            ) : chartOption ? (
              <LiteChart
                key={chartTab === '1d' || chartTab === '5d' ? 'idx-line' : 'idx-kline'}
                option={chartOption}
                style={{ height: 268 }}
                notMerge={false}
                onAxisHover={setScrubIndex}
                onAxisLeave={() => setScrubIndex(null)}
              />
            ) : (
              <div className="apple-empty-inline">{t('mk.index.noTrend')}</div>
            )}
          </div>
        </section>

        {/* 成分股排行 */}
        {currentIdx.boardCode && (
          <section className="apple-section-flat constituents-card">
            <div className="section-card-head">
              <h2 className="section-card-title">{t('mk.index.constituents')}</h2>
              <span className="section-card-note">{t('mk.index.constituentsNote')}</span>
            </div>

            <div className="constituent-header-row">
              <span>{t('mk.col.stock')}</span>
              <button type="button" onClick={() => toggleStockSort('price')}>
                {t('mk.col.latestPrice')} <ArrowUpDown size={11} />
              </button>
              <button type="button" onClick={() => toggleStockSort('changePercent')}>
                {t('mk.col.change')} <ArrowUpDown size={11} />
              </button>
              <button type="button" onClick={() => toggleStockSort('marketCap')}>
                {t('mk.col.marketCap')} <ArrowUpDown size={11} />
              </button>
            </div>

            {loadingStocks && stocks.length === 0 ? (
              <div className="skeleton-line" style={{ height: 140 }} />
            ) : (
              <div className="constituent-rows">
                {sortedStocks.map((st) => {
                  const tone = st.changePercent > 0 ? 'rise' : st.changePercent < 0 ? 'fall' : 'flat';
                  return (
                    <div key={st.rawCode || st.code} className="constituent-row tabular-nums">
                      <div className="constituent-name-col">
                        <span className="constituent-name">{st.name}</span>
                        <span className="constituent-code">{st.code}</span>
                      </div>
                      <span className={`constituent-val text-${tone}`}>
                        {Number.isFinite(st.price) ? st.price.toFixed(2) : '--'}
                      </span>
                      <span className={`constituent-val text-${tone}`}>
                        {Number.isFinite(st.changePercent)
                          ? `${st.changePercent > 0 ? '+' : ''}${st.changePercent.toFixed(2)}%`
                          : '--'}
                      </span>
                      <span className="constituent-cap">
                        {Number.isFinite(st.marketCap) ? t('mk.capYi', { value: st.marketCap.toFixed(2) }) : '--'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
        </div>
      </div>
    </div>
  );
}
