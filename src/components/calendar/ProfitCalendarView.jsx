/**
 * ProfitCalendarView — Tab 4: 苹果美学收益日历（日 / 月 / 年三档 + 1:1 圆角正方形网格 + 非线性平滑柱状图）
 * - 日：当月 1~31 日圆角正方形日历格 + 当日收益明细
 * - 月：当年 1~12 月圆角正方形月历格 + 12 月非线性柱状图（点击月份钻取到日视图）
 * - 年：近 6 年圆角正方形年历格 + 6 年非线性柱状图（点击年份钻取到月视图）
 * - 汇总统计卡采用 3 张等宽对称圆角微卡片，彻底解决盈亏天数/胜率/极值文字排列不规整
 */

import { useState, useEffect, useMemo, memo } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, PlusCircle } from 'lucide-react';
import LiteChart from '../ui/LiteChart';
import SegmentedControl from '../ui/SegmentedControl';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useSettingsStore from '../../store/useSettingsStore';
import { fetchFundProfile, todayChinaDateStr } from '../../services/fundProfileService';
import { fetchFundHistory } from '../../services/fundService';
import { isValidLiveEstimation } from '../../utils/marketHours';
import { WEEKDAY_KEYS, getLocale, t, useI18n } from '../../i18n';

const VIEW_OPTIONS = [
  { value: 'day', labelKey: 'pa.calview.day' },
  { value: 'month', labelKey: 'pa.calview.month' },
  { value: 'year', labelKey: 'pa.calview.year' },
];

/** 月份短名交给 Intl：中文「1月」、英文「Jan」 */
function monthShortLabels() {
  const locale = getLocale();
  return Array.from({ length: 12 }, (_, i) => {
    try {
      return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(
        new Date(Date.UTC(2020, i, 1))
      );
    } catch {
      return String(i + 1);
    }
  });
}

/**
 * 完整收益数字格式化（不缩略 k / w / 万，彻底保留真实数值）
 * - 小额 (< 100) 保留两位小数（如 +49.64 / +0.42），避免精度丢失
 * - 百元及以上显示完整精确整数（如 +6152 / +14964 / -125680），不省略、不截断
 */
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

/** 按字符长度分档，配合容器宽度 cqi 自动调小字号，确保任何位数都完整显示不省略 */
function getPnlLenTier(text) {
  const len = String(text || '').length;
  if (len <= 4) return 's';
  if (len === 5) return 'm';
  if (len === 6) return 'l';
  if (len === 7) return 'xl';
  if (len === 8) return 'xxl';
  return 'xxxl';
}

function isTxActiveOnDate(tx, date) {
  if (!tx?.confirmDate || !date) return false;
  if (tx.method === 'sync' || tx.method === 'import') {
    return tx.confirmDate <= date;
  }
  return tx.confirmDate < date;
}

