/**
 * QuantBacktestCard — 「智囊」内嵌 AI 基金量化回测结果卡片
 * - 3 线净值对比图（我的策略 vs 买入持有 vs 固定周定投）
 * - 核心风险收益 KPI + 70%/30% 样本内外盲测对照 + 调参前后 Diff
 * - 一键反哺到本地策略库（useStrategyStore）+ 本地导出 .skill.md 分享文件
 */

import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import LiteChart from '../ui/LiteChart';
import useSettingsStore from '../../store/useSettingsStore';
import useStrategyStore from '../../store/useStrategyStore';
import { t, useI18n } from '../../i18n';

function formatSigned(val, suffix = '%') {
  const n = Number(val) || 0;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}${suffix}`;
}

export default function QuantBacktestCard({ result, onSaved, onNotify }) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const saveQuantStrategy = useStrategyStore((s) => s.saveQuantStrategy);
  const isDark = effectiveTheme === 'dark';

  const [saved, setSaved] = useState(Boolean(result?.savedStrategyId));

  const chartOption = useMemo(() => {
    const curve = result?.curve || {};
    const labels = curve.labels || [];
    const strat = curve.strategyPct || [];
    const bh = curve.buyHoldPct || [];
    const dca = curve.weeklyDcaPct || [];
    const lastStrat = strat.length > 0 ? strat[strat.length - 1] : 0;

    const riseCol = isDark ? '#ff453a' : '#ef3b30';
    const fallCol = isDark ? '#30d158' : '#00a854';
    const stratCol = lastStrat >= 0 ? riseCol : fallCol;
    const bhCol = isDark ? '#5ea8ff' : '#0a84ff';
    const dcaCol = isDark ? '#ff9f0a' : '#d97706';
    const axisCol = isDark ? 'rgba(235,235,245,0.48)' : 'rgba(60,60,67,0.56)';
    const splitCol = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)';

    return {
      animation: false,
      grid: { left: 42, right: 10, top: 12, bottom: 22 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? 'rgba(28,28,30,0.92)' : 'rgba(255,255,255,0.95)',
        borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
        textStyle: { color: isDark ? '#f5f5f7' : '#1d1d1f', fontSize: 11 },
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: labels.map((d) => String(d).slice(5)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisCol,
          fontSize: 10,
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
          color: axisCol,
          fontSize: 10,
          formatter: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(0)}%`,
        },
      },
      series: [
        {
          name: t('qb.title'),
          type: 'line',
          data: strat,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: stratCol, width: 2.2 },
          itemStyle: { color: stratCol },
        },
        {
          name: t('qb.buyHold'),
          type: 'line',
          data: bh,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: bhCol, width: 1.5 },
          itemStyle: { color: bhCol },
        },
        {
          name: t('qb.weeklyDca'),
          type: 'line',
          data: dca,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: dcaCol, width: 1.4, type: 'dashed' },
          itemStyle: { color: dcaCol },
        },
      ],
    };
  }, [result?.curve, isDark]);

  if (!result || !result.ok) return null;

  const { dsl, metrics: m, benchmarks: bm, splitValidation: split, dateRange, diffFromPrev } = result;

  const handleSaveToLibrary = () => {
    const created = saveQuantStrategy(dsl, result);
    if (created) {
      setSaved(true);
      onSaved?.(created.id);
      onNotify?.(t('qb.savedBack', { name: dsl.name }));
    }
  };

  const handleExportLocal = async () => {
    const payload = JSON.stringify(
      {
        schemaVersion: '1.0',
        exportedAt: new Date().toISOString(),
        dsl,
        backtest: {
          dateRange,
          metrics: m,
          benchmarks: bm,
          splitValidation: split,
        },
      },
      null,
      2
    );
    try {
      const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${dsl.name || dsl.fundCode}-quant.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify?.(t('qb.exported'));
    } catch {
      await navigator.clipboard?.writeText(payload).catch(() => {});
      onNotify?.(t('qb.copied'));
    }
  };

  return (
    <div className="advisor-report-card quant-bt-card">
      <div className="quant-bt-head">
        <div className="quant-bt-title-wrap">
          <Activity size={14} className="text-accent" />
          <span className="advisor-report-title">{dsl.name}</span>
        </div>
        <span className="advisor-risk-badge num-tabular">
          {t('qb.meta', { name: dsl.fundName || dsl.fundCode, days: dateRange.tradingDays })}
        </span>
      </div>

      {/* 调参前后 Diff 对比条 */}
      {diffFromPrev && (
        <div className="quant-diff-strip num-tabular">
          <TrendingUp size={12} />
          <span>{t('qb.diffTitle')}</span>
          <strong className={diffFromPrev.returnDeltaPct >= 0 ? 'text-rise' : 'text-fall'}>
            {t('qb.diffReturn', { value: formatSigned(diffFromPrev.returnDeltaPct) })}
          </strong>
          <span>·</span>
          <strong className={diffFromPrev.drawdownDeltaPct >= 0 ? 'text-rise' : 'text-fall'}>
            {t('qb.diffDrawdown', {
              direction: diffFromPrev.drawdownDeltaPct >= 0 ? t('qb.narrow') : t('qb.widen'),
              value: Math.abs(diffFromPrev.drawdownDeltaPct).toFixed(2),
            })}
          </strong>
          <span>·</span>
          <span>{t('qb.diffSharpe', { value: formatSigned(diffFromPrev.sharpeDelta, '') })}</span>
        </div>
      )}

      {/* 三线图例 */}
      <div className="quant-legend-row num-tabular">
        <span className="quant-legend-item">
          <i className={`quant-dot ${m.totalReturnPct >= 0 ? 'is-rise' : 'is-fall'}`} />
          <span>{t('qb.legendStrategy', { value: formatSigned(m.totalReturnPct) })}</span>
        </span>
        <span className="quant-legend-item">
          <i className="quant-dot is-bench" />
          <span>{t('qb.legendBuyHold', { value: formatSigned(bm.buyHold.totalReturnPct) })}</span>
        </span>
        <span className="quant-legend-item">
          <i className="quant-dot is-dca" />
          <span>{t('qb.legendDca', { value: formatSigned(bm.weeklyDca.totalReturnPct) })}</span>
        </span>
      </div>

      {/* 三线净值对比图 */}
      <div className="quant-chart-box">
        <LiteChart
          key={`qt-${dsl.fundCode}-${dateRange.tradingDays}-${m.totalReturnPct}`}
          option={chartOption}
          style={{ height: 158, width: '100%' }}
          notMerge
          lazyUpdate={false}
        />
      </div>

      {/* 核心量化指标网格 */}
      <div className="quant-kpi-grid num-tabular">
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.annual')}</span>
          <strong className={`advisor-kpi-v ${m.annualizedReturnPct >= 0 ? 'text-rise' : 'text-fall'}`}>
            {formatSigned(m.annualizedReturnPct)}
          </strong>
        </div>
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.drawdown')}</span>
          <strong className="advisor-kpi-v text-fall">{m.maxDrawdownPct.toFixed(2)}%</strong>
        </div>
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.sharpe')}</span>
          <strong className="advisor-kpi-v">
            {m.sharpeRatio.toFixed(2)} / {m.winRatePct}%
          </strong>
        </div>
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.excess')}</span>
          <strong className={`advisor-kpi-v ${m.excessVsBuyHoldPct >= 0 ? 'text-rise' : 'text-fall'}`}>
            {formatSigned(m.excessVsBuyHoldPct)}
          </strong>
        </div>
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.trades')}</span>
          <strong className="advisor-kpi-v">
            {t('qb.tradesValue', { count: m.tradeCount, fees: Math.round(m.totalFees) })}
          </strong>
        </div>
        <div className="advisor-kpi">
          <span className="advisor-kpi-k">{t('qb.kpi.sevenDay')}</span>
          <strong className="advisor-kpi-v">{t('qb.sevenDayValue', { count: m.sevenDayBlockedCount })}</strong>
        </div>
      </div>

      {/* 样本内（前70%） vs 样本外（后30%）防过拟合验证 */}
      {split?.inSample && split?.outSample && (
        <div className="quant-split-box num-tabular">
          <div className="quant-split-head">
            <ShieldCheck size={12} />
            <span>{t('qb.splitNote')}</span>
          </div>
          <div className="quant-split-rows">
            <div className="quant-split-row">
              <span>{t('qb.inSample')}</span>
              <span className={split.inSample.totalReturnPct >= 0 ? 'text-rise' : 'text-fall'}>
                {t('qb.return', { value: formatSigned(split.inSample.totalReturnPct) })}
              </span>
              <span>{t('qb.drawdown', { value: split.inSample.maxDrawdownPct.toFixed(1) })}</span>
            </div>
            <div className="quant-split-row">
              <span>{t('qb.outSample')}</span>
              <span className={split.outSample.totalReturnPct >= 0 ? 'text-rise' : 'text-fall'}>
                {t('qb.return', { value: formatSigned(split.outSample.totalReturnPct) })}
              </span>
              <span>{t('qb.drawdown', { value: split.outSample.maxDrawdownPct.toFixed(1) })}</span>
            </div>
          </div>
        </div>
      )}

      {/* 反哺软件 & 本地导出操作栏 */}
      <div className="quant-bt-actions">
        <button
          type="button"
          className={`quant-save-btn spring-press ${saved ? 'is-saved' : ''}`}
          disabled={saved}
          onClick={handleSaveToLibrary}
        >
          {saved ? <CheckCircle2 size={14} /> : <Sparkles size={14} />}
          <span>{saved ? t('qb.saved') : t('qb.saveAndEnable')}</span>
        </button>

        <button
          type="button"
          className="quant-export-btn spring-press"
          onClick={handleExportLocal}
          {...{ 'aria-label': t('qb.exportFile') }}
        >
          <Download size={14} />
          <span>{t('qb.export')}</span>
        </button>
      </div>
    </div>
  );
}
