/**
 * ProfitAnalysisPage — 全屏苹果「股市 + iOS 26 液态玻璃」风格盈亏分析中心
 * 由「持有」页点击「今日盈亏 >」推入，提供 7 大维度深度归因分析：
 *   1. 5 档周期切换（当日 / 本周 / 本月 / 今年 / 全部）+ 账户切换 + 隐私掩码
 *   2. 组合收益走势 vs 基准指数（上证 / 沪深300 / 创业板 / 科创50）双线交互图 + 超额 Alpha
 *   3. 全市场{t('pa.publicFunds')}真实分位表现条（基于全市场公募净值涨跌分布，零虚假用户排名）
 *   4. 盈亏日历（日 / 月 / 年 + 金额 ↔ 收益率双模切换 + 同期上证指数对比）
 *   5. 本期盈亏明细排行（盈利 TOP5 / 亏损 TOP5 切换 + 比例进度条 + 展开全部）
 *   6. 持仓分布三维度环形图（按基金 / 按板块赛道 / 按资产类型，完整金额不缩略）
 *   7. 账户重仓股穿透排行（隐含占比 + 实时当日涨跌 + 关联基金一键展开钻取）
 */

import { useState, useMemo, useEffect, useCallback, memo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ArrowLeftRight,
  TrendingUp,
  PieChart as PieChartIcon,
  Layers,
  Award,
} from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import ProgressiveBlur from '../ui/ProgressiveBlur';
import SegmentedControl from '../ui/SegmentedControl';
import LiteChart from '../ui/LiteChart';
import { getLocale, t, useI18n } from '../../i18n';
import RollingNumber from '../ui/RollingNumber';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useSettingsStore from '../../store/useSettingsStore';
import { fetchFundProfile, todayChinaDateStr } from '../../services/fundProfileService';
import { fetchFundHistory } from '../../services/fundService';
import {
  fetchIndexIntraday,
  fetchIndexKline,
  fetchMarketFundDistribution,
  getCachedFundDistribution,
} from '../../services/marketDataService';
import {
  getCachedFundSparklines,
  batchFetchFundSparklines,
} from '../../services/sparklineService';
import { computeHoldingsXRayData } from '../../services/fundAnalyticsEngine';
import { fetchStockQuotes } from '../../services/stockQuoteService';
import {
  computeHoldingRow,
  summarizePortfolio,
  formatSignedPct,
  formatSignedMoney,
  formatMoney,
} from '../../utils/portfolioMetrics';
import {
  ANALYSIS_PERIODS,
  BENCHMARK_OPTIONS,
  buildDailyPortfolioSeries,
  computePeriodPerformance,
  computeMarketPercentile,
  computeAllocationDistributions,
} from '../../utils/profitAnalysisCore';

const WEEKDAY_KEYS = [
  'pa.wd.mon',
  'pa.wd.tue',
  'pa.wd.wed',
  'pa.wd.thu',
  'pa.wd.fri',
  'pa.wd.sat',
  'pa.wd.sun',
];
const CAL_VIEW_OPTIONS = [
  { value: 'day', labelKey: 'pa.calview.day' },
  { value: 'month', labelKey: 'pa.calview.month' },
  { value: 'year', labelKey: 'pa.calview.year' },
];

const PERIOD_LABEL_MAP = {
  day: 'pa.period.day',
  week: 'pa.period.week',
  month: 'pa.period.month',
  ytd: 'pa.period.ytd',
  all: 'pa.period.all',
};

/** 月份短名：中文「1月」、英文「Jan」，避免写死中文月份表 */
function monthShortLabel(locale, monthIndex) {
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2020, monthIndex, 1))
    );
  } catch {
    return String(monthIndex + 1);
  }
}

/** 年月：中文「2026年12月」、英文「Dec 2026」 */
function yearMonthLabel(locale, year, monthIndex) {
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, monthIndex, 1)));
  } catch {
    return `${year}/${monthIndex + 1}`;
  }
}

/** 年份标签：中文「2026年」、英文「2026」 */
function yearLabel(locale, year) {
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', timeZone: 'UTC' }).format(
      new Date(Date.UTC(year, 0, 1))
    );
  } catch {
    return String(year);
  }
}

function toneOf(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || Math.abs(num) < 0.0001) return 'flat';
  return num > 0 ? 'rise' : 'fall';
}

function formatFullPnl(val, withComma = false) {
  const num = Number(val) || 0;
  const abs = Math.abs(num);
  if (abs < 0.005) return '0';
  const sign = num > 0 ? '+' : '-';
  if (abs < 100) return `${sign}${abs.toFixed(2)}`;
  const rounded = Math.round(abs);
  const formatted = withComma ? rounded.toLocaleString('zh-CN') : String(rounded);
  return `${sign}${formatted}`;
}

function formatCellRate(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '--';
  if (Math.abs(num) < 0.005) return '0.00%';
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
}

function getPnlLenTier(text) {
  const len = String(text || '').length;
  if (len <= 4) return 's';
  if (len === 5) return 'm';
  if (len === 6) return 'l';
  if (len === 7) return 'xl';
  if (len === 8) return 'xxl';
  return 'xxxl';
}

