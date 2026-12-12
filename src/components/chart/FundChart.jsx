/**
 * FundChart - 基金走势与业绩对比图表
 * 支持「分时（基于前十大重仓股真实分钟走势加权）」+「净值走势（含成本线与动态盈亏）」+「业绩对比」
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import LiteChart from '../ui/LiteChart';
import SegmentedControl from '../ui/SegmentedControl';
import CommunityDanmakuOverlay, { DanmakuToggleButton } from './CommunityDanmakuOverlay';
import { fetchFundHistory } from '../../services/fundService';
import { fetchFundHoldings } from '../../services/fundProfileService';
import { fetchFundIntradayCurve } from '../../services/marketDataService';
import { syncFundSparklineFromCurve } from '../../services/sparklineService';
import { alignFundIntradayCurve } from '../../utils/sparklineAlign';
import useTradeStore from '../../store/useTradeStore';
import useSettingsStore from '../../store/useSettingsStore';
import { getLocale, t, useI18n } from '../../i18n';
import { calcPosition } from '../../utils/tradeEngine';

const PERIODS = [
  { key: 'intraday', labelKey: 'mk.tab.intraday', days: 1 },
  { key: '1w', labelKey: 'fc.period.week', days: 7 },
  { key: '1m', labelKey: 'fc.period.month', days: 30 },
  { key: '3m', labelKey: 'fc.period.quarter', days: 90 },
  { key: '6m', labelKey: 'fc.period.halfYear', days: 180 },
  { key: '1y', labelKey: 'fc.period.year', days: 365 },
  { key: '3y', labelKey: 'fc.period.year3', days: 1095 },
];

const EMPTY_ARR = [];

function getCutoffDateStr(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export default function FundChart({
  fundCode,
  fundName = '',
  costPrice,
  navDate,
  profile = null,
  holdings = null,
  stockRatio = null,
  targetChangePct = null,
  accountId = 'all',
}) {
  // 订阅语言变化：切换语言时图表文案即时刷新
  useI18n();
  const [chartMode, setChartMode] = useState('nav'); // 'nav' | 'compare'
  const [period, setPeriod] = useState('intraday');
  const [danmakuStatus, setDanmakuStatus] = useState({ loading: false, count: 0 });
  const [fallbackHistory, setFallbackHistory] = useState([]);
  const [intradayData, setIntradayData] = useState(null);
  const [intradayLoading, setIntradayLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const handleDanmakuStatus = useCallback((st) => setDanmakuStatus(st), []);
  const transactions = useTradeStore((s) => s.transactions);
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const danmakuEnabled = useSettingsStore((s) => s.danmakuEnabled);
  const setDanmakuEnabled = useSettingsStore((s) => s.setDanmakuEnabled);
  const isDark = effectiveTheme === 'dark';

  const chartAnim = useMemo(
    () =>
      motionFps === 'off'
        ? { animation: false }
        : {
            animation: true,
            animationDuration: 420,
            animationEasing: 'cubicOut',
            animationDurationUpdate: 380,
            animationEasingUpdate: 'cubicInOut',
          },
    [motionFps]
  );

  const profileTrend = profile?.netWorthTrend || EMPTY_ARR;
  const grandTotal = profile?.grandTotal || EMPTY_ARR;
  const hasCompareData = grandTotal.length > 0 && grandTotal[0]?.data?.length > 1;

  // 基金切换时重置分时缓存状态
  useEffect(() => {
    setIntradayData(null);
  }, [fundCode]);

  // 加载分时估算曲线（基于前十大重仓股真实分钟数据加权）
  useEffect(() => {
    if (!fundCode || chartMode !== 'nav' || period !== 'intraday') return;
    let cancelled = false;
    setIntradayLoading(true);

    (async () => {
      try {
        let sourceHoldings = Array.isArray(holdings) && holdings.length > 0 ? holdings : null;
        if (!sourceHoldings) {
          const fetched = await fetchFundHoldings(fundCode).catch(() => null);
          sourceHoldings = fetched?.items || fetched?.holdings || [];
        }
        const curve = await fetchFundIntradayCurve(fundCode, sourceHoldings, stockRatio);
        if (curve?.points?.length >= 4) {
          syncFundSparklineFromCurve(fundCode, curve);
        }
        if (!cancelled) {
          setIntradayData(curve || { date: '', points: [], basisCount: 0, totalWeight: 0 });
        }
      } catch {
        if (!cancelled) {
          setIntradayData({ date: '', points: [], basisCount: 0, totalWeight: 0 });
        }
      } finally {
        if (!cancelled) setIntradayLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fundCode, chartMode, period, holdings, stockRatio]);

  // 若 profile 暂未提供完整历史，回退请求东财分页接口
  useEffect(() => {
    if (!fundCode || period === 'intraday') return;
    if (profileTrend.length > 0) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const mappedPeriod = period === '6m' || period === '3y' ? '1y' : period;
    fetchFundHistory(fundCode, mappedPeriod)
      .then((data) => {
        if (!cancelled) {
          setFallbackHistory(data || []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fundCode, period, profileTrend.length]);

  // 切片后的净值走势数据
  const navSeriesData = useMemo(() => {
    if (period === 'intraday') return [];
    const source = profileTrend.length > 0 ? profileTrend : fallbackHistory;
    if (!source || source.length === 0) return [];
    const periodObj = PERIODS.find((p) => p.key === period) || PERIODS[3];
    const cutoff = getCutoffDateStr(periodObj.days);
    let sliced = source.filter((item) => item.date >= cutoff);
    if (navDate) {
      sliced = sliced.filter((item) => item.date <= navDate);
    }
    return sliced.length > 0 ? sliced : source.slice(-30);
  }, [profileTrend, fallbackHistory, period, navDate]);

  // 与列表页缩略图共享同一端值校准内核：确保详情分时红绿色与末点涨跌和盘中重仓估算 100% 一致
  const alignedIntraday = useMemo(
    () => alignFundIntradayCurve(intradayData, targetChangePct),
    [intradayData, targetChangePct]
  );

  // 分时重仓加权走势 ECharts Option
  const intradayChartOption = useMemo(() => {
    const pts = alignedIntraday?.points || [];
    if (pts.length === 0) return {};

    const times = pts.map((p) => p.time);
    const vals = pts.map((p) => p.pct);
    const lastVal = vals[vals.length - 1] ?? 0;
    const isUp = lastVal >= 0;
    const lineColor = isUp ? '#ff3b30' : '#34c759';
    const areaTop = isUp ? 'rgba(255, 59, 48, 0.24)' : 'rgba(52, 199, 89, 0.24)';
    const areaBot = isUp ? 'rgba(255, 59, 48, 0.01)' : 'rgba(52, 199, 89, 0.01)';

    const maxAbs = Math.max(0.4, ...vals.map((v) => Math.abs(v))) * 1.15;
    const axisColor = isDark ? 'rgba(235, 235, 245, 0.5)' : 'rgba(60, 60, 67, 0.55)';
    const splitColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(60, 60, 67, 0.08)';

    return {
      backgroundColor: 'transparent',
      ...chartAnim,
      grid: { left: 8, right: 10, top: 14, bottom: 24, containLabel: true },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: isDark ? 'rgba(28, 28, 30, 0.96)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(60, 60, 67, 0.16)',
        borderWidth: 1,
        textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
        formatter: (params) => {
          const p = params?.[0];
          if (!p) return '';
          const v = Number(p.value) || 0;
          const color = v >= 0 ? '#ff3b30' : '#34c759';
          const datePrefix = alignedIntraday?.date ? `${alignedIntraday.date} ` : '';
          return `<div style="font-size:11px;opacity:0.7;margin-bottom:3px">${datePrefix}${p.axisValue}</div>
                  ${t('fc.estTooltip')}<strong style="color:${color}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</strong>`;
        },
      },
      xAxis: {
        type: 'category',
        data: times,
        boundaryGap: false,
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          interval: Math.max(1, Math.floor(times.length / 4)),
          formatter: (v) => v,
        },
      },
      yAxis: {
        type: 'value',
        min: Number((-maxAbs).toFixed(2)),
        max: Number(maxAbs.toFixed(2)),
        axisLine: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          formatter: (val) => `${val > 0 ? '+' : ''}${Number(val).toFixed(2)}%`,
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      dataZoom: [],
      series: [
        {
          id: 'fund-main-curve',
          name: t('fc.est'),
          type: 'line',
          data: vals,
          smooth: false,
          symbol: 'none',
          lineStyle: { width: 2, color: lineColor },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: areaTop },
                { offset: 1, color: areaBot },
              ],
            },
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: axisColor, width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [alignedIntraday, isDark, chartAnim]);

  // 净值走势 ECharts Option
  const navChartOption = useMemo(() => {
    if (navSeriesData.length === 0) return {};

    const dates = navSeriesData.map((d) => d.date);
    const navValues = navSeriesData.map((d) => d.nav);
    const minNav = Math.min(...navValues);
    const maxNav = Math.max(...navValues);
    const padding = (maxNav - minNav) * 0.12 || 0.05;

    const firstNav = navValues[0];
    const lastNav = navValues[navValues.length - 1];
    const isUp = lastNav >= firstNav;
    const lineColor = isUp ? '#ff3b30' : '#34c759';
    const areaColorStart = isUp ? 'rgba(255, 59, 48, 0.24)' : 'rgba(52, 199, 89, 0.24)';
    const areaColorEnd = isUp ? 'rgba(255, 59, 48, 0.01)' : 'rgba(52, 199, 89, 0.01)';
    const axisColor = isDark ? 'rgba(235, 235, 245, 0.5)' : 'rgba(60, 60, 67, 0.55)';
    const splitColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(60, 60, 67, 0.08)';

    const markLineData = [];
    if (costPrice > 0) {
      markLineData.push({
        yAxis: costPrice,
        name: t('fc.costLine'),
        label: {
          show: true,
          formatter: t('fc.cost', { price: costPrice.toFixed(4) }),
          position: 'insideEndTop',
          color: '#007aff',
          fontSize: 11,
        },
        lineStyle: {
          color: '#007aff',
          type: 'dashed',
          width: 1.5,
        },
      });
    }

    return {
      backgroundColor: 'transparent',
      ...chartAnim,
      grid: { left: 6, right: 10, bottom: 26, top: 14, containLabel: true },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: isDark ? 'rgba(28, 28, 30, 0.96)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(60, 60, 67, 0.16)',
        borderWidth: 1,
        textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
        formatter: (params) => {
          const p = params[0];
          if (!p) return '';
          const nav = Number(p.value);
          const date = p.axisValue;

          const txsBeforeDate = transactions.filter(
            (tx) =>
              tx.fundCode === fundCode &&
              tx.status === 'confirmed' &&
              tx.confirmDate <= date &&
              (accountId === 'all' || (tx.accountId || 'alipay') === accountId)
          );

          let profitHtml = '';
          if (txsBeforeDate.length > 0) {
            const pos = calcPosition(txsBeforeDate, nav, 0);
            if (pos.totalShares > 0) {
              const profitVal = pos.holdingProfit;
              const profitColor = profitVal >= 0 ? '#ff3b30' : '#34c759';
              const sign = profitVal >= 0 ? '+' : '';
              profitHtml = `<br/>${t('fc.pnlLine')}<span style="color:${profitColor};font-weight:700">${sign}¥${profitVal.toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`;
            }
          }

          return `<div style="font-size:11px;opacity:0.7;margin-bottom:3px">${date}</div>
                  ${t('fc.navLine')}<span style="color:${lineColor};font-weight:700">${nav.toFixed(4)}</span>
                  ${profitHtml}`;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          interval: 'auto',
          formatter: (value) => {
            const parts = String(value).split('-');
            return parts.length === 3 ? `${parts[1]}/${parts[2]}` : value;
          },
        },
        axisTick: { show: false },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        min: (minNav - padding).toFixed(4),
        max: (maxNav + padding).toFixed(4),
        axisLine: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          formatter: (val) => Number(val).toFixed(3),
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }],
      series: [
        {
          id: 'fund-main-curve',
          name: t('fc.nav'),
          type: 'line',
          data: navValues,
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 2.2, color: lineColor },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: areaColorStart },
                { offset: 1, color: areaColorEnd },
              ],
            },
          },
          markLine:
            markLineData.length > 0
              ? { silent: true, symbol: 'none', label: { show: true }, data: markLineData, animation: false }
              : { silent: true, symbol: 'none', label: { show: false }, data: [] },
        },
      ],
    };
  }, [navSeriesData, costPrice, transactions, fundCode, accountId, isDark, chartAnim]);

  // 累计收益对比 ECharts Option（本基金 vs 同类平均 vs 沪深300）
  const compareChartOption = useMemo(() => {
    if (!hasCompareData) return {};
    const palette = ['#007aff', '#ff9500', '#34c759'];
    const dates = grandTotal[0].data.map((pt) => pt.date);
    const axisColor = isDark ? 'rgba(235, 235, 245, 0.5)' : 'rgba(60, 60, 67, 0.55)';
    const splitColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(60, 60, 67, 0.08)';

    return {
      backgroundColor: 'transparent',
      ...chartAnim,
      legend: {
        top: 0,
        textStyle: { color: isDark ? '#c7c7cc' : '#3c3c43', fontSize: 11 },
        itemWidth: 12,
        itemHeight: 8,
      },
      grid: { left: 6, right: 10, bottom: 26, top: 32, containLabel: true },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: isDark ? 'rgba(28, 28, 30, 0.96)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(60, 60, 67, 0.16)',
        borderWidth: 1,
        textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
        valueFormatter: (v) => `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`,
      },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          formatter: (value) => {
            const parts = String(value).split('-');
            return parts.length === 3 ? `${parts[1]}/${parts[2]}` : value;
          },
        },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          color: axisColor,
          fontSize: 10,
          formatter: (val) => `${val}%`,
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: grandTotal.slice(0, 3).map((s, idx) => ({
        name: s.name || t('fc.curve', { index: idx + 1 }),
        type: 'line',
        smooth: true,
        symbol: 'none',
        lineStyle: { width: idx === 0 ? 2.4 : 1.6, color: palette[idx % palette.length] },
        itemStyle: { color: palette[idx % palette.length] },
        data: s.data.map((pt) => pt.value),
      })),
    };
  }, [grandTotal, hasCompareData, isDark, chartAnim]);

  if (!fundCode) return null;

  const returns = profile?.returns;
  const returnItems = [
    { label: t('fc.range.1m'), val: returns?.m1 },
    { label: t('fc.range.3m'), val: returns?.m3 },
    { label: t('fc.range.6m'), val: returns?.m6 },
    { label: t('fc.range.1y'), val: returns?.y1 },
  ];

  const isIntraday = chartMode === 'nav' && period === 'intraday';
  const intradayPts = alignedIntraday?.points || [];
  const activePeriodIdx = Math.max(
    0,
    PERIODS.findIndex((p) => p.key === period)
  );
  const activeLineOption = isIntraday
    ? intradayPts.length > 0
      ? intradayChartOption
      : null
    : navSeriesData.length > 0
      ? navChartOption
      : null;

  return (
    <div className="chart-container">
      {/* 模式切换与时间段切换（纯 GPU 非线性滑动胶囊） */}
      <div className="chart-toolbar chart-toolbar-wrap">
        <div className="chart-mode-row">
          <SegmentedControl
            {...{ 'aria-label': t('fc.aria.mode') }}
            size="sm"
            value={chartMode}
            onChange={(next) => {
              if (next === 'compare' && !hasCompareData) return;
              setChartMode(next);
            }}
            options={[
              { value: 'nav', label: t('fc.mode.line') },
              { value: 'compare', label: t('fc.mode.compare') },
            ]}
          />
          <DanmakuToggleButton
            enabled={danmakuEnabled}
            loading={danmakuStatus.loading}
            count={danmakuStatus.count}
            onToggle={setDanmakuEnabled}
          />
        </div>

        {isIntraday && alignedIntraday?.date && (
          <div className="chart-tradedate-note num-tabular">
            {alignedIntraday.date} ·{' '}
            {alignedIntraday.basisCount > 0
              ? (alignedIntraday.calibrated
                  ? t('fc.aligned.basisCalibrated', { count: alignedIntraday.basisCount })
                  : t('fc.aligned.basis', { count: alignedIntraday.basisCount }))
              : t('fc.aligned.default')}
          </div>
        )}

        {chartMode === 'nav' && (
          <div
            className="period-tabs period-tabs-grid"
            role="tablist"
            {...{ 'aria-label': t('fc.aria.period') }}
            style={{ '--period-count': PERIODS.length, '--period-index': activePeriodIdx }}
          >
            <span className="period-tab-thumb" aria-hidden="true" />
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                role="tab"
                aria-selected={period === p.key}
                className={`period-tab ${period === p.key ? 'active' : ''}`}
                onClick={() => setPeriod(p.key)}
              >
                {t(p.labelKey)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 图表区：同实例曲线平滑非线性形变过渡（分时 / 周 / 月 / 季 / 半年 / 一年 / 三年） */}
      <div className="chart-wrapper">
        <CommunityDanmakuOverlay
          enabled={danmakuEnabled}
          kind="fund"
          code={fundCode}
          name={fundName}
          onStatusChange={handleDanmakuStatus}
        />
        {chartMode === 'compare' ? (
          hasCompareData ? (
            <LiteChart
              key="compare-chart"
              option={compareChartOption}
              style={{ height: '100%', width: '100%' }}
              notMerge={true}
            />
          ) : (
            <div className="chart-empty">{t('fc.emptyCompare')}</div>
          )
        ) : activeLineOption ? (
          <LiteChart
            key="nav-curve-chart"
            option={activeLineOption}
            style={{ height: '100%', width: '100%' }}
            notMerge={false}
          />
        ) : isIntraday && intradayLoading ? (
          <div className="chart-loading">
            <div className="loading-spinner"></div>
            <span>{t('fc.composing')}</span>
          </div>
        ) : isIntraday ? (
          <div className="chart-empty">
            {t('fc.noIntraday')}
          </div>
        ) : loading ? (
          <div className="chart-loading">
            <div className="loading-spinner"></div>
            <span>{t('fc.loadingHist')}</span>
          </div>
        ) : (
          <div className="chart-empty">{t('fc.emptyChart')}</div>
        )}
      </div>

      {/* 阶段收益率与同类排名 */}
      {returns && (
        <div className="stage-returns-section">
          <div className="stage-returns-grid">
            {returnItems.map((item) => {
              const hasVal = item.val !== null && item.val !== undefined;
              const isRise = hasVal && item.val >= 0;
              return (
                <div key={item.label} className="stage-return-item">
                  <span className="stage-return-label">{item.label}</span>
                  <span
                    className={`stage-return-val num-tabular ${
                      !hasVal ? 'text-muted' : isRise ? 'text-rise' : 'text-fall'
                    }`}
                  >
                    {!hasVal ? '--' : `${isRise ? '+' : ''}${item.val.toFixed(2)}%`}
                  </span>
                </div>
              );
            })}
          </div>
          {profile?.similarRankPercent !== null && profile?.similarRankPercent !== undefined && (
            <div className="similar-rank-pill">
              {t('fc.beat')}{' '}
              <strong className="num-tabular">{profile.similarRankPercent.toFixed(1)}%</strong>{' '}
              {t('fc.beatTail')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
