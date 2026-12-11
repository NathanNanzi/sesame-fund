/**
 * sparklineAlign — 基金当日分时单一曲线真值对齐内核（列表微缩图 & 详情分时图共用）
 * - 强制保证：头部盘中估值涨跌方向 === 列表微缩图末点与红绿色 === 详情分时图末点与红绿色
 * - 当重仓股加权曲线与整基估算（含非重仓/官方估值）存在偏差或反号时，做零轴锚定线性端值校准，保留盘中波动形态并消除红绿打架
 */

const SYNTHETIC_TRADE_TIMES = [
  '09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00', '11:30',
  '13:15', '13:30', '13:45', '14:00', '14:15', '14:30', '14:45', '15:00',
];

function buildSyntheticSmoothValues(targetPct) {
  const n = SYNTHETIC_TRADE_TIMES.length;
  if (Math.abs(targetPct) < 0.005) {
    return Array(n).fill(0);
  }
  const values = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const smooth = t * t * (3 - 2 * t);
    const microWave = Math.sin(t * Math.PI * 2.5) * Math.abs(targetPct) * 0.08 * (1 - t);
    values.push(Number((targetPct * smooth + microWave).toFixed(3)));
  }
  values[0] = 0;
  values[n - 1] = Number(targetPct.toFixed(3));
  return values;
}

export function alignIntradaySparkline(rawSpark, targetPct) {
  const hasTarget = typeof targetPct === 'number' && Number.isFinite(targetPct);
  const rawVals = Array.isArray(rawSpark?.values) ? rawSpark.values : [];

  if (rawVals.length >= 2) {
    if (!hasTarget) {
      return { values: rawVals, baseline: 0, isIntraday: true, calibrated: false };
    }
    const last = rawVals[rawVals.length - 1];
    const diff = targetPct - last;
    const signMismatch = (last < 0 && targetPct >= 0) || (last >= 0 && targetPct < 0);
    if (Math.abs(diff) > 0.02 || signMismatch) {
      const denom = Math.max(1, rawVals.length - 1);
      const calibrated = rawVals.map((v, i) =>
        Number((v + diff * (i / denom)).toFixed(3))
      );
      calibrated[calibrated.length - 1] = Number(targetPct.toFixed(3));
      return { values: calibrated, baseline: 0, isIntraday: true, calibrated: true };
    }
    return { values: rawVals, baseline: 0, isIntraday: true, calibrated: false };
  }

  if (hasTarget) {
    return {
      values: buildSyntheticSmoothValues(targetPct),
      baseline: 0,
      isIntraday: false,
      calibrated: true,
    };
  }

  return null;
}

/**
 * 详情页 FundChart 分时曲线对齐（与 alignIntradaySparkline 使用完全一致的零轴校准公式）
 */
export function alignFundIntradayCurve(rawCurve, targetPct) {
  const hasTarget = typeof targetPct === 'number' && Number.isFinite(targetPct);
  const rawPts = Array.isArray(rawCurve?.points) ? rawCurve.points : [];

  if (rawPts.length >= 2) {
    const rawVals = rawPts.map((p) => Number(p.pct) || 0);
    const aligned = alignIntradaySparkline({ values: rawVals }, hasTarget ? targetPct : null);
    const nextPts = rawPts.map((p, idx) => ({
      time: p.time,
      pct: Number((aligned.values[idx] ?? p.pct ?? 0).toFixed(2)),
    }));
    return {
      ...(rawCurve || {}),
      points: nextPts,
      calibrated: Boolean(aligned.calibrated),
      isSynthetic: false,
    };
  }

  if (hasTarget) {
    const synthVals = buildSyntheticSmoothValues(targetPct);
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    return {
      date: rawCurve?.date || rawCurve?.tradeDate || today,
      tradeDate: rawCurve?.tradeDate || rawCurve?.date || today,
      basisCount: 0,
      coveredCount: 0,
      calibrated: true,
      isSynthetic: true,
      points: SYNTHETIC_TRADE_TIMES.map((time, idx) => ({
        time,
        pct: Number(synthVals[idx].toFixed(2)),
      })),
    };
  }

  return rawCurve || { date: '', points: [], basisCount: 0, calibrated: false, isSynthetic: false };
}
