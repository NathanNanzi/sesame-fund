/**
 * SectorDetailPage — 板块全屏详情页（完整 4 周期：分时 / 五日 / 120天日K / 60周周K）
 * 使用实测验证的腾讯 newkline/newkline 接口，彻底解决板块历史走势只有 1 天的问题
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { ChevronLeft, Star, ArrowUpDown } from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import SegmentedControl from '../ui/SegmentedControl';
import LiteChart from '../ui/LiteChart';
import ProgressiveBlur from '../ui/ProgressiveBlur';
import CommunityDanmakuOverlay, { DanmakuToggleButton } from '../chart/CommunityDanmakuOverlay';
import useSettingsStore from '../../store/useSettingsStore';
import useFundStore from '../../store/useFundStore';
import {
  fetchSectorIntraday,
  fetchSectorKline,
  fetchBoardConstituents,
  batchFetchFundMultiPeriods,
  formatBigNumber,
} from '../../services/marketDataService';
import { searchFund, fetchFundInfo } from '../../services/fundService';
import { formatSignedPct } from '../../utils/portfolioMetrics';

const SECTOR_CHART_TABS = [
  { value: '1d', label: '分时' },
  { value: '5d', label: '五日' },
  { value: 'day', label: '日K' },
  { value: 'week', label: '周K' },
];

export default function SectorDetailPage({ sector, onBack, onSelectFund, onNotify }) {
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const danmakuEnabled = useSettingsStore((s) => s.danmakuEnabled);
  const setDanmakuEnabled = useSettingsStore((s) => s.setDanmakuEnabled);
  const isDark = effectiveTheme === 'dark';

  const watchFunds = useFundStore((s) => s.funds);
  const addFund = useFundStore((s) => s.addFund);

  const [chartTab, setChartTab] = useState('1d');
  const [danmakuStatus, setDanmakuStatus] = useState({ loading: false, count: 0 });
  const handleDanmakuStatus = useCallback((st) => setDanmakuStatus(st), []);
  const [intraday, setIntraday] = useState({ preClose: null, points: [] });
  const [klines, setKlines] = useState([]);
  const [loadingChart, setLoadingChart] = useState(true);

  const [subTab, setSubTab] = useState('funds');
  const [sectorFunds, setSectorFunds] = useState([]);
  const [fundPeriods, setFundPeriods] = useState({});
  const [loadingFunds, setLoadingFunds] = useState(true);

  const [stocks, setStocks] = useState([]);
  const [loadingStocks, setLoadingStocks] = useState(true);
  const [stockSort, setStockSort] = useState({ key: 'changePercent', dir: 'desc' });

  const watchSet = useMemo(() => new Set(watchFunds.map((f) => f.code)), [watchFunds]);

  // 按需拉取分时 / 五日 / 日K (120根) / 周K (60根)
  useEffect(() => {
    if (!sector?.code) return;
    let alive = true;
    setLoadingChart(true);

    const run = async () => {
      if (chartTab === '1d') {
        const res = await fetchSectorIntraday(sector.code, 1);
        if (alive) setIntraday(res);
      } else if (chartTab === '5d') {
        const res = await fetchSectorIntraday(sector.code, 5);
        if (alive) setIntraday(res);
      } else if (chartTab === 'day') {
        const res = await fetchSectorKline(sector.code, 'day', 120);
        if (alive) setKlines(res);
      } else {
        const res = await fetchSectorKline(sector.code, 'week', 60);
        if (alive) setKlines(res);
      }
      if (alive) setLoadingChart(false);
    };
    run();
    return () => {
      alive = false;
    };
  }, [sector?.code, chartTab]);

  // 关联公募基金
  useEffect(() => {
    if (!sector?.name) return;
    let alive = true;
    setLoadingFunds(true);
    const cleanKeyword = sector.name.replace(/[ⅠⅡⅢⅣ]+$/g, '').trim();
    searchFund(cleanKeyword)
      .then(async (list) => {
        if (!alive) return;
        const sliced = (list || []).slice(0, 12);
        setSectorFunds(sliced);
        setLoadingFunds(false);
        const periods = await batchFetchFundMultiPeriods(sliced.map((f) => f.code));
        if (alive) setFundPeriods(periods);
      })
      .catch(() => {
        if (alive) {
          setSectorFunds([]);
          setLoadingFunds(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [sector?.name]);

  // 成分股
  useEffect(() => {
    if (!sector?.code) return;
    let alive = true;
    setLoadingStocks(true);
    fetchBoardConstituents(sector.code, 'priceRatio', 'down', 30)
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
  }, [sector?.code]);

  const sortedStocks = useMemo(() => {
    const dir = stockSort.dir === 'asc' ? 1 : -1;
    return [...stocks].sort(
      (a, b) => ((a[stockSort.key] ?? -Infinity) - (b[stockSort.key] ?? -Infinity)) * dir
    );
  }, [stocks, stockSort]);

  const riseColor = isDark ? '#ff564e' : '#d7261e';
  const fallColor = isDark ? '#30d158' : '#057a44';
  const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(60,60,67,0.09)';
  const axisColor = isDark ? '#98989f' : '#595962';

  const chartOption = useMemo(() => {
    const tooltipStyle = {
      backgroundColor: isDark ? 'rgba(28,28,30,0.96)' : 'rgba(255,255,255,0.96)',
      borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(60,60,67,0.16)',
      borderWidth: 1,
      textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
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
      const pre = intraday.preClose || pts[0].price;
      const isUp = pts[pts.length - 1].price >= pre;
      const mainColor = isUp ? riseColor : fallColor;
      const times = pts.map((p) => p.time);
      const pcts = pts.map((p) => Number((((p.price - pre) / pre) * 100).toFixed(2)));

      return {
        ...chartAnim,
        tooltip: {
          trigger: 'axis',
          ...tooltipStyle,
          valueFormatter: (v) => `${v >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`,
        },
        grid: { left: 6, right: 10, top: 14, bottom: 24, containLabel: true },
        xAxis: {
          type: 'category',
          data: times,
          boundaryGap: false,
          axisLine: { lineStyle: { color: gridColor } },
          axisTick: { show: false },
          axisLabel: { color: axisColor, fontSize: 10, interval: Math.max(1, Math.floor(times.length / 4)) },
        },
        yAxis: {
          type: 'value',
          scale: true,
          splitNumber: 3,
          axisLabel: { color: axisColor, fontSize: 10, formatter: (v) => `${v > 0 ? '+' : ''}${v}%` },
          splitLine: { lineStyle: { color: gridColor } },
        },
        series: [
          {
            name: chartTab === '1d' ? '当日涨幅' : '五日走势',
            type: 'line',
            data: pcts,
            showSymbol: false,
            lineStyle: { color: mainColor, width: 1.8 },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: isUp ? 'rgba(215,38,30,0.22)' : 'rgba(5,122,68,0.22)' },
                  { offset: 1, color: 'rgba(0,0,0,0)' },
                ],
              },
            },
            markLine: {
              silent: true,
              symbol: 'none',
              label: { show: false },
              lineStyle: { type: 'dashed', color: axisColor, width: 1 },
              data: [{ yAxis: 0 }],
            },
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
            <div>开盘：<strong>${k.open.toFixed(2)}</strong></div>
            <div>收盘：<strong style="color:${clr}">${k.close.toFixed(2)}</strong>（<span style="color:${clr}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</span>）</div>
            <div>最高：<strong style="color:${riseColor}">${k.high.toFixed(2)}</strong></div>
            <div>最低：<strong style="color:${fallColor}">${k.low.toFixed(2)}</strong></div>
            <div>成交量：<strong>${formatBigNumber(k.volume)}</strong></div>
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
          name: chartTab === 'day' ? '日K' : '周K',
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
          name: '成交量',
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: vols,
        },
      ],
    };
  }, [chartTab, intraday, klines, isDark, riseColor, fallColor, gridColor, axisColor, motionFps]);

  const handleOpenFund = async (item) => {
    const existing = watchFunds.find((f) => f.code === item.code);
    if (existing) {
      onSelectFund?.(existing);
      return;
    }
    const info = await fetchFundInfo(item.code);
    onSelectFund?.(info || item);
  };

  const handleStarFund = async (e, item) => {
    e.stopPropagation();
    if (watchSet.has(item.code)) {
      onNotify?.('已在自选列表中');
      return;
    }
    const info = await fetchFundInfo(item.code);
    if (info) {
      addFund(info);
      onNotify?.(`已加自选：${info.name}`);
    }
  };

  const mainTone =
    !Number.isFinite(sector?.changePercent) || sector.changePercent === 0
      ? 'flat'
      : sector.changePercent > 0
        ? 'rise'
        : 'fall';

  return (
    <div className="subpage-shell">
      <header className="subpage-topbar-wrap">
        <GlassSurface pill lens rim={20} className="subpage-topbar-glass">
          <button type="button" className="subpage-back-btn" onClick={onBack} aria-label="返回">
            <ChevronLeft size={20} strokeWidth={2.3} />
          </button>
          <div className="subpage-title-stack">
            <span className="subpage-title">{sector?.name || '板块详情'}</span>
            <span className="subpage-code">实时板块 · 120日历史走势</span>
          </div>
          <div style={{ width: 34 }} />
        </GlassSurface>
      </header>

      <ProgressiveBlur position="top" className="pb-subpage" />
      <div className="subpage-scroll-area">
        <div className="subpage-scroll-inner">
          <section className="apple-section-flat sector-hero-card">
          <div className="sector-hero-stat">
            <span className="sector-hero-label">当日涨幅</span>
            <span className={`sector-hero-big tabular-nums text-${mainTone}`}>
              {Number.isFinite(sector?.changePercent)
                ? `${sector.changePercent > 0 ? '+' : ''}${sector.changePercent.toFixed(2)}%`
                : '--'}
            </span>
          </div>
          <div className="sector-hero-stat">
            <span className="sector-hero-label">换手率</span>
            <span className="sector-hero-mid tabular-nums">
              {Number.isFinite(sector?.turnoverRate) ? `${sector.turnoverRate.toFixed(2)}%` : '--'}
            </span>
          </div>
          <div className="sector-hero-stat">
            <span className="sector-hero-label">领涨个股</span>
            <span className="sector-hero-mid">
              {sector?.leadStock ? sector.leadStock.name : '--'}
            </span>
          </div>
        </section>

        {/* 分时 / 五日 / 日K / 周K */}
        <section className="apple-section-flat index-chart-card">
          <SegmentedControl
            layoutId="sector-chart-tab"
            size="sm"
            fullWidth
            value={chartTab}
            onChange={setChartTab}
            options={SECTOR_CHART_TABS}
          />
          <div className="index-chart-meta-row">
            <span className="chart-tradedate-note tabular-nums">
              {chartTab === '1d' && intraday.tradeDate
                ? `最近交易日分时：${intraday.tradeDate}`
                : `${sector?.name || '板块'}实时走势`}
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
              kind="sector"
              code={sector?.code || ''}
              name={sector?.name || ''}
              fallbackFundCode={sectorFunds[0]?.code || ''}
              fallbackFundName={sectorFunds[0]?.name || ''}
              fallbackStockCode={stocks[0]?.code || sector?.leadStock?.code || ''}
              fallbackStockName={stocks[0]?.name || sector?.leadStock?.name || ''}
              onStatusChange={handleDanmakuStatus}
            />
            {loadingChart && !chartOption ? (
              <div className="skeleton-line" style={{ height: 248 }} />
            ) : chartOption ? (
              <LiteChart
                key={chartTab === '1d' || chartTab === '5d' ? 'sec-line' : 'sec-kline'}
                option={chartOption}
                style={{ height: 248 }}
                notMerge={false}
              />
            ) : (
              <div className="apple-empty-inline">暂未返回走势数据</div>
            )}
          </div>
        </section>

        {/* 板块基金 / 成分股 */}
        <section className="apple-section-flat constituents-card">
          <div className="sector-subtab-bar">
            <SegmentedControl
              layoutId="sector-content-tab"
              size="sm"
              fullWidth
              value={subTab}
              onChange={setSubTab}
              options={[
                { value: 'funds', label: `板块基金 ${sectorFunds.length}` },
                { value: 'stocks', label: `成分股 ${stocks.length}` },
              ]}
            />
          </div>

          {subTab === 'funds' ? (
            loadingFunds && sectorFunds.length === 0 ? (
              <div className="skeleton-line" style={{ height: 140 }} />
            ) : sectorFunds.length === 0 ? (
              <div className="apple-empty-inline">未检索到同名主题公募基金</div>
            ) : (
              <div className="sector-fund-table">
                <div className="sector-fund-head">
                  <span>基金名称</span>
                  <span>近1周</span>
                  <span>近1月</span>
                  <span>近1年</span>
                  <span>自选</span>
                </div>
                {sectorFunds.map((f) => {
                  const p = fundPeriods[f.code];
                  const starred = watchSet.has(f.code);
                  return (
                    <div
                      key={f.code}
                      className="sector-fund-row tabular-nums"
                      onClick={() => handleOpenFund(f)}
                    >
                      <div className="sector-fund-name-col">
                        <span className="sector-fund-name">{f.name}</span>
                        <span className="sector-fund-code">{f.code}</span>
                      </div>
                      <span className={p?.w1 > 0 ? 'text-rise' : p?.w1 < 0 ? 'text-fall' : 'text-flat'}>
                        {formatSignedPct(p?.w1)}
                      </span>
                      <span className={p?.m1 > 0 ? 'text-rise' : p?.m1 < 0 ? 'text-fall' : 'text-flat'}>
                        {formatSignedPct(p?.m1)}
                      </span>
                      <span className={p?.y1 > 0 ? 'text-rise' : p?.y1 < 0 ? 'text-fall' : 'text-flat'}>
                        {formatSignedPct(p?.y1)}
                      </span>
                      <button
                        type="button"
                        className={`star-mini-btn ${starred ? 'active' : ''}`}
                        onClick={(e) => handleStarFund(e, f)}
                        aria-label={starred ? '已加自选' : '加入自选'}
                      >
                        <Star size={15} fill={starred ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <>
              <div className="constituent-header-row">
                <span>股票名称</span>
                <button
                  type="button"
                  onClick={() =>
                    setStockSort((s) => ({
                      key: 'price',
                      dir: s.key === 'price' && s.dir === 'desc' ? 'asc' : 'desc',
                    }))
                  }
                >
                  最新价 <ArrowUpDown size={11} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStockSort((s) => ({
                      key: 'changePercent',
                      dir: s.key === 'changePercent' && s.dir === 'desc' ? 'asc' : 'desc',
                    }))
                  }
                >
                  涨跌幅 <ArrowUpDown size={11} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStockSort((s) => ({
                      key: 'marketCap',
                      dir: s.key === 'marketCap' && s.dir === 'desc' ? 'asc' : 'desc',
                    }))
                  }
                >
                  市值 <ArrowUpDown size={11} />
                </button>
              </div>
              {loadingStocks && stocks.length === 0 ? (
                <div className="skeleton-line" style={{ height: 140 }} />
              ) : (
                <div className="constituent-rows">
                  {sortedStocks.map((st) => {
                    const tone =
                      st.changePercent > 0 ? 'rise' : st.changePercent < 0 ? 'fall' : 'flat';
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
                          {Number.isFinite(st.marketCap) ? `${st.marketCap.toFixed(2)}亿` : '--'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
        </div>
      </div>
    </div>
  );
}