function ProfitCalendarView({ onSelectFund, onOpenHistoricalPnl }) {
  // 订阅语言变化：切换语言时日历文案与月份/星期格式即时刷新
  useI18n();
  const { accounts, selectedAccountId, selectAccount } = useAccountStore();
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const isDark = effectiveTheme === 'dark';

  const now = useMemo(() => new Date(), []);
  const thisYear = now.getFullYear();

  const [viewMode, setViewMode] = useState('day'); // 'day' | 'month' | 'year'
  const [currentYear, setCurrentYear] = useState(thisYear);
  const [currentMonth, setCurrentMonth] = useState(now.getMonth()); // 0-11
  // end year of the six-year window
  const [yearRangeEnd, setYearRangeEnd] = useState(thisYear);
  const [selectedDate, setSelectedDate] = useState(todayChinaDateStr());
  const [histories, setHistories] = useState({});
  const [loading, setLoading] = useState(false);

  const fundMap = useMemo(() => {
    const map = new Map();
    funds.forEach((f) => map.set(f.code, f));
    return map;
  }, [funds]);

  const filteredTxs = useMemo(() => {
    return transactions.filter(
      (tx) =>
        tx.status === 'confirmed' &&
        (selectedAccountId === 'all' || (tx.accountId || 'alipay') === selectedAccountId)
    );
  }, [transactions, selectedAccountId]);

  const scopedHistoricalPnl = useMemo(() => {
    return (historicalPnl || []).filter(
      (h) => selectedAccountId === 'all' || (h.accountId || 'alipay') === selectedAccountId
    );
  }, [historicalPnl, selectedAccountId]);

  const involvedCodes = useMemo(() => {
    return Array.from(new Set(filteredTxs.map((tx) => tx.fundCode).filter(Boolean)));
  }, [filteredTxs]);

  useEffect(() => {
    if (involvedCodes.length === 0) {
      setHistories({});
      return;
    }

    let cancelled = false;
    setLoading(true);

    Promise.all(
      involvedCodes.map(async (code) => {
        const profile = await fetchFundProfile(code).catch(() => null);
        if (profile?.netWorthTrend && profile.netWorthTrend.length > 0) {
          return [code, profile.netWorthTrend];
        }
        const fallback = await fetchFundHistory(code, '1y').catch(() => []);
        return [code, fallback || []];
      })
    ).then((entries) => {
      if (cancelled) return;
      const map = {};
      for (const [code, list] of entries) {
        map[code] = list;
      }
      setHistories(map);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [involvedCodes]);

  // 按日回算每只基金及总盈亏
  const dailyProfitMap = useMemo(() => {
    const result = {};
    if (involvedCodes.length === 0) return result;

    const todayStr = todayChinaDateStr();
    const txByCode = new Map();
    for (const tx of filteredTxs) {
      if (!txByCode.has(tx.fundCode)) txByCode.set(tx.fundCode, []);
      txByCode.get(tx.fundCode).push(tx);
    }

    for (const code of involvedCodes) {
      const codeTxs = [...(txByCode.get(code) || [])].sort((a, b) =>
        (a.confirmDate || '').localeCompare(b.confirmDate || '')
      );
      if (codeTxs.length === 0) continue;

      const liveFund = fundMap.get(code);
      const fundName = liveFund?.name || codeTxs[0]?.fundName || code;

      const rawNavList = histories[code] || [];
      const navList = [...rawNavList];
      if (liveFund?.navDate && Number(liveFund.nav) > 0) {
        const existingIdx = navList.findIndex((pt) => pt.date === liveFund.navDate);
        if (existingIdx < 0) {
          navList.push({
            date: liveFund.navDate,
            nav: Number(liveFund.nav),
            dailyChange: Number(liveFund.dailyChange) || 0,
          });
          navList.sort((a, b) => a.date.localeCompare(b.date));
        }
      }

      for (let i = 0; i < navList.length; i++) {
        const point = navList[i];
        const date = point.date;

        let sharesHeld = 0;
        for (const t of codeTxs) {
          if (isTxActiveOnDate(t, date)) {
            if (t.type === 'buy') sharesHeld += Number(t.shares) || 0;
            else if (t.type === 'sell') sharesHeld -= Number(t.shares) || 0;
          }
        }

        if (sharesHeld <= 0.001) continue;

        const prevNav =
          i > 0 && navList[i - 1]?.nav > 0
            ? navList[i - 1].nav
            : point.dailyChange
              ? point.nav / (1 + point.dailyChange / 100)
              : point.nav;

        const profit = parseFloat((sharesHeld * (point.nav - prevNav)).toFixed(2));
        if (!result[date]) {
          result[date] = { total: 0, isEstimated: false, items: [] };
        }
        result[date].total = parseFloat((result[date].total + profit).toFixed(2));
        result[date].items.push({
          code,
          name: fundName,
          profit,
          changePercent:
            typeof point.dailyChange === 'number' && point.dailyChange !== 0
              ? point.dailyChange
              : prevNav > 0
                ? ((point.nav - prevNav) / prevNav) * 100
                : 0,
          isEstimated: false,
        });
      }

      const lastNavDate = navList[navList.length - 1]?.date || '';
      const lastNavVal = navList[navList.length - 1]?.nav || liveFund?.nav || 0;
      const est = estimations[code];
      if (
        lastNavDate < todayStr &&
        isValidLiveEstimation(est, lastNavDate) &&
        lastNavVal > 0
      ) {
        let todayShares = 0;
        for (const t of codeTxs) {
          if (t.confirmDate <= todayStr) {
            if (t.type === 'buy') todayShares += Number(t.shares) || 0;
            else if (t.type === 'sell') todayShares -= Number(t.shares) || 0;
          }
        }
        if (todayShares > 0.001) {
          const estProfit = parseFloat(
            (todayShares * lastNavVal * (est.estChangePercent / 100)).toFixed(2)
          );
          if (!result[todayStr]) {
            result[todayStr] = { total: 0, isEstimated: true, items: [] };
          }
          result[todayStr].isEstimated = true;
          result[todayStr].total = parseFloat((result[todayStr].total + estProfit).toFixed(2));
          result[todayStr].items.push({
            code,
            name: fundName,
            profit: estProfit,
            changePercent: est.estChangePercent,
            isEstimated: true,
          });
        }
      }
    }

    for (const dayObj of Object.values(result)) {
      dayObj.items.sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit));
    }

    // 融合「按日补录」的历史收益（不覆盖已有交易推算日，跨账户自动累加）
    for (const rec of scopedHistoricalPnl) {
      if (rec.granularity !== 'day' || !/^\d{4}-\d{2}-\d{2}$/.test(rec.periodKey || '')) continue;
      if (result[rec.periodKey] && !result[rec.periodKey].isBackfilled) continue;
      if (!result[rec.periodKey]) {
        result[rec.periodKey] = { total: 0, isEstimated: false, isBackfilled: true, items: [] };
      }
      result[rec.periodKey].total = parseFloat((result[rec.periodKey].total + rec.amount).toFixed(2));
      result[rec.periodKey].items.push({
        code: 'HIST',
        name: rec.note || t('cal.noteBackfill'),
        profit: rec.amount,
        changePercent: rec.returnRate ?? 0,
        isBackfilled: true,
      });
    }

    return result;
  }, [involvedCodes, filteredTxs, histories, estimations, fundMap, scopedHistoricalPnl]);

  // 1) 「日」档位：当月每日统计 & 7列圆角正方形日历格
  const monthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;

  const dayModeSummary = useMemo(() => {
    let total = 0;
    let winCount = 0;
    let lossCount = 0;
    let maxWin = 0;
    let maxLoss = 0;

    for (const [date, info] of Object.entries(dailyProfitMap)) {
      if (!date.startsWith(monthPrefix)) continue;
      total += info.total;
      if (info.total > 0) winCount++;
      else if (info.total < 0) lossCount++;
      if (info.total > maxWin) maxWin = info.total;
      if (info.total < maxLoss) maxLoss = info.total;
    }

    const active = winCount + lossCount;
    return {
      titleLabel: t('cal.month.titleLabel'),
      winLossLabel: t('cal.month.winLoss'),
      rateLabel: t('cal.month.rate'),
      extremeLabel: t('cal.month.extreme'),
      total: parseFloat(total.toFixed(2)),
      winCount,
      lossCount,
      winRate: active > 0 ? Math.round((winCount / active) * 100) : 0,
      maxWin: parseFloat(maxWin.toFixed(2)),
      maxLoss: parseFloat(maxLoss.toFixed(2)),
    };
  }, [dailyProfitMap, monthPrefix]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(currentYear, currentMonth, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < startWeekday; i++) {
      cells.push({ empty: true, key: `empty-${i}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      cells.push({
        empty: false,
        day: d,
        dateStr,
        data: dailyProfitMap[dateStr] || null,
      });
    }
    return cells;
  }, [currentYear, currentMonth, monthPrefix, dailyProfitMap]);

  // 2) 「月」档位：当年 1~12 月收益汇总
  const monthModeSummary = useMemo(() => {
    const monthlyTotals = Array(12).fill(0);
    const monthlyHasData = Array(12).fill(false);
    let yearTotal = 0;
    const yearPrefix = `${currentYear}-`;

    for (const [date, info] of Object.entries(dailyProfitMap)) {
      if (!date.startsWith(yearPrefix)) continue;
      const m = parseInt(date.slice(5, 7), 10) - 1;
      if (m >= 0 && m < 12) {
        monthlyTotals[m] = parseFloat((monthlyTotals[m] + info.total).toFixed(2));
        monthlyHasData[m] = true;
      }
      yearTotal += info.total;
    }

    // 融合「按月补录」的历史收益（填补未导入月份，避免与当月真实日度流水重复计算）
    const monthBackfillSum = Array(12).fill(0);
    const monthBackfillHit = Array(12).fill(false);
    for (const rec of scopedHistoricalPnl) {
      if (rec.granularity !== 'month' || !rec.periodKey?.startsWith(yearPrefix)) continue;
      const m = parseInt(rec.periodKey.slice(5, 7), 10) - 1;
      if (m >= 0 && m < 12) {
        monthBackfillSum[m] = parseFloat((monthBackfillSum[m] + rec.amount).toFixed(2));
        monthBackfillHit[m] = true;
      }
    }
    for (let m = 0; m < 12; m++) {
      if (monthBackfillHit[m] && !monthlyHasData[m]) {
        monthlyTotals[m] = monthBackfillSum[m];
        monthlyHasData[m] = true;
        yearTotal += monthBackfillSum[m];
      }
    }

    let winCount = 0;
    let lossCount = 0;
    let maxWin = 0;
    let maxLoss = 0;
    monthlyTotals.forEach((v, idx) => {
      if (!monthlyHasData[idx]) return;
      if (v > 0) winCount++;
      else if (v < 0) lossCount++;
      if (v > maxWin) maxWin = v;
      if (v < maxLoss) maxLoss = v;
    });

    const active = winCount + lossCount;
    return {
      titleLabel: t('cal.year.titleLabel', { year: currentYear }),
      winLossLabel: t('cal.year.winLoss'),
      rateLabel: t('cal.year.rate'),
      extremeLabel: t('cal.year.extreme'),
      monthlyTotals,
      monthlyHasData,
      total: parseFloat(yearTotal.toFixed(2)),
      winCount,
      lossCount,
      winRate: active > 0 ? Math.round((winCount / active) * 100) : 0,
      maxWin: parseFloat(maxWin.toFixed(2)),
      maxLoss: parseFloat(maxLoss.toFixed(2)),
    };
  }, [dailyProfitMap, currentYear, scopedHistoricalPnl]);

  // 3) 「年」档位：近六年年度收益汇总（如 2021~2026）
  const sixYears = useMemo(
    () => Array.from({ length: 6 }, (_, i) => yearRangeEnd - 5 + i),
    [yearRangeEnd]
  );

  const yearModeSummary = useMemo(() => {
    const byYear = new Map(
      sixYears.map((y) => [y, { year: y, total: 0, winDays: 0, lossDays: 0, hasData: false }])
    );

    for (const [date, info] of Object.entries(dailyProfitMap)) {
      const y = parseInt(date.slice(0, 4), 10);
      const bucket = byYear.get(y);
      if (!bucket) continue;
      bucket.total = parseFloat((bucket.total + info.total).toFixed(2));
      bucket.hasData = true;
      if (info.total > 0) bucket.winDays++;
      else if (info.total < 0) bucket.lossDays++;
    }

    // 融合「按月补录」到对应年份（仅填补无日度数据的月份）
    const coveredMonthsByYear = new Set(
      Object.keys(dailyProfitMap).map((d) => d.slice(0, 7))
    );
    for (const rec of scopedHistoricalPnl) {
      if (rec.granularity === 'month' && /^\d{4}-\d{2}$/.test(rec.periodKey || '')) {
        if (coveredMonthsByYear.has(rec.periodKey)) continue;
        const y = parseInt(rec.periodKey.slice(0, 4), 10);
        const bucket = byYear.get(y);
        if (!bucket) continue;
        bucket.total = parseFloat((bucket.total + rec.amount).toFixed(2));
        bucket.hasData = true;
      }
    }

    // 融合「按年补录」（仅填补该年尚无日/月推算数据的历史年份）
    const yearBackfill = new Map();
    for (const rec of scopedHistoricalPnl) {
      if (rec.granularity === 'year' && /^\d{4}$/.test(rec.periodKey || '')) {
        const y = parseInt(rec.periodKey, 10);
        yearBackfill.set(y, parseFloat(((yearBackfill.get(y) || 0) + rec.amount).toFixed(2)));
      }
    }
    for (const [y, amt] of yearBackfill.entries()) {
      const bucket = byYear.get(y);
      if (bucket && !bucket.hasData) {
        bucket.total = amt;
        bucket.hasData = true;
      }
    }

    const items = sixYears.map((y) => byYear.get(y));
    let total = 0;
    let winCount = 0;
    let lossCount = 0;
    let maxWin = 0;
    let maxLoss = 0;

    for (const it of items) {
      total += it.total;
      if (!it.hasData) continue;
      if (it.total > 0) winCount++;
      else if (it.total < 0) lossCount++;
      if (it.total > maxWin) maxWin = it.total;
      if (it.total < maxLoss) maxLoss = it.total;
    }

    const active = winCount + lossCount;
    return {
      titleLabel: t('cal.range.titleLabel', { from: sixYears[0], to: sixYears[5] }),
      winLossLabel: t('cal.range.winLoss'),
      rateLabel: t('cal.range.rate'),
      extremeLabel: t('cal.range.extreme'),
      items,
      total: parseFloat(total.toFixed(2)),
      winCount,
      lossCount,
      winRate: active > 0 ? Math.round((winCount / active) * 100) : 0,
      maxWin: parseFloat(maxWin.toFixed(2)),
      maxLoss: parseFloat(maxLoss.toFixed(2)),
    };
  }, [dailyProfitMap, sixYears, scopedHistoricalPnl]);

  // 共享平滑非线性柱状图配置（月档 12 柱 / 年档 6 柱）
  const barChartOption = useMemo(() => {
    const isMonthMode = viewMode === 'month';
    const labels = isMonthMode ? monthShortLabels() : yearModeSummary.items.map((i) => String(i.year));
    const values = isMonthMode
      ? monthModeSummary.monthlyTotals
      : yearModeSummary.items.map((i) => i.total);

    const axisColor = isDark ? 'rgba(235, 235, 245, 0.5)' : 'rgba(60, 60, 67, 0.55)';
    const splitColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(60, 60, 67, 0.08)';
    const riseClr = isDark ? '#ff564e' : '#d7261e';
    const fallClr = isDark ? '#30d158' : '#057a44';

    const anim =
      motionFps === 'off'
        ? { animation: false }
        : {
            animation: true,
            animationDuration: 420,
            animationEasing: 'cubicOut',
            animationDurationUpdate: 360,
            animationEasingUpdate: 'cubicInOut',
          };

    return {
      backgroundColor: 'transparent',
      ...anim,
      grid: { left: 8, right: 8, top: 18, bottom: 24, containLabel: true },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: isDark ? 'rgba(28, 28, 30, 0.96)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(60, 60, 67, 0.16)',
        textStyle: { color: isDark ? '#ffffff' : '#000000', fontSize: 12 },
        formatter: (params) => {
          const p = params?.[0];
          const v = Number(p?.value || 0);
          const title = isMonthMode ? p.axisValue : t('cal.yearLabel', { year: p.axisValue });
          return `${title}<br/>${t('cal.tooltip')}<strong style="color:${v >= 0 ? riseClr : fallClr}">${v >= 0 ? '+' : ''}¥${v.toFixed(2)}</strong>`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { show: false },
        axisLabel: { color: axisColor, fontSize: 10, interval: isMonthMode ? 'auto' : 0 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: axisColor, fontSize: 10 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          id: 'profit-bar',
          type: 'bar',
          barWidth: isMonthMode ? '54%' : '42%',
          data: values.map((val) => ({
            value: val,
            itemStyle: {
              color: val >= 0 ? riseClr : fallClr,
              borderRadius: val >= 0 ? [5, 5, 0, 0] : [0, 0, 5, 5],
            },
          })),
        },
      ],
    };
  }, [viewMode, monthModeSummary.monthlyTotals, yearModeSummary.items, isDark, motionFps]);

  const handlePrevPeriod = () => {
    if (viewMode === 'year') {
      setYearRangeEnd((y) => y - 6);
      return;
    }
    if (viewMode === 'month') {
      setCurrentYear((y) => y - 1);
      return;
    }
    if (currentMonth === 0) {
      setCurrentYear((y) => y - 1);
      setCurrentMonth(11);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextPeriod = () => {
    if (viewMode === 'year') {
      setYearRangeEnd((y) => Math.min(thisYear, y + 6));
      return;
    }
    if (viewMode === 'month') {
      setCurrentYear((y) => y + 1);
      return;
    }
    if (currentMonth === 11) {
      setCurrentYear((y) => y + 1);
      setCurrentMonth(0);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const selectedDayInfo = dailyProfitMap[selectedDate] || null;
  const activeSummary =
    viewMode === 'day'
      ? dayModeSummary
      : viewMode === 'month'
        ? monthModeSummary
        : yearModeSummary;

  const periodTitleText =
    viewMode === 'day'
      ? t('cal.period.month', { year: currentYear, month: currentMonth + 1 })
      : viewMode === 'month'
        ? t('cal.period.year', { year: currentYear })
        : t('cal.period.range', { from: sixYears[0], to: sixYears[5] });

  return (
    <div className="tab-page calendar-page">
      {/* 账户过滤 */}
      <div className="account-pills-bar">
        <button
          type="button"
          className={`account-pill ${selectedAccountId === 'all' ? 'active' : ''}`}
          onClick={() => selectAccount('all')}
        >
          {t('portfolio.account.all')}
        </button>
        {accounts.map((acc) => (
          <button
            key={acc.id}
            type="button"
            className={`account-pill ${selectedAccountId === acc.id ? 'active' : ''}`}
            onClick={() => selectAccount(acc.id)}
          >
            <span className="account-dot" style={{ background: acc.color }} />
            <span>{acc.name}</span>
          </button>
        ))}
        {onOpenHistoricalPnl && (
          <button
            type="button"
            className="account-pill cal-backfill-pill spring-press"
            onClick={() => onOpenHistoricalPnl(selectedAccountId)}
          >
            <PlusCircle size={12} strokeWidth={2.2} />
            <span>
              {scopedHistoricalPnl.length > 0
                ? t('cal.backfillCount', { count: scopedHistoricalPnl.length })
                : t('cal.backfill')}
            </span>
          </button>
        )}
      </div>

      {/* 周期导航 + 日 / 月 / 年三档纯圆胶囊滑块 */}
      <div className="calendar-controls">
        <div className="calendar-nav-group">
          <button
            type="button"
            className="cal-arrow-btn spring-press"
            onClick={handlePrevPeriod}
            {...{ 'aria-label': t('pa.prevPeriod') }}
          >
            <ChevronLeft size={16} strokeWidth={2.2} />
          </button>
          <span className="cal-period-title num-tabular">{periodTitleText}</span>
          <button
            type="button"
            className="cal-arrow-btn spring-press"
            onClick={handleNextPeriod}
            disabled={viewMode === 'year' && yearRangeEnd >= thisYear}
            {...{ 'aria-label': t('pa.nextPeriod') }}
          >
            <ChevronRight size={16} strokeWidth={2.2} />
          </button>
        </div>

        <SegmentedControl
          {...{ 'aria-label': t('cal.aria.dimension') }}
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={VIEW_OPTIONS}
          className="cal-mode-seg"
        />
      </div>

      {/* 周期统计汇总卡（3 张等宽对称圆角微格，彻底规整盈亏天数/胜率/极值排版） */}
      <div className="calendar-summary-card">
        <div className="cal-sum-main">
          <span className="cal-sum-label">{activeSummary.titleLabel}</span>
          <span
            className={`cal-sum-val num-tabular ${
              activeSummary.total > 0
                ? 'text-rise'
                : activeSummary.total < 0
                  ? 'text-fall'
                  : ''
            }`}
          >
            {activeSummary.total > 0 ? '+' : activeSummary.total < 0 ? '-' : ''}¥
            {Math.abs(activeSummary.total).toFixed(2)}
          </span>
        </div>

        <div className="cal-sum-stats-grid">
          <div className="cal-stat-tile">
            <span className="cal-stat-label">{activeSummary.winLossLabel}</span>
            <span className="cal-stat-val num-tabular">
              <span className="text-rise">{activeSummary.winCount}</span>
              <span className="cal-stat-sep">/</span>
              <span className="text-fall">{activeSummary.lossCount}</span>
            </span>
          </div>
          <div className="cal-stat-tile">
            <span className="cal-stat-label">{activeSummary.rateLabel}</span>
            <span className="cal-stat-val num-tabular">{activeSummary.winRate}%</span>
          </div>
          <div className="cal-stat-tile">
            <span className="cal-stat-label">{activeSummary.extremeLabel}</span>
            {(() => {
              const winTxt = formatFullPnl(activeSummary.maxWin);
              const lossTxt = formatFullPnl(activeSummary.maxLoss);
              const totalLen = winTxt.length + lossTxt.length + 1;
              const extremeTier = totalLen <= 9 ? 's' : totalLen <= 12 ? 'm' : totalLen <= 15 ? 'l' : 'xl';
              return (
                <span className={`cal-stat-val cal-stat-extreme num-tabular extreme-len-${extremeTier}`}>
                  <span className="text-rise">{winTxt}</span>
                  <span className="cal-stat-sep">/</span>
                  <span className="text-fall">{lossTxt}</span>
                </span>
              );
            })()}
          </div>
        </div>
      </div>

      {loading && (
        <div className="chart-loading" style={{ height: 56 }}>
          <div className="loading-spinner" />
          <span>{t('cal.rebuilding')}</span>
        </div>
      )}

      {involvedCodes.length === 0 ? (
        <div className="empty-guide-card">
          <div className="apple-empty-icon">
            <CalendarDays size={24} strokeWidth={1.9} />
          </div>
          <h3 className="empty-guide-title">{t('cal.empty.title')}</h3>
          <p className="empty-guide-desc">
            {t('cal.empty.desc')}
          </p>
        </div>
      ) : viewMode === 'day' ? (
        <div key="cal-pane-day" className="cal-day-pane cal-pane-motion">
          {/* 「日」档位：1~31 日圆角正方形日历网格 */}
          <div className="calendar-grid-card">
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
                const isSelected = selectedDate === cell.dateStr;
                const isToday = cell.dateStr === todayChinaDateStr();
                const cls = info
                  ? info.total >= 0
                    ? 'has-profit rise'
                    : 'has-profit fall'
                  : '';
                const pnlText = info ? formatFullPnl(info.total) : '';
                const pnlTier = pnlText ? getPnlLenTier(pnlText) : 's';

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    className={`calendar-day-cell ${cls} ${isSelected ? 'selected' : ''} ${
                      isToday ? 'today' : ''
                    }`}
                    onClick={() => setSelectedDate(cell.dateStr)}
                  >
                    <span className="day-num num-tabular">
                      {cell.day}
                      {info?.isEstimated && <span className="day-est-dot">{t('pa.estBadge')}</span>}
                    </span>
                    {info && (
                      <span className={`day-pnl num-tabular pnl-len-${pnlTier}`}>{pnlText}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 选中日期明细 */}
          <div className="calendar-detail-card">
            <div className="holding-toolbar">
              <div className="cal-detail-title-wrap">
                <span className="section-title-sm num-tabular">
                  {selectedDayInfo?.isEstimated
                    ? t('cal.dayDetailPlain', { date: selectedDate })
                    : t('cal.dayDetail', { date: selectedDate })}
                </span>
                {selectedDayInfo?.isEstimated && (
                  <span className="est-tag tag-est">{t('cal.inclEstimate')}</span>
                )}
              </div>
              {selectedDayInfo && (
                <span
                  className={`cal-day-total num-tabular ${
                    selectedDayInfo.total >= 0 ? 'text-rise' : 'text-fall'
                  }`}
                >
                  {selectedDayInfo.total > 0 ? '+' : selectedDayInfo.total < 0 ? '-' : ''}¥
                  {Math.abs(selectedDayInfo.total).toLocaleString('zh-CN', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              )}
            </div>

            {selectedDayInfo && selectedDayInfo.items.length > 0 ? (
              <div className="cal-day-items">
                {selectedDayInfo.items.map((item) => (
                  <div
                    key={`${item.code}-${item.isEstimated ? 'e' : 'o'}`}
                    className="cal-day-item"
                    onClick={() => {
                      const f = fundMap.get(item.code) || {
                        code: item.code,
                        name: item.name,
                        nav: 1,
                      };
                      onSelectFund?.(f);
                    }}
                  >
                    <div className="cal-item-left">
                      <span className="cal-item-name">{item.name}</span>
                      <span className="cal-item-code num-tabular">
                        {item.code}
                        {item.isEstimated ? t('cal.estSuffix') : ''}
                      </span>
                    </div>
                    <div className="cal-item-right num-tabular">
                      <span
                        className={`cal-item-pnl ${item.profit >= 0 ? 'text-rise' : 'text-fall'}`}
                      >
                        {item.profit > 0 ? '+' : item.profit < 0 ? '-' : ''}¥
                        {Math.abs(item.profit).toFixed(2)}
                      </span>
                      <span
                        className={`cal-item-pct ${
                          item.changePercent >= 0 ? 'text-rise' : 'text-fall'
                        }`}
                      >
                        {item.changePercent >= 0 ? '+' : ''}
                        {item.changePercent.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="card-empty">{t('cal.cardEmpty')}</div>
            )}
          </div>
        </div>
      ) : (
        <div className="calendar-period-view">
          <div className="chart-container" style={{ padding: 14 }}>
            <LiteChart
              key="cal-bar-chart"
              option={barChartOption}
              style={{ height: 184, width: '100%' }}
              notMerge={false}
            />
          </div>

          {viewMode === 'month' ? (
            /* 「月」档位：4×3 = 12 个 1:1 圆角正方形月份格 */
            <div key="cal-grid-month" className="month-square-grid cal-pane-motion">
              {MONTHS.map((label, idx) => {
                const val = monthModeSummary.monthlyTotals[idx];
                const hasData = monthModeSummary.monthlyHasData[idx];
                const cls = hasData ? (val > 0 ? 'rise' : val < 0 ? 'fall' : '') : '';
                return (
                  <button
                    key={label}
                    type="button"
                    className={`cal-square-card month-square-card spring-press ${cls}`}
                    onClick={() => {
                      setCurrentMonth(idx);
                      setViewMode('day');
                    }}
                  >
                    <span className="sq-label">{label}</span>
                    <span
                      className={`sq-val num-tabular ${
                        hasData && val > 0
                          ? 'text-rise'
                          : hasData && val < 0
                            ? 'text-fall'
                            : 'text-muted'
                      } ${hasData ? `sq-len-${getPnlLenTier(formatFullPnl(val, true))}` : ''}`}
                    >
                      {!hasData ? '--' : formatFullPnl(val, true)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            /* 「年」档位：3×2 = 近 6 年 1:1 圆角正方形年份格 */
            <div key="cal-grid-year" className="year-square-grid cal-pane-motion">
              {yearModeSummary.items.map((item) => {
                const cls = item.hasData ? (item.total > 0 ? 'rise' : item.total < 0 ? 'fall' : '') : '';
                const activeDays = item.winDays + item.lossDays;
                return (
                  <button
                    key={item.year}
                    type="button"
                    className={`cal-square-card year-square-card spring-press ${cls}`}
                    onClick={() => {
                      setCurrentYear(item.year);
                      setViewMode('month');
                    }}
                  >
                    <span className="sq-year-label num-tabular">{t('cal.yearLabel', { year: item.year })}</span>
                    <span
                      className={`sq-year-val num-tabular ${
                        item.hasData && item.total > 0
                          ? 'text-rise'
                          : item.hasData && item.total < 0
                            ? 'text-fall'
                            : 'text-muted'
                      } ${item.hasData ? `sq-year-len-${getPnlLenTier(formatFullPnl(item.total, true))}` : ''}`}
                    >
                      {!item.hasData ? '--' : formatFullPnl(item.total, true)}
                    </span>
                    <span className="sq-year-sub num-tabular">
                      {activeDays > 0
                  ? t('cal.winLossDays', { win: item.winDays, loss: item.lossDays })
                  : t('cal.noRecords')}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(ProfitCalendarView);
