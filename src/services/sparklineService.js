/**
 * sparklineService — 基金当日分时 / 板块分时 迷你走势线数据层（全量拉取 + 逐批回填 + 端值校准）
 * - 基金缩略图（v2.7 全面升级）：拉取每只基金真实前十大重仓股加权分时曲线（零轴 = 昨收 0%），
 *   单股分时共享缓存大幅提速；纯债/货币等无重仓股基金自动生成零轴基准平滑微曲线，确保每只基金走势与右侧当日涨幅严格一一对应。
 * - 行情板块缩略图：全量 30 条不截断，每批 4 条渐进回填 + 失败重试 + 15 日日K 兜底。
 */

import { fetchFundHoldings } from './fundProfileService';
import {
  fetchFundIntradayCurve,
  fetchSectorIntraday,
  fetchSectorKline,
} from './marketDataService';
import { alignIntradaySparkline } from '../utils/sparklineAlign';

export { alignIntradaySparkline };

const FUND_SPARK_KEY = 'yangji-fund-intraday-sparks-v2';
const FUND_SPARK_TTL_MS = 5 * 60 * 1000;
const SECTOR_SPARK_KEY = 'yangji-sector-sparks-v3';
const SECTOR_SPARK_TTL_MS = 15 * 60 * 1000;
const fundSparkMem = new Map();
const sectorSparkMem = new Map();
const fundSparkListeners = new Set();

function persistFundSparkCache() {
  try {
    localStorage.setItem(
      FUND_SPARK_KEY,
      JSON.stringify({ ts: Date.now(), map: Object.fromEntries(fundSparkMem.entries()) })
    );
  } catch {}
}

function notifyFundSparkListeners(patch) {
  if (!patch || Object.keys(patch).length === 0) return;
  for (const fn of fundSparkListeners) {
    try {
      fn(patch);
    } catch {}
  }
}

/**
 * 订阅基金缩略图实时更新（如详情页拉出最新重仓分时曲线后，0ms 同步回持有/自选列表）
 */
export function subscribeFundSparklines(listener) {
  if (typeof listener !== 'function') return () => {};
  fundSparkListeners.add(listener);
  return () => {
    fundSparkListeners.delete(listener);
  };
}

/**
 * 将详情页拉取到的真实分时曲线同步写入缩略图单一真源并广播，保证列表与详情严格一致
 */
export function syncFundSparklineFromCurve(code, curve) {
  if (!code || !curve || !Array.isArray(curve.points) || curve.points.length < 4) return null;
  const pcts = downsample(
    curve.points.map((p) => Number(p.pct)).filter(Number.isFinite),
    28
  );
  if (pcts.length < 2) return null;
  const entry = {
    values: pcts,
    baseline: 0,
    tradeDate: curve.tradeDate || curve.date || '',
    isIntraday: true,
  };
  fundSparkMem.set(code, entry);
  persistFundSparkCache();
  notifyFundSparkListeners({ [code]: entry });
  return entry;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function downsample(arr, maxPts = 28) {
  if (!Array.isArray(arr) || arr.length <= maxPts) return arr || [];
  const step = (arr.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts; i++) {
    out.push(arr[Math.round(i * step)]);
  }
  return out;
}

export function getCachedFundSparklines() {
  if (fundSparkMem.size === 0) {
    try {
      const store = JSON.parse(localStorage.getItem(FUND_SPARK_KEY) || '{}');
      if (store.ts && Date.now() - store.ts < FUND_SPARK_TTL_MS && store.map) {
        for (const [k, v] of Object.entries(store.map)) {
          fundSparkMem.set(k, v);
        }
      }
    } catch {}
  }
  return Object.fromEntries(fundSparkMem.entries());
}

async function fetchOneFundIntradaySpark(code) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const holdingRes = await fetchFundHoldings(code).catch(() => null);
      const holdings = holdingRes?.items || holdingRes?.holdings || [];
      if (holdings.length > 0) {
        const curve = await fetchFundIntradayCurve(code, holdings, 85);
        if (curve?.points?.length >= 4) {
          const pcts = downsample(
            curve.points.map((p) => Number(p.pct)).filter(Number.isFinite),
            28
          );
          if (pcts.length >= 2) {
            return {
              values: pcts,
              baseline: 0,
              tradeDate: curve.tradeDate || curve.date || '',
              isIntraday: true,
            };
          }
        }
      }
    } catch {}
    if (attempt === 0) await sleep(180);
  }
  return null;
}

