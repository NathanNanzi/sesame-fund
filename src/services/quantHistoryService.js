/**
 * quantHistoryService — 获取中国公募基金多年度复权历史净值（供确定性量化回测与每日实盘信号使用）
 * 优先走东方财富 pingzhongdata/{code}.js 单请求拿到 Data_ACWorthTrend（复权累计净值）+ 真实申购折扣费率；
 * 异常时自动回退至 fundService.fetchFundHistory。
 */

import { httpGetText } from './httpClient';
import { fetchFundHistory } from './fundService';

const HISTORY_CACHE = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

function formatTsDate(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 解析东方财富 pingzhongdata JS 文本中的复权累计净值与真实申购费率
 */
export function parsePingzhongQuantData(jsText = '') {
  const txt = String(jsText || '');
  const acMatch = txt.match(/Data_ACWorthTrend\s*=\s*(\[[\s\S]*?\]);/);
  let points = [];

  if (acMatch) {
    try {
      const raw = JSON.parse(acMatch[1]);
      if (Array.isArray(raw)) {
        points = raw
          .map((item) => {
            if (!Array.isArray(item) || item.length < 2) return null;
            const ts = Number(item[0]);
            const nav = Number(item[1]);
            if (!Number.isFinite(ts) || !Number.isFinite(nav) || nav <= 0) return null;
            return { date: formatTsDate(ts), nav };
          })
          .filter(Boolean);
      }
    } catch {
      points = [];
    }
  }

  // 兜底：若无 ACWorthTrend，尝试 Data_netWorthTrend
  if (points.length < 20) {
    const nwMatch = txt.match(/Data_netWorthTrend\s*=\s*(\[[\s\S]*?\]);/);
    if (nwMatch) {
      try {
        const raw = JSON.parse(nwMatch[1]);
        if (Array.isArray(raw)) {
          points = raw
            .map((item) => {
              const ts = Number(item?.x);
              const nav = Number(item?.y);
              if (!Number.isFinite(ts) || !Number.isFinite(nav) || nav <= 0) return null;
              return { date: formatTsDate(ts), nav };
            })
            .filter(Boolean);
        }
      } catch {
        points = [];
      }
    }
  }

  const rateMatch = txt.match(/fund_Rate\s*=\s*"([^"]*)"/);
  const parsedRatePct = rateMatch ? parseFloat(rateMatch[1]) : NaN;
  const buyFeeRate = Number.isFinite(parsedRatePct)
    ? Math.max(0, Math.min(0.02, parsedRatePct / 100))
    : 0.0015;

  const nameMatch = txt.match(/fS_name\s*=\s*"([^"]*)"/);
  const fundName = nameMatch ? nameMatch[1] : '';

  return { points, buyFeeRate, fundName };
}

/**
 * 拉取单只基金全历史复权净值（用于量化回测，带 10 分钟内存缓存）
 */
export async function fetchQuantAdjustedHistory(fundCode, force = false) {
  const code = String(fundCode || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, points: [], buyFeeRate: 0.0015, error: '请提供有效的 6 位基金代码' };
  }

  const cached = HISTORY_CACHE.get(code);
  if (!force && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.payload;
  }

  try {
    const jsText = await httpGetText(`/api/pingzhong/pingzhongdata/${code}.js`);
    const parsed = parsePingzhongQuantData(jsText);
    if (parsed.points.length >= 30) {
      const payload = {
        ok: true,
        code,
        fundName: parsed.fundName,
        points: parsed.points,
        buyFeeRate: parsed.buyFeeRate,
        source: 'eastmoney-acworth',
      };
      HISTORY_CACHE.set(code, { ts: Date.now(), payload });
      return payload;
    }
  } catch {
    // fall through to lsjz
  }

  try {
    const fallback = await fetchFundHistory(code, '1y');
    const points = (fallback || [])
      .map((item) => ({
        date: item.date,
        nav: Number(item.accNav) > 0 ? Number(item.accNav) : Number(item.nav),
      }))
      .filter((p) => p.date && p.nav > 0);
    if (points.length >= 20) {
      const payload = {
        ok: true,
        code,
        fundName: '',
        points,
        buyFeeRate: 0.0015,
        source: 'eastmoney-lsjz',
      };
      HISTORY_CACHE.set(code, { ts: Date.now(), payload });
      return payload;
    }
  } catch {
    // ignore
  }

  return { ok: false, code, points: [], buyFeeRate: 0.0015, error: `未能获取基金 ${code} 的历史净值数据` };
}