function DonutDimensionBlock({
  title,
  countNum,
  countUnit,
  items,
  isDark,
  motionFps,
  privacyMode,
  onClickItem,
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded ? items : items.slice(0, 5);
  const hiddenCount = Math.max(0, items.length - 5);

  const donutOption = useMemo(() => {
    const borderCol = isDark ? '#1c1c1e' : '#ffffff';
    return {
      animation: motionFps !== 'off',
      animationDuration: 460,
      animationEasing: 'cubicOut',
      tooltip: { show: false },
      series: [
        {
          type: 'pie',
          radius: ['60%', '88%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: false,
          padAngle: items.length > 1 ? 2 : 0,
          itemStyle: {
            borderRadius: 4,
            borderColor: borderCol,
            borderWidth: items.length > 1 ? 1.2 : 0,
          },
          label: { show: false },
          emphasis: { scale: false },
          data:
            items.length > 0
              ? items.map((it) => ({
                  name: it.name,
                  value: it.value,
                  itemStyle: { color: it.color },
                }))
              : [{ name: t('pa.none'), value: 1, itemStyle: { color: isDark ? '#2c2c2e' : '#e5e5ea' } }],
        },
      ],
    };
  }, [items, isDark, motionFps]);

  return (
    <div className="pa-donut-block">
      <div className="pa-donut-visual">
        <LiteChart
          option={donutOption}
          style={{ width: 104, height: 104 }}
          notMerge
        />
        <div className="pa-donut-center">
          <span className="pa-donut-center-num num-tabular">{countNum}</span>
          <span className="pa-donut-center-unit">{countUnit}</span>
        </div>
      </div>

      <div className="pa-donut-legend">
        <div className="pa-donut-dim-title">{title}</div>
        {visibleItems.map((it) => {
          const clickable = Boolean(onClickItem && it.fund);
          const Tag = clickable ? 'button' : 'div';
          return (
            <Tag
              key={it.code || it.name}
              {...(clickable
                ? {
                    type: 'button',
                    onClick: () => onClickItem(it.fund),
                    className: 'pa-donut-row is-clickable spring-press',
                  }
                : { className: 'pa-donut-row' })}
            >
              <span className="pa-donut-dot" style={{ background: it.color }} />
              <span className="pa-donut-name-col">
                <span className="pa-donut-name">{it.name}</span>
                <span className="pa-donut-amt num-tabular">
                  {privacyMode ? '****' : `¥${formatMoney(it.value)}`}
                </span>
              </span>
              <span className="pa-donut-pct num-tabular">{it.pct.toFixed(2)}%</span>
            </Tag>
          );
        })}

        {hiddenCount > 0 && (
          <button
            type="button"
            className="pa-expand-inline-btn"
            onClick={() => setExpanded((v) => !v)}
          >
            <span>{expanded ? t('pa.collapse') : t('pa.expandHidden', { count: hiddenCount })}</span>
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
      </div>
    </div>
  );
}

function ProfitAnalysisPage({ onBack, onSelectFund }) {
  // 订阅语言变化：切换语言时本页文案、日期与月份格式同步刷新
  const { locale } = useI18n();
  const { accounts, selectedAccountId, selectAccount } = useAccountStore();
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const getPosition = useTradeStore((s) => s.getPosition);
  const getHeldFundsMeta = useTradeStore((s) => s.getHeldFundsMeta);
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const isDark = effectiveTheme === 'dark';

  const todayStr = useMemo(() => todayChinaDateStr(), []);
  const nowDate = useMemo(() => new Date(), []);
  const thisYear = nowDate.getFullYear();

  const [privacyMode, setPrivacyMode] = useState(
    () => localStorage.getItem('portfolio-privacy') === 'true'
  );
  const [period, setPeriod] = useState('day'); // 'day' | 'week' | 'month' | 'ytd' | 'all'
  const [benchmarkId, setBenchmarkId] = useState('sh000001');
  const [hoverIdx, setHoverIdx] = useState(null);

  // 盈亏榜状态
  const [rankTab, setRankTab] = useState('gainers'); // 'gainers' | 'losers'
  const [rankExpanded, setRankExpanded] = useState(false);

  // 嵌入式盈亏日历状态
  const [calViewMode, setCalViewMode] = useState('day'); // 'day' | 'month' | 'year'
  const [calMetricMode, setCalMetricMode] = useState('money'); // 'money' | 'rate'
  const [calYear, setCalYear] = useState(thisYear);
  const [calMonth, setCalMonth] = useState(nowDate.getMonth());
  const [calYearEnd, setCalYearEnd] = useState(thisYear);
  const [calSelectedDate, setCalSelectedDate] = useState(todayStr);

  // 异步数据状态
  const [histories, setHistories] = useState({});
  const [loadingHist, setLoadingHist] = useState(false);
  const [sparkMap, setSparkMap] = useState(() => getCachedFundSparklines());
  const [benchIntraMap, setBenchIntraMap] = useState({});
  const [benchKlineMap, setBenchKlineMap] = useState({});
  const [marketDist, setMarketDist] = useState(() => getCachedFundDistribution());
  const [xrayData, setXrayData] = useState(null);
  const [xrayLoading, setXrayLoading] = useState(false);
  const [stockQuotes, setStockQuotes] = useState({});
  const [xrayExpanded, setXrayExpanded] = useState(false);
  const [openStockKey, setOpenStockKey] = useState(null);

  const activeBenchmark = useMemo(
    () => BENCHMARK_OPTIONS.find((b) => b.id === benchmarkId) || BENCHMARK_OPTIONS[0],
    [benchmarkId]
  );

  const activeAccountName = useMemo(() => {
    if (selectedAccountId === 'all') return t('pa.allAccounts');
    return accounts.find((a) => a.id === selectedAccountId)?.name || t('pa.defaultAccount');
  }, [accounts, selectedAccountId]);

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

  const holdingRows = useMemo(() => {
    const rawRows = [];
    for (const meta of heldMetas) {
      const f = fundMap.get(meta.fundCode) || {
        code: meta.fundCode,
        name: meta.fundName || t('pa.fundFallback', { code: meta.fundCode }),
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
      const accountLabels = meta.accounts.map((id) => accountMap.get(id)?.name || t('pa.alipay'));
      const row = computeHoldingRow({
        meta,
        fund: f,
        estimation: est,
        position: pos,
        periodReturns: null,
        accountLabels,
      });
      if (row) rawRows.push(row);
    }

    const totalVal = rawRows.reduce((s, r) => s + (Number(r.currentValue) || 0), 0);
    return rawRows
      .map((r) => ({
        ...r,
        weightPct: totalVal > 0 ? Number(((r.currentValue / totalVal) * 100).toFixed(2)) : 0,
      }))
      .sort((a, b) => b.currentValue - a.currentValue);
  }, [heldMetas, fundMap, estimations, selectedAccountId, accountMap, getPosition]);

  const summary = useMemo(() => summarizePortfolio(holdingRows), [holdingRows]);

  const involvedCodes = useMemo(() => {
    const set = new Set();
    for (const tx of transactions) {
      if (
        tx.status === 'confirmed' &&
        tx.fundCode &&
        (selectedAccountId === 'all' || (tx.accountId || 'alipay') === selectedAccountId)
      ) {
        set.add(tx.fundCode);
      }
    }
    holdingRows.forEach((r) => set.add(r.code));
    return Array.from(set).sort();
  }, [transactions, selectedAccountId, holdingRows]);

  const involvedCodesKey = involvedCodes.join(',');

  // 1) 加载持仓基金历史净值 + 盘中分时
  useEffect(() => {
    if (!involvedCodesKey) {
      setHistories({});
      return;
    }
    let alive = true;
    const codes = involvedCodesKey.split(',').filter(Boolean);
    setLoadingHist(true);

    Promise.all(
      codes.map(async (code) => {
        const prof = await fetchFundProfile(code).catch(() => null);
        if (prof?.netWorthTrend?.length > 0) return [code, prof.netWorthTrend];
        const fallback = await fetchFundHistory(code, '1y').catch(() => []);
        return [code, fallback || []];
      })
    ).then((entries) => {
      if (!alive) return;
      const map = {};
      for (const [code, list] of entries) map[code] = list;
      setHistories(map);
      setLoadingHist(false);
    });

    batchFetchFundSparklines(codes, {
      onChunk: (chunk) => {
        if (alive && chunk) setSparkMap((prev) => ({ ...prev, ...chunk }));
      },
    }).then((res) => {
      if (alive && res) setSparkMap((prev) => ({ ...prev, ...res }));
    });

    return () => {
      alive = false;
    };
  }, [involvedCodesKey]);

  // 2) 加载当前选中基准指数的分时 + 日K（同时确保上证指数日K可用，供日历底部对比）
  useEffect(() => {
    let alive = true;
    const targetBench = activeBenchmark;

    if (!benchIntraMap[targetBench.id]) {
      fetchIndexIntraday(targetBench, 1)
        .then((res) => {
          if (alive && res?.points?.length >= 2) {
            setBenchIntraMap((prev) => ({ ...prev, [targetBench.id]: res }));
          }
        })
        .catch(() => {});
    }

    if (!benchKlineMap[targetBench.id]) {
      fetchIndexKline(targetBench, 'day', 365)
        .then((list) => {
          if (alive && Array.isArray(list) && list.length > 0) {
            setBenchKlineMap((prev) => ({ ...prev, [targetBench.id]: list }));
          }
        })
        .catch(() => {});
    }

    if (targetBench.id !== 'sh000001' && !benchKlineMap.sh000001) {
      fetchIndexKline(BENCHMARK_OPTIONS[0], 'day', 365)
        .then((list) => {
          if (alive && Array.isArray(list) && list.length > 0) {
            setBenchKlineMap((prev) => ({ ...prev, sh000001: list }));
          }
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
    };
  }, [activeBenchmark, benchIntraMap, benchKlineMap]);

  // 3) 加载全市场{t('pa.publicFunds')}涨跌分布（用于真实分位表现条）
  useEffect(() => {
    let alive = true;
    fetchMarketFundDistribution(false)
      .then((res) => {
        if (alive && res) setMarketDist(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 4) 加载账户重仓股穿透 + 股票实时涨跌
  const holdingSignature = useMemo(
    () => holdingRows.map((r) => `${r.code}:${r.weightPct}`).join('|'),
    [holdingRows]
  );

  useEffect(() => {
    if (holdingRows.length === 0) {
      setXrayData(null);
      return;
    }
    let alive = true;
    setXrayLoading(true);

    computeHoldingsXRayData({ holdings: holdingRows })
      .then(async (res) => {
        if (!alive) return;
        setXrayData(res);
        setXrayLoading(false);
        const symbols = (res?.topEffectiveStocks || [])
          .map((s) => s.symbol)
          .filter(Boolean);
        if (symbols.length > 0) {
          const quotes = await fetchStockQuotes(symbols).catch(() => ({}));
          if (alive && quotes) setStockQuotes(quotes);
        }
      })
      .catch(() => {
        if (alive) setXrayLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [holdingSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // 逐日组合盈亏与收益率序列
  const dailySeries = useMemo(
    () =>
      buildDailyPortfolioSeries({
        transactions,
        fundMap,
        histories,
        estimations,
        accountId: selectedAccountId,
        todayStr,
      }),
    [transactions, fundMap, histories, estimations, selectedAccountId, todayStr]
  );

  // 当前周期核心分析结果
  const perf = useMemo(
    () =>
      computePeriodPerformance({
        period,
        todayStr,
        dailySeries,
        holdingRows,
        summary,
        benchmarkIntraday: benchIntraMap[activeBenchmark.id] || null,
        benchmarkKline: benchKlineMap[activeBenchmark.id] || [],
        fundSparkMap: sparkMap,
      }),
    [
      period,
      todayStr,
      dailySeries,
      holdingRows,
      summary,
      benchIntraMap,
      benchKlineMap,
      activeBenchmark.id,
      sparkMap,
    ]
  );

  // 当选定的榜单为空且另一侧有数据时自动切过去，减少空看
  useEffect(() => {
    setRankExpanded(false);
    if (rankTab === 'gainers' && perf.gainers.length === 0 && perf.losers.length > 0) {
      setRankTab('losers');
    } else if (rankTab === 'losers' && perf.losers.length === 0 && perf.gainers.length > 0) {
      setRankTab('gainers');
    }
  }, [period, selectedAccountId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 全市场分位（当日精准对应全市场当日涨跌分布）
  const marketPercentile = useMemo(
    () => computeMarketPercentile(summary.todayRate, marketDist),
    [summary.todayRate, marketDist]
  );

  // 三维度持仓分布
  const allocations = useMemo(
    () => computeAllocationDistributions(holdingRows),
    [holdingRows]
  );

  // 收益走势双线 ECharts 配置
  const curveOption = useMemo(() => {
    const { labels = [], portfolioPct = [], benchmarkPct = [] } = perf.curve || {};
    const riseCol = isDark ? '#ff453a' : '#ef3b30';
    const fallCol = isDark ? '#30d158' : '#00a854';
    const lastPortfolio = portfolioPct.length > 0 ? portfolioPct[portfolioPct.length - 1] : 0;
    const myColor = lastPortfolio >= 0 ? riseCol : fallCol;
    const benchColor = isDark ? '#5ea8ff' : '#0a84ff';
    const axisLabelCol = isDark ? 'rgba(235,235,245,0.5)' : 'rgba(60,60,67,0.56)';
    const splitCol = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)';
    const zeroLineCol = isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)';

    return {
      // 关闭折线入场与重绘形变动画：避免盘中分时异步回流（26点→64点）或子页推入时触发 ECharts 6 折线点位折返错位
      animation: false,
      grid: { left: 46, right: 12, top: 14, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'line',
          lineStyle: { color: isDark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.22)', width: 1, type: 'dashed' },
        },
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;pointer-events:none;',
        formatter: () => '',
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisLabelCol,
          fontSize: 10.5,
          interval: Math.max(0, Math.floor((labels.length - 2) / 2)),
          showMinLabel: true,
          showMaxLabel: true,
        },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: splitCol, type: 'dashed' } },
        axisLabel: {
          color: axisLabelCol,
          fontSize: 10.5,
          formatter: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%`,
        },
      },
      series: [
        {
          name: t('pa.myPnl'),
          type: 'line',
          data: portfolioPct,
          showSymbol: false,
          symbol: 'circle',
          symbolSize: 6,
          smooth: 0.16,
          lineStyle: { color: myColor, width: 2.2 },
          itemStyle: { color: myColor },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: lastPortfolio >= 0 ? 'rgba(255,69,58,0.22)' : 'rgba(48,209,88,0.22)' },
                { offset: 1, color: 'rgba(255,69,58,0.0)' },
              ],
            },
          },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: zeroLineCol, width: 1, type: 'dashed' },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: activeBenchmark.name,
          type: 'line',
          data: benchmarkPct,
          showSymbol: false,
          symbol: 'circle',
          symbolSize: 5,
          smooth: 0.16,
          lineStyle: { color: benchColor, width: 1.6 },
          itemStyle: { color: benchColor },
        },
      ],
    };
  }, [perf.curve, activeBenchmark.name, isDark]);

  // 游标实时读数
  const activeScrub = useMemo(() => {
    const { labels = [], portfolioPct = [], benchmarkPct = [] } = perf.curve || {};
    const idx =
      typeof hoverIdx === 'number' && hoverIdx >= 0 && hoverIdx < labels.length
        ? hoverIdx
        : labels.length - 1;
    const myVal = typeof portfolioPct[idx] === 'number' ? portfolioPct[idx] : perf.periodRatePct;
    const bVal = typeof benchmarkPct[idx] === 'number' ? benchmarkPct[idx] : perf.benchmarkReturnPct;
    const alpha = typeof myVal === 'number' && typeof bVal === 'number' ? Number((myVal - bVal).toFixed(2)) : null;
    return {
      label: labels[idx] || '',
      isScrubbing: typeof hoverIdx === 'number' && hoverIdx >= 0 && hoverIdx < labels.length,
      myVal,
      bVal,
      alpha,
    };
  }, [perf.curve, perf.periodRatePct, perf.benchmarkReturnPct, hoverIdx]);

  // 嵌入式日历计算
  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;

  const calendarCells = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1);
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;
    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push({ empty: true, key: `e-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ empty: false, day: d, dateStr, data: dailySeries.byDate[dateStr] || null });
    }
    return cells;
  }, [calYear, calMonth, dailySeries.byDate]);

  const monthCalSummary = useMemo(() => {
    let total = 0;
    let factor = 1;
    let hasData = false;
    for (const date of dailySeries.sortedDates) {
      if (!date.startsWith(monthPrefix)) continue;
      const day = dailySeries.byDate[date];
      if (!day) continue;
      total += day.total;
      factor *= 1 + (Number(day.ratePct) || 0) / 100;
      hasData = true;
    }
    return {
      total: Number(total.toFixed(2)),
      ratePct: hasData ? Number(((factor - 1) * 100).toFixed(2)) : 0,
      hasData,
    };
  }, [dailySeries, monthPrefix]);

  // 同月上证指数涨跌（基于真实 sh000001 日K）
  const calBenchPct = useMemo(() => {
    const shKlines = benchKlineMap.sh000001 || [];
    if (shKlines.length < 2) return null;
    const prefix = calViewMode === 'day' ? monthPrefix : String(calYear);
    const inPeriod = shKlines.filter((k) => k.date.startsWith(prefix));
    if (inPeriod.length === 0) return null;
    const firstIdx = shKlines.findIndex((k) => k.date === inPeriod[0].date);
    const baseClose = firstIdx > 0 ? shKlines[firstIdx - 1].close : inPeriod[0].open || inPeriod[0].close;
    const lastClose = inPeriod[inPeriod.length - 1].close;
    if (!(baseClose > 0)) return null;
    return Number((((lastClose - baseClose) / baseClose) * 100).toFixed(2));
  }, [benchKlineMap.sh000001, calViewMode, monthPrefix, calYear]);

  const monthGridData = useMemo(() => {
    const prefix = `${calYear}-`;
    const totals = Array(12).fill(0);
    const factors = Array(12).fill(1);
    const hasData = Array(12).fill(false);
    for (const date of dailySeries.sortedDates) {
      if (!date.startsWith(prefix)) continue;
      const mIdx = parseInt(date.slice(5, 7), 10) - 1;
      if (mIdx < 0 || mIdx > 11) continue;
      const day = dailySeries.byDate[date];
      totals[mIdx] = Number((totals[mIdx] + day.total).toFixed(2));
      factors[mIdx] *= 1 + (Number(day.ratePct) || 0) / 100;
      hasData[mIdx] = true;
    }
    return {
      totals,
      rates: factors.map((f) => Number(((f - 1) * 100).toFixed(2))),
      hasData,
      yearTotal: Number(totals.reduce((a, b) => a + b, 0).toFixed(2)),
      yearRate: Number(((factors.reduce((a, b) => a * b, 1) - 1) * 100).toFixed(2)),
    };
  }, [dailySeries, calYear]);

  const yearGridData = useMemo(() => {
    const years = Array.from({ length: 6 }, (_, i) => calYearEnd - 5 + i);
    return years.map((yr) => {
      const prefix = `${yr}-`;
      let total = 0;
      let factor = 1;
      let hasData = false;
      for (const date of dailySeries.sortedDates) {
        if (!date.startsWith(prefix)) continue;
        const day = dailySeries.byDate[date];
        total += day.total;
        factor *= 1 + (Number(day.ratePct) || 0) / 100;
        hasData = true;
      }
      return {
        year: yr,
        total: Number(total.toFixed(2)),
        ratePct: hasData ? Number(((factor - 1) * 100).toFixed(2)) : 0,
        hasData,
      };
    });
  }, [dailySeries, calYearEnd]);

  const handleCalPrev = useCallback(() => {
    if (calViewMode === 'day') {
      if (calMonth === 0) {
        setCalYear((y) => y - 1);
        setCalMonth(11);
      } else setCalMonth((m) => m - 1);
    } else if (calViewMode === 'month') {
      setCalYear((y) => y - 1);
    } else {
      setCalYearEnd((y) => y - 6);
    }
  }, [calViewMode, calMonth]);

  const handleCalNext = useCallback(() => {
    if (calViewMode === 'day') {
      if (calMonth === 11) {
        setCalYear((y) => y + 1);
        setCalMonth(0);
      } else setCalMonth((m) => m + 1);
    } else if (calViewMode === 'month') {
      setCalYear((y) => y + 1);
    } else {
      setCalYearEnd((y) => Math.min(thisYear, y + 6));
    }
  }, [calViewMode, calMonth, thisYear]);

  const calPeriodTitle =
    calViewMode === 'day'
      ? yearMonthLabel(locale, calYear, calMonth)
      : calViewMode === 'month'
        ? yearLabel(locale, calYear)
        : `${calYearEnd - 5}–${calYearEnd}`;

  const selectedCalDayInfo = dailySeries.byDate[calSelectedDate] || null;
  const mask = (text) => (privacyMode ? '****' : text);
  const heroTone = toneOf(perf.periodProfit);
  const activeRankList = rankTab === 'gainers' ? perf.gainers : perf.losers;
  const visibleRankList = rankExpanded ? activeRankList : activeRankList.slice(0, 5);
  const maxAbsRankProfit =
    activeRankList.length > 0
      ? Math.max(...activeRankList.map((it) => Math.abs(it.profit)), 0.01)
      : 1;

  const topStocks = xrayData?.topEffectiveStocks || [];
  const visibleStocks = xrayExpanded ? topStocks : topStocks.slice(0, 5);

  return (
    <div className="subpage-shell">
      <ProgressiveBlur position="top" className="pb-subpage" />

      <div className="subpage-topbar-wrap">
        <GlassSurface className="subpage-topbar-glass" intensity="medium">
          <button
            type="button"
            className="subpage-back-btn spring-press"
            onClick={onBack}
            {...{ 'aria-label': t('pa.back') }}
          >
            <ChevronLeft size={22} strokeWidth={2.3} />
          </button>

          <div className="subpage-title-stack">
            <span className="subpage-title">{t('pa.title')}</span>
            <span className="subpage-code">{activeAccountName}</span>
          </div>

          <button
            type="button"
            className="subpage-back-btn spring-press"
            onClick={() => setPrivacyMode((v) => !v)}
            aria-label={privacyMode ? t('pa.showAmount') : t('pa.hideAmount')}
          >
            {privacyMode ? <EyeOff size={17} strokeWidth={2} /> : <Eye size={17} strokeWidth={2} />}
          </button>
        </GlassSurface>
      </div>

      <div className="subpage-scroll-area">
        <div className="subpage-scroll-inner pa-scroll-inner">
          {/* 账户切换条 */}
          <div className="account-strip" role="tablist" {...{ 'aria-label': t('pa.ariaAccountSwitch') }}>
            <button
              type="button"
              role="tab"
              aria-selected={selectedAccountId === 'all'}
              className={`account-tab ${selectedAccountId === 'all' ? 'active' : ''}`}
              onClick={() => selectAccount('all')}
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
                  onClick={() => selectAccount(acc.id)}
                >
                  <span>{acc.name}</span>
                </button>
              );
            })}
          </div>

          {/* 1. 苹果编辑式周期盈亏总览卡 */}
          <section className="pa-card pa-hero-card">
            <SegmentedControl
              {...{ 'aria-label': t('pa.ariaPeriod') }}
              size="sm"
              fullWidth
              value={period}
              onChange={(val) => {
                setHoverIdx(null);
                setPeriod(val);
              }}
              options={ANALYSIS_PERIODS}
            />

            <div className="pa-hero-main">
              <div className="pa-hero-left">
                <span className="pa-hero-k">
                  {t('pa.heroReturn', { period: t(PERIOD_LABEL_MAP[period] || 'pa.period.day') })}
                </span>
                <div className={`pa-hero-amount num-tabular text-${heroTone}`}>
                  {privacyMode ? (
                    '****'
                  ) : (
                    <RollingNumber value={formatSignedMoney(perf.periodProfit)} />
                  )}
                </div>
              </div>

              <div className="pa-hero-right">
                <span className={`stocks-solid-pill tone-${toneOf(perf.periodRatePct)} num-tabular`}>
                  {formatSignedPct(perf.periodRatePct)}
                </span>
                {perf.excessReturnPct !== null && (
                  <span
                    className={`pa-alpha-tag num-tabular text-${toneOf(perf.excessReturnPct)}`}
                  >
                    {perf.excessReturnPct >= 0 ? t('pa.beat') : t('pa.lag')}
                    {activeBenchmark.name.slice(0, 2)}{' '}
                    {formatSignedPct(perf.excessReturnPct)}
                  </span>
                )}
              </div>
            </div>

            <div className="pa-hero-kpi-strip num-tabular">
              <div className="pa-kpi-cell">
                <span className="pa-kpi-k">{t('pa.kpi.totalAssets')}</span>
                <span className="pa-kpi-v">{mask(`¥${formatMoney(summary.totalValue)}`)}</span>
              </div>
              <div className="pa-kpi-cell">
                <span className="pa-kpi-k">{t('pa.kpi.fundPnl')}</span>
                <span className="pa-kpi-v">
                  <span className="text-rise">{t('pa.kpi.win', { count: perf.winFunds })}</span>
                  <span className="pa-kpi-sep"> · </span>
                  <span className="text-fall">{t('pa.kpi.loss', { count: perf.lossFunds })}</span>
                </span>
              </div>
              <div className="pa-kpi-cell align-right">
                <span className="pa-kpi-k">{t('pa.kpi.basis')}</span>
                <span className="pa-kpi-v">
                  {perf.hasEstimated ? t('pa.inclEstimate') : t('pa.officialNav')}
                </span>
              </div>
            </div>
          </section>

          {/* 2. 收益走势 vs 基准指数对比双线图 */}
          <section className="pa-card">
            <div className="pa-section-head">
              <div className="pa-section-title-group">
                <TrendingUp size={15} strokeWidth={2.2} className="pa-section-icon" />
                <h3 className="pa-section-title">{t('pa.section.trend')}</h3>
              </div>
              <div className="pa-bench-chips" role="tablist" {...{ 'aria-label': t('pa.ariaBenchmark') }}>
                {BENCHMARK_OPTIONS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={benchmarkId === b.id}
                    className={`pa-bench-chip ${benchmarkId === b.id ? 'active' : ''}`}
                    onClick={() => setBenchmarkId(b.id)}
                  >
                    {b.name.replace(t('pa.index'), '').replace(t('pa.indexShort'), '')}
                  </button>
                ))}
              </div>
            </div>

            <div className="pa-curve-legend num-tabular">
              <div className="pa-legend-item">
                <span className={`pa-legend-dot tone-${toneOf(activeScrub.myVal)}`} />
                <span className="pa-legend-k">{t('pa.myPnl')}</span>
                <span className={`pa-legend-v text-${toneOf(activeScrub.myVal)}`}>
                  {formatSignedPct(activeScrub.myVal)}
                </span>
              </div>
              <div className="pa-legend-item">
                <span className="pa-legend-dot is-bench" />
                <span className="pa-legend-k">{activeBenchmark.name}</span>
                <span className={`pa-legend-v text-${toneOf(activeScrub.bVal)}`}>
                  {activeScrub.bVal !== null ? formatSignedPct(activeScrub.bVal) : '--'}
                </span>
              </div>
              {activeScrub.label && (
                <span className="pa-scrub-time">
                  {activeScrub.isScrubbing ? activeScrub.label : activeScrub.alpha !== null
                      ? t('pa.alpha', { value: formatSignedPct(activeScrub.alpha) }) : activeScrub.label}
                </span>
              )}
            </div>

            {loadingHist && period !== 'day' ? (
              <div className="chart-loading" style={{ height: 186 }}>
                <div className="loading-spinner" />
                <span>{t('pa.rebuilding')}</span>
              </div>
            ) : (
              <LiteChart
                key={`pa-curve-${period}-${activeBenchmark.id}-${perf.curve.labels.length}`}
                option={curveOption}
                style={{ height: 192, width: '100%' }}
                notMerge
                lazyUpdate={false}
                onAxisHover={setHoverIdx}
                onAxisLeave={() => setHoverIdx(null)}
              />
            )}
          </section>

          {/* 3. 全市场{t('pa.publicFunds')}真实分位表现条 */}
          {marketPercentile && (
            <section className="pa-card pa-percentile-card">
              <div className="pa-section-head">
                <div className="pa-section-title-group">
                  <Award size={15} strokeWidth={2.2} className="pa-section-icon" />
                  <h3 className="pa-section-title">{t('pa.section.percentile')}</h3>
                </div>
                <span className="pa-muted-meta num-tabular">
                  {t('pa.sample', { count: marketPercentile.total.toLocaleString(getLocale()) })}
                </span>
              </div>

              <div className="pa-percentile-headline num-tabular">
                {t('pa.beatMarket')}{' '}
                <strong className={`text-${toneOf(summary.todayRate)}`}>
                  {marketPercentile.percentile.toFixed(2)}%
                </strong>{' '}
                {t('pa.publicFunds')}
              </div>

              <div className="pa-breadth-bar-wrap">
                <div
                  className="pa-me-marker"
                  style={{
                    left: `${Math.max(8, Math.min(92, marketPercentile.percentile))}%`,
                  }}
                >
                  <span>{t('pa.me')}</span>
                </div>
                <div className="pa-breadth-track">
                  <div
                    className="pa-breadth-fall"
                    style={{ width: `${marketPercentile.fallPct}%` }}
                  />
                  <div
                    className="pa-breadth-rise"
                    style={{ width: `${marketPercentile.risePct}%` }}
                  />
                </div>
              </div>

              <div className="pa-breadth-foot num-tabular">
                <span>
                  {t('pa.fallingFunds')} <strong className="text-fall">{marketPercentile.fallPct}%</strong>
                </span>
                <span>
                  {t('pa.risingFunds')} <strong className="text-rise">{marketPercentile.risePct}%</strong>
                </span>
              </div>
            </section>
          )}

          {/* 4. 盈亏日历区块（日/月/年 + 金额 ↔ 收益率切换） */}
          <section className="pa-card pa-cal-card">
            <div className="pa-section-head">
              <h3 className="pa-section-title">{t('pa.section.calendar')}</h3>
              <button
                type="button"
                className="pa-metric-toggle-btn spring-press"
                onClick={() => setCalMetricMode((m) => (m === 'money' ? 'rate' : 'money'))}
              >
                <ArrowLeftRight size={12} strokeWidth={2.2} />
                <span>{calMetricMode === 'money' ? t('pa.switchToReturn') : t('pa.switchToAmount')}</span>
              </button>
            </div>

            <div className="pa-cal-ctrl-row">
              <SegmentedControl
                {...{ 'aria-label': t('pa.calendarDimension') }}
                size="sm"
                value={calViewMode}
                onChange={setCalViewMode}
                options={CAL_VIEW_OPTIONS}
                className="cal-mode-seg"
              />
              <div className="calendar-nav-group">
                <button
                  type="button"
                  className="cal-arrow-btn spring-press"
                  onClick={handleCalPrev}
                  {...{ 'aria-label': t('pa.prevPeriod') }}
                >
                  <ChevronLeft size={15} strokeWidth={2.2} />
                </button>
                <span className="cal-period-title num-tabular">{calPeriodTitle}</span>
                <button
                  type="button"
                  className="cal-arrow-btn spring-press"
                  onClick={handleCalNext}
                  disabled={calViewMode === 'year' && calYearEnd >= thisYear}
                  {...{ 'aria-label': t('pa.nextPeriod') }}
                >
                  <ChevronRight size={15} strokeWidth={2.2} />
                </button>
              </div>
            </div>

            {calViewMode === 'day' ? (
              <>
                <div className="calendar-weekdays">
                  {WEEKDAY_KEYS.map((key) => (
                    <div key={key} className="calendar-weekday">
                      {t(key)}
                    </div>
                  ))}
                </div>
                <div className="calendar-days-grid">
                  {calendarCells.map((cell) => {
                    if (cell.empty) {
                      return <div key={cell.key} className="calendar-day-cell empty" />;
                    }
                    const info = cell.data;
                    const isSelected = calSelectedDate === cell.dateStr;
                    const isToday = cell.dateStr === todayStr;
                    const cls = info
                      ? info.total >= 0
                        ? 'has-profit rise'
                        : 'has-profit fall'
                      : '';
                    const valText = info
                      ? privacyMode
                        ? '**'
                        : calMetricMode === 'money'
                          ? formatFullPnl(info.total)
                          : formatCellRate(info.ratePct)
                      : '';
                    const tier = valText ? getPnlLenTier(valText) : 's';

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        className={`calendar-day-cell ${cls} ${isSelected ? 'selected' : ''} ${
                          isToday ? 'today' : ''
                        }`}
                        onClick={() => setCalSelectedDate(cell.dateStr)}
                      >
                        <span className="day-num num-tabular">
                          {cell.day}
                          {info?.isEstimated && <span className="day-est-dot">{t('pa.estBadge')}</span>}
                        </span>
                        {info && (
                          <span className={`day-pnl num-tabular pnl-len-${tier}`}>{valText}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {selectedCalDayInfo && selectedCalDayInfo.items.length > 0 && (
                  <div className="pa-cal-day-strip">
                    <div className="pa-cal-day-head num-tabular">
                      <span>{t('pa.dayContribution', { date: calSelectedDate })}</span>
                      <span className={`text-${toneOf(selectedCalDayInfo.total)}`}>
                        {mask(formatSignedMoney(selectedCalDayInfo.total))} (
                        {formatSignedPct(selectedCalDayInfo.ratePct)})
                      </span>
                    </div>
                    <div className="pa-cal-day-chips">
                      {selectedCalDayInfo.items.slice(0, 3).map((it) => (
                        <button
                          key={it.code}
                          type="button"
                          className="pa-cal-mini-chip spring-press"
                          onClick={() =>
                            onSelectFund?.(
                              fundMap.get(it.code) || { code: it.code, name: it.name, nav: 1 }
                            )
                          }
                        >
                          <span className="pa-cal-mini-name">{it.name}</span>
                          <span className={`num-tabular text-${toneOf(it.profit)}`}>
                            {calMetricMode === 'money'
                              ? mask(formatFullPnl(it.profit))
                              : formatSignedPct(it.changePercent)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : calViewMode === 'month' ? (
              <div className="month-square-grid">
                {Array.from({ length: 12 }, (_, idx) => idx).map((idx) => {
                  const has = monthGridData.hasData[idx];
                  const val = monthGridData.totals[idx];
                  const rate = monthGridData.rates[idx];
                  const cls = has ? (val > 0 ? 'rise' : val < 0 ? 'fall' : '') : '';
                  const txt = !has
                    ? '--'
                    : privacyMode
                      ? '****'
                      : calMetricMode === 'money'
                        ? formatFullPnl(val, true)
                        : formatCellRate(rate);
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`cal-square-card month-square-card spring-press ${cls}`}
                      onClick={() => {
                        setCalMonth(idx);
                        setCalViewMode('day');
                      }}
                    >
                      <span className="sq-label">{monthShortLabel(locale, idx)}</span>
                      <span
                        className={`sq-val num-tabular ${
                          has && val > 0
                            ? 'text-rise'
                            : has && val < 0
                              ? 'text-fall'
                              : 'text-muted'
                        } ${has ? `sq-len-${getPnlLenTier(txt)}` : ''}`}
                      >
                        {txt}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="year-square-grid">
                {yearGridData.map((it) => {
                  const cls = it.hasData ? (it.total > 0 ? 'rise' : it.total < 0 ? 'fall' : '') : '';
                  const txt = !it.hasData
                    ? '--'
                    : privacyMode
                      ? '****'
                      : calMetricMode === 'money'
                        ? formatFullPnl(it.total, true)
                        : formatCellRate(it.ratePct);
                  return (
                    <button
                      key={it.year}
                      type="button"
                      className={`cal-square-card year-square-card spring-press ${cls}`}
                      onClick={() => {
                        setCalYear(it.year);
                        setCalViewMode('month');
                      }}
                    >
                      <span className="sq-year-label num-tabular">{yearLabel(locale, it.year)}</span>
                      <span
                        className={`sq-year-val num-tabular ${
                          it.hasData && it.total > 0
                            ? 'text-rise'
                            : it.hasData && it.total < 0
                              ? 'text-fall'
                              : 'text-muted'
                        } ${it.hasData ? `sq-year-len-${getPnlLenTier(txt)}` : ''}`}
                      >
                        {txt}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="pa-cal-footer num-tabular">
              <span>
                {calViewMode === 'day'
                  ? t('pa.monthTotal', { month: monthShortLabel(locale, calMonth) })
                  : t('pa.yearTotal', { year: yearLabel(locale, calYear) })}
                <strong
                  className={`text-${toneOf(
                    calViewMode === 'day' ? monthCalSummary.total : monthGridData.yearTotal
                  )}`}
                >
                  {calMetricMode === 'money'
                    ? mask(
                        formatSignedMoney(
                          calViewMode === 'day' ? monthCalSummary.total : monthGridData.yearTotal
                        )
                      )
                    : formatSignedPct(
                        calViewMode === 'day' ? monthCalSummary.ratePct : monthGridData.yearRate
                      )}
                </strong>
              </span>
              {calBenchPct !== null && (
                <span>
                  {t('pa.indexPrefix')}
                  <strong className={`text-${toneOf(calBenchPct)}`}>
                    {formatSignedPct(calBenchPct)}
                  </strong>
                </span>
              )}
            </div>
          </section>

          {/* 5. 本期盈亏明细排行（盈利 TOP5 / 亏损 TOP5 + 比例条） */}
          <section className="pa-card">
            <div className="pa-section-head">
              <h3 className="pa-section-title">
                {t('pa.rankTitle', { period: t(PERIOD_LABEL_MAP[period] || 'pa.period.day') })}
              </h3>
              {activeRankList.length > 5 && (
                <button
                  type="button"
                  className="pa-expand-inline-btn"
                  onClick={() => setRankExpanded((v) => !v)}
                >
                  <span>{rankExpanded ? t('pa.collapse') : t('pa.allCount', { count: activeRankList.length })}</span>
                  {rankExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              )}
            </div>

            <SegmentedControl
              {...{ 'aria-label': t('pa.ariaRankToggle') }}
              size="sm"
              fullWidth
              value={rankTab}
              onChange={(val) => {
                setRankTab(val);
                setRankExpanded(false);
              }}
              options={[
                { value: 'gainers', label: t('pa.gainers', { count: perf.gainers.length }) },
                { value: 'losers', label: t('pa.losers', { count: perf.losers.length }) },
              ]}
            />

            {visibleRankList.length === 0 ? (
              <div className="pa-empty-inline">
                {rankTab === 'gainers' ? t('pa.noGainers') : t('pa.noLosers')}
              </div>
            ) : (
              <div className="pa-rank-list">
                {visibleRankList.map((it, idx) => {
                  const pctBar = Math.max(
                    6,
                    Math.min(100, (Math.abs(it.profit) / maxAbsRankProfit) * 100)
                  );
                  const tone = it.profit >= 0 ? 'rise' : 'fall';
                  return (
                    <button
                      key={it.code}
                      type="button"
                      className="pa-rank-row spring-press"
                      onClick={() =>
                        onSelectFund?.(
                          fundMap.get(it.code) || it.fund || { code: it.code, name: it.name, nav: 1 }
                        )
                      }
                    >
                      <span className={`pa-rank-badge rank-${idx < 3 ? idx + 1 : 'n'} num-tabular`}>
                        {idx + 1}
                      </span>

                      <div className="pa-rank-body">
                        <div className="pa-rank-top">
                          <span className="pa-rank-name">{it.name}</span>
                          <span className={`pa-rank-profit num-tabular text-${tone}`}>
                            {mask(formatSignedMoney(it.profit))}
                          </span>
                        </div>
                        <div className="pa-rank-bar-row">
                          <div className="pa-rank-bar-track">
                            <div
                              className={`pa-rank-bar-fill tone-${tone}`}
                              style={{ width: `${pctBar}%` }}
                            />
                          </div>
                          <span className={`pa-rank-rate num-tabular text-${tone}`}>
                            {formatSignedPct(it.ratePct)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 6. 持仓分布三维度环形图（基金 / 板块赛道 / 资产类型） */}
          {holdingRows.length > 0 && (
            <section className="pa-card">
              <div className="pa-section-head">
                <div className="pa-section-title-group">
                  <PieChartIcon size={15} strokeWidth={2.2} className="pa-section-icon" />
                  <h3 className="pa-section-title">{t('pa.section.allocation')}</h3>
                </div>
                <span className="pa-muted-meta num-tabular">
                  {t('pa.holdingsCount', { count: holdingRows.length })}
                </span>
              </div>

              <div className="pa-donut-stack">
                <DonutDimensionBlock
                  {...{ title: t('pa.distByFund') }}
                  countNum={t('pa.countFunds', { count: allocations.byFund.length })}
                  {...{ countUnit: t('pa.fund') }}
                  items={allocations.byFund}
                  isDark={isDark}
                  motionFps={motionFps}
                  privacyMode={privacyMode}
                  onClickItem={onSelectFund}
                />

                <div className="pa-hairline-divider" />

                <DonutDimensionBlock
                  {...{ title: t('pa.distBySector') }}
                  countNum={t('pa.countSectors', { count: allocations.bySector.length })}
                  {...{ countUnit: t('pa.sector') }}
                  items={allocations.bySector}
                  isDark={isDark}
                  motionFps={motionFps}
                  privacyMode={privacyMode}
                />

                <div className="pa-hairline-divider" />

                <DonutDimensionBlock
                  {...{ title: t('pa.distByAssetType') }}
                  countNum={t('pa.countTypes', { count: allocations.byAssetType.length })}
                  {...{ countUnit: t('pa.asset') }}
                  items={allocations.byAssetType}
                  isDark={isDark}
                  motionFps={motionFps}
                  privacyMode={privacyMode}
                />
              </div>
            </section>
          )}

          {/* 7. 账户重仓股穿透排行 */}
          {holdingRows.length > 0 && (
            <section className="pa-card">
              <div className="pa-section-head">
                <div className="pa-section-title-group">
                  <Layers size={15} strokeWidth={2.2} className="pa-section-icon" />
                  <h3 className="pa-section-title">{t('pa.section.xray')}</h3>
                </div>
                {topStocks.length > 5 ? (
                  <button
                    type="button"
                    className="pa-expand-inline-btn"
                    onClick={() => setXrayExpanded((v) => !v)}
                  >
                    <span>{xrayExpanded ? t('pa.collapse') : t('pa.allCount', { count: topStocks.length })}</span>
                    {xrayExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                ) : (
                  xrayData && (
                    <span className="pa-muted-meta num-tabular">
                      {t('pa.xray.cover', { covered: xrayData.coveredFunds, total: xrayData.analyzedFunds })}
                    </span>
                  )
                )}
              </div>

              {xrayLoading && !xrayData ? (
                <div className="chart-loading" style={{ height: 84 }}>
                  <div className="loading-spinner" />
                  <span>{t('pa.xray.calculating')}</span>
                </div>
              ) : visibleStocks.length === 0 ? (
                <div className="pa-empty-inline">
                  {t('pa.xray.noEquity')}
                </div>
              ) : (
                <>
                  <div className="pa-stock-head">
                    <span>{t('pa.xray.col.stock')}</span>
                    <span className="align-right">{t('pa.xray.col.weight')}</span>
                    <span className="align-right">{t('pa.xray.col.change')}</span>
                    <span className="align-right">{t('pa.xray.col.funds')}</span>
                  </div>

                  <div className="pa-stock-list">
                    {visibleStocks.map((st) => {
                      const key = st.code || st.name;
                      const quote = st.symbol ? stockQuotes[st.symbol] : null;
                      const chg = quote?.changePercent;
                      const isOpen = openStockKey === key;

                      return (
                        <div key={key} className="pa-stock-item">
                          <div className="pa-stock-row num-tabular">
                            <div className="pa-stock-name-wrap">
                              <span className="pa-stock-name">{st.name}</span>
                              {st.code && <span className="pa-stock-code">{st.code}</span>}
                            </div>
                            <span className="pa-stock-weight align-right">
                              {st.effectivePct.toFixed(2)}%
                            </span>
                            <span
                              className={`pa-stock-chg align-right ${
                                typeof chg === 'number' ? `text-${toneOf(chg)}` : 'text-muted'
                              }`}
                            >
                              {typeof chg === 'number' ? formatSignedPct(chg) : '--'}
                            </span>
                            <button
                              type="button"
                              className={`pa-stock-funds-btn ${isOpen ? 'is-open' : ''}`}
                              onClick={() => setOpenStockKey(isOpen ? null : key)}
                            >
                              <span>{t('pa.xray.fundCount', { count: st.fundCount })}</span>
                              {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            </button>
                          </div>

                          {isOpen && st.heldBy?.length > 0 && (
                            <div className="pa-stock-heldby">
                              {st.heldBy.map((hb) => (
                                <button
                                  key={hb.fundCode}
                                  type="button"
                                  className="pa-stock-heldby-row spring-press"
                                  onClick={() =>
                                    onSelectFund?.(
                                      fundMap.get(hb.fundCode) || {
                                        code: hb.fundCode,
                                        name: hb.fundName,
                                        nav: 1,
                                      }
                                    )
                                  }
                                >
                                  <span className="pa-heldby-name">{hb.fundName}</span>
                                  <span className="pa-heldby-ratio num-tabular">
                                    {t('pa.xray.ofFund', { pct: hb.ratioPct.toFixed(2) })}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <p className="pa-footnote">
                    {t('pa.xray.disclaimer')}
                  </p>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(ProfitAnalysisPage);