export async function batchFetchFundSparklines(codes = [], options = {}) {
  const { onChunk, signal } = options || {};
  const unique = Array.from(new Set(codes.filter(Boolean)));
  const cached = getCachedFundSparklines();
  const missing = unique.filter((c) => !cached[c]);

  if (missing.length === 0) return cached;

  const result = { ...cached };
  const batchSize = 3;

  for (let i = 0; i < missing.length; i += batchSize) {
    if (signal?.aborted) break;
    const slice = missing.slice(i, i + batchSize);
    const chunk = {};
    await Promise.all(
      slice.map(async (code) => {
        const entry = await fetchOneFundIntradaySpark(code);
        if (entry) {
          fundSparkMem.set(code, entry);
          result[code] = entry;
          chunk[code] = entry;
        }
      })
    );
    if (Object.keys(chunk).length > 0) {
      onChunk?.(chunk);
    }
    if (i + batchSize < missing.length) await sleep(50);
  }

  try {
    localStorage.setItem(
      FUND_SPARK_KEY,
      JSON.stringify({ ts: Date.now(), map: Object.fromEntries(fundSparkMem.entries()) })
    );
  } catch {}

  return result;
}

export function getCachedSectorSparklines() {
  if (sectorSparkMem.size === 0) {
    try {
      const store = JSON.parse(localStorage.getItem(SECTOR_SPARK_KEY) || '{}');
      if (store.ts && Date.now() - store.ts < SECTOR_SPARK_TTL_MS && store.map) {
        for (const [k, v] of Object.entries(store.map)) {
          sectorSparkMem.set(k, v);
        }
      }
    } catch {}
  }
  return Object.fromEntries(sectorSparkMem.entries());
}

async function fetchOneSectorSpark(code) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const intra = await fetchSectorIntraday(code, 1);
      if (intra?.points?.length >= 2) {
        const values = downsample(
          intra.points.map((p) => p.price).filter(Number.isFinite),
          28
        );
        if (values.length >= 2) {
          return { values, baseline: intra.preClose || values[0] };
        }
      }
    } catch {}
    if (attempt === 0) await sleep(150);
  }

  try {
    const klines = await fetchSectorKline(code, 'day', 15);
    if (Array.isArray(klines) && klines.length >= 2) {
      const values = klines.map((k) => k.close).filter(Number.isFinite);
      if (values.length >= 2) {
        return { values, baseline: klines[0].open || values[0] };
      }
    }
  } catch {}

  return null;
}

export async function batchFetchSectorSparklines(ptCodes = [], options = {}) {
  const { onChunk, signal } = options || {};
  const unique = Array.from(new Set(ptCodes.filter(Boolean)));
  const result = getCachedSectorSparklines();
  const missing = unique.filter((c) => !result[c]);
  if (missing.length === 0) return result;

  const batchSize = 4;
  for (let i = 0; i < missing.length; i += batchSize) {
    if (signal?.aborted) break;
    const slice = missing.slice(i, i + batchSize);
    const chunk = {};
    await Promise.all(
      slice.map(async (code) => {
        const entry = await fetchOneSectorSpark(code);
        if (entry) {
          sectorSparkMem.set(code, entry);
          result[code] = entry;
          chunk[code] = entry;
        }
      })
    );
    if (Object.keys(chunk).length > 0) {
      onChunk?.(chunk);
    }
    if (i + batchSize < missing.length) await sleep(80);
  }

  try {
    localStorage.setItem(
      SECTOR_SPARK_KEY,
      JSON.stringify({
        ts: Date.now(),
        map: Object.fromEntries(sectorSparkMem.entries()),
      })
    );
  } catch {}

  return result;
}
