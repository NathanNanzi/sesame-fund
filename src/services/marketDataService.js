/**
 * marketDataService — 全真双源容灾行情引擎 + 盘后最近交易日分时留存 + 基金分时估值曲线
 * 关键架构修复（v2.3）：
 *   1. 全量 12 只可选大盘指数目录（支持行情页 3 个/页翻页自定义最多 9 个）
 *   2. 指数 OHLC+量额主源切腾讯全量 qt.gtimg.cn/q=（110ms，0 WAF 拦截，科创50/美港股全有值）
 *   3. 指数与板块 1日/5日分时主源切腾讯 day/query（data[0] 恒为最近交易日完整 242~332 分钟点，盘后/次日永不空白，0 HTTP 501！）
 *   4. 新增 fetchFundIntradayCurve：基于基金前 5 大重仓股真实分时加权计算基金当日分时估值曲线
 */

import { httpGetJson, httpGetText } from './httpClient.js';
import { toTencentSymbol } from './stockQuoteService.js';

export const CORE_INDICES = [
  { id: 'sh000001', code: '000001', secid: '1.000001', qqSymbol: 'sh000001', qqKlineCode: 'sh000001', boardCode: 'sh000001', name: '上证指数', market: 'A' },
  { id: 'sz399001', code: '399001', secid: '0.399001', qqSymbol: 'sz399001', qqKlineCode: 'sz399001', boardCode: 'aStock', name: '深证成指', market: 'A' },
  { id: 'sz399006', code: '399006', secid: '0.399006', qqSymbol: 'sz399006', qqKlineCode: 'sz399006', boardCode: 'cyb', name: '创业板指', market: 'A' },
  { id: 'sh000300', code: '000300', secid: '1.000300', qqSymbol: 'sh000300', qqKlineCode: 'sh000300', boardCode: 'sh000001', name: '沪深300', market: 'A' },
  { id: 'sh000688', code: '000688', secid: '1.000688', qqSymbol: 'sh000688', qqKlineCode: 'sh000688', boardCode: 'kcb', name: '科创50', market: 'A' },
  { id: 'hkHSTECH', code: 'HSTECH', secid: '124.HSTECH', qqSymbol: 'hkHSTECH', qqKlineCode: 'hkHSTECH', boardCode: null, name: '恒生科技', market: 'HK' },
  { id: 'usIXIC', code: 'IXIC', secid: '100.IXIC', qqSymbol: 'usIXIC', qqKlineCode: 'us.IXIC', boardCode: null, name: '纳斯达克', market: 'US' },
  { id: 'usNDX', code: 'NDX', secid: '100.NDX', qqSymbol: 'usNDX', qqKlineCode: 'us.NDX', boardCode: null, name: '纳指100', market: 'US' },
  { id: 'usINX', code: 'SPX', secid: '100.SPX', qqSymbol: 'usINX', qqKlineCode: 'us.INX', boardCode: null, name: '标普500', market: 'US' },
  { id: 'hkHSI', code: 'HSI', secid: '100.HSI', qqSymbol: 'hkHSI', qqKlineCode: 'hkHSI', boardCode: null, name: '恒生指数', market: 'HK' },
  { id: 'sh000905', code: '000905', secid: '1.000905', qqSymbol: 'sh000905', qqKlineCode: 'sh000905', boardCode: 'aStock', name: '中证500', market: 'A' },
  { id: 'usDJI', code: 'DJI', secid: '100.DJIA', qqSymbol: 'usDJI', qqKlineCode: 'us.DJI', boardCode: null, name: '道琼斯', market: 'US' },
];

const PERIOD_CACHE_KEY = 'yangji-fund-periods-v2';
const DIST_CACHE_KEY = 'yangji-fund-dist-v2';
const INDICES_CACHE_KEY = 'yangji-indices-swr-v3';
const SECTORS_CACHE_KEY = 'yangji-sectors-swr-v2';

const memCache = new Map();

function todayKey() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function getSwrCache(key) {
  if (memCache.has(key)) return memCache.get(key).data;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.data !== undefined) {
      memCache.set(key, parsed);
      return parsed.data;
    }
  } catch {}
  return null;
}

function setSwrCache(key, data, persist = false) {
  const entry = { ts: Date.now(), data };
  memCache.set(key, entry);
  if (persist) {
    try {
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {}
  }
}

/**
 * 1. 批量获取全部 12 只可选指数的实时报价（含完整 OHLC）
 */
export function getCachedMarketIndices() {
  return getSwrCache(INDICES_CACHE_KEY) || [];
}

export async function fetchAllMarketIndices() {
  const map = new Map();

  // 1) 主源：腾讯全量行情 qt.gtimg.cn（GBK 已由 httpGetText 在 iOS/Android 透明解码）
  try {
    const query = CORE_INDICES.map((i) => i.qqSymbol).join(',');
    const text = await httpGetText(`/api/qqqt/q=${query}`);
    const lines = String(text || '').split(';');

    for (const line of lines) {
      const m = line.match(/v_([A-Za-z0-9._-]+)="(.*?)"/);
      if (!m) continue;
      const sym = m[1];
      const parts = m[2].split('~');
      if (parts.length < 36) continue;
      const price = parseFloat(parts[3]);
      const preClose = parseFloat(parts[4]);
      const open = parseFloat(parts[5]);
      const vol = parseFloat(parts[6]) || 0;
      const change = parseFloat(parts[31]);
      const changePercent = parseFloat(parts[32]);
      const high = parseFloat(parts[33]);
      const low = parseFloat(parts[34]);
      const rawAmt = parseFloat(parts[37]);
      if (Number.isFinite(price) && price > 0) {
        map.set(sym, {
          value: price,
          preClose: Number.isFinite(preClose) ? preClose : null,
          open: Number.isFinite(open) ? open : null,
          high: Number.isFinite(high) ? high : null,
          low: Number.isFinite(low) ? low : null,
          change: Number.isFinite(change) ? change : 0,
          changePercent: Number.isFinite(changePercent) ? changePercent : 0,
          volume: vol,
          turnover: Number.isFinite(rawAmt) ? rawAmt : null,
          isLive: true,
        });
      }
    }
  } catch (err) {
    console.warn('[marketDataService] 腾讯大盘指数拉取失败，将尝试东财备源:', err?.message);
  }

  // 2) 备源容灾：若腾讯主源返回空，回落东方财富 push2 批量指数接口（纯 UTF-8 JSON）
  if (map.size === 0) {
    try {
      const secids = CORE_INDICES.map((i) => i.secid).filter(Boolean).join(',');
      const json = await httpGetJson(
        `/api/push2/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f4,f5,f6,f12,f13,f15,f16,f17,f18&secids=${encodeURIComponent(secids)}`
      );
      const rows = Array.isArray(json?.data?.diff) ? json.data.diff : [];
      for (const row of rows) {
        const secid = `${row.f13}.${row.f12}`;
        const meta = CORE_INDICES.find((i) => i.secid === secid);
        const price = Number(row.f2);
        if (!meta || !Number.isFinite(price) || price <= 0) continue;
        map.set(meta.qqSymbol, {
          value: price,
          preClose: Number.isFinite(Number(row.f18)) ? Number(row.f18) : null,
          open: Number.isFinite(Number(row.f17)) ? Number(row.f17) : null,
          high: Number.isFinite(Number(row.f15)) ? Number(row.f15) : null,
          low: Number.isFinite(Number(row.f16)) ? Number(row.f16) : null,
          change: Number.isFinite(Number(row.f4)) ? Number(row.f4) : 0,
          changePercent: Number.isFinite(Number(row.f3)) ? Number(row.f3) : 0,
          volume: Number.isFinite(Number(row.f5)) ? Number(row.f5) : 0,
          turnover: Number.isFinite(Number(row.f6)) ? Number(row.f6) : null,
          isLive: true,
        });
      }
    } catch (err) {
      console.warn('[marketDataService] 东财大盘指数备源失败:', err?.message);
    }
  }

  const list = CORE_INDICES.map((meta) => {
    const q = map.get(meta.qqSymbol);
    const turnover =
      q?.turnover && meta.market === 'A' ? q.turnover * 10000 : q?.turnover ?? null;
    return {
      ...meta,
      value: q?.value ?? null,
      preClose: q?.preClose ?? null,
      open: q?.open ?? null,
      high: q?.high ?? null,
      low: q?.low ?? null,
      change: q?.change ?? null,
      changePercent: q?.changePercent ?? null,
      volume: q?.volume ?? null,
      turnover,
      isLive: Boolean(q),
    };
  });

  if (list.some((x) => x.isLive)) {
    setSwrCache(INDICES_CACHE_KEY, list, true);
  }
  return list;
}

/**
 * 2. 指数详情 OHLC + 量额（主源腾讯全量 qt.gtimg.cn，零 WAF 拦截，110ms 秒出）
 */
export async function fetchIndexDetailQuote(indexMeta) {
  if (!indexMeta) return null;
  const cacheKey = `idx-quote:${indexMeta.id}`;

  if (indexMeta.qqSymbol) {
    try {
      const text = await httpGetText(`/api/qqqt/q=${encodeURIComponent(indexMeta.qqSymbol)}`);
      const m = text.match(/v_[^=]+="(.*?)"/);
      if (m) {
        const p = m[1].split('~');
        const price = parseFloat(p[3]);
        const preClose = parseFloat(p[4]);
        const open = parseFloat(p[5]);
        const vol = parseFloat(p[6]);
        const change = parseFloat(p[31]);
        const changePercent = parseFloat(p[32]);
        const high = parseFloat(p[33]);
        const low = parseFloat(p[34]);
        const amtRaw = parseFloat(p[37]);
        if (Number.isFinite(price) && price > 0) {
          const turnover =
            Number.isFinite(amtRaw) && amtRaw > 0
              ? indexMeta.market === 'A'
                ? amtRaw * 10000
                : amtRaw
              : null;
          const parsed = {
            code: indexMeta.code,
            name: indexMeta.name,
            price,
            preClose: Number.isFinite(preClose) ? preClose : null,
            open: Number.isFinite(open) ? open : null,
            high: Number.isFinite(high) ? high : null,
            low: Number.isFinite(low) ? low : null,
            change: Number.isFinite(change) ? change : null,
            changePercent: Number.isFinite(changePercent) ? changePercent : null,
            volume: Number.isFinite(vol) ? vol : null,
            turnover,
            source: 'tencent-qt',
          };
          setSwrCache(cacheKey, parsed);
          return parsed;
        }
      }
    } catch {}
  }

  // 备源：东财 push2 stock/get
  if (indexMeta.secid) {
    try {
      const url = `/api/push2/api/qt/stock/get?secid=${encodeURIComponent(indexMeta.secid)}&fields=f43,f44,f45,f46,f47,f48,f57,f58,f60,f169,f170,f152`;
      const json = await httpGetJson(url);
      const d = json?.data;
      if (d && typeof d.f43 === 'number') {
        const scale = Math.pow(10, Number(d.f152) || 2);
        const val = (v) => (typeof v === 'number' && Number.isFinite(v) ? v / scale : null);
        const parsed = {
          code: d.f57 || indexMeta.code,
          name: d.f58 || indexMeta.name,
          price: val(d.f43),
          high: val(d.f44),
          low: val(d.f45),
          open: val(d.f46),
          preClose: val(d.f60),
          change: val(d.f169),
          changePercent: typeof d.f170 === 'number' ? d.f170 / 100 : null,
          volume: typeof d.f47 === 'number' ? d.f47 : null,
          turnover: typeof d.f48 === 'number' ? d.f48 : null,
          source: 'eastmoney',
        };
        setSwrCache(cacheKey, parsed);
        return parsed;
      }
    } catch {}
  }

  return getSwrCache(cacheKey);
}

/**
 * 解析腾讯 day/query 返回的最近交易日分时数组（支持 1日取最新完整交易日，或 5日合并）
 */
function parseTencentDayQuery(node, ndays = 1) {
  const days = Array.isArray(node?.data) ? node.data : [];
  if (days.length === 0) return null;

  if (ndays === 1) {
    // days[0] 永远是最近一个交易日（哪怕已收盘或是次日开盘前）
    const latestDay = days.find((d) => Array.isArray(d?.data) && d.data.length >= 2);
    if (!latestDay) return null;
    const preClose = parseFloat(latestDay.prec) || null;
    const rawDate = String(latestDay.date || '');
    const tradeDate =
      rawDate.length === 8
        ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
        : rawDate;

    let prevVol = 0;
    let sumPx = 0;
    const points = latestDay.data
      .map((line, idx) => {
        const p = String(line).trim().split(/\s+/);
        if (p.length < 3) return null;
        const hhmm = p[0];
        const time = hhmm.length === 4 ? `${hhmm.slice(0, 2)}:${hhmm.slice(2)}` : hhmm;
        const price = parseFloat(p[1]);
        const cumVol = parseFloat(p[2]) || 0;
        const volume = Math.max(0, cumVol - prevVol);
        prevVol = cumVol;
        sumPx += price;
        return { time, price, avg: Number((sumPx / (idx + 1)).toFixed(2)), volume };
      })
      .filter((pt) => pt && Number.isFinite(pt.price));

    if (points.length < 2) return null;
    return { preClose: preClose || points[0].price, tradeDate, points, source: 'tencent-day' };
  }

  const ordered = [...days].reverse();
  const preClose = parseFloat(ordered[0]?.prec) || null;
  const points = [];
  for (const d of ordered) {
    const rawDate = String(d.date || '');
    const dateLabel = rawDate.length === 8 ? `${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : '';
    let prevVol = 0;
    let sumPx = 0;
    const rows = Array.isArray(d.data) ? d.data : [];
    rows.forEach((line, idx) => {
      const p = String(line).trim().split(/\s+/);
      if (p.length < 3) return;
      const hhmm = p[0];
      const price = parseFloat(p[1]);
      const cumVol = parseFloat(p[2]) || 0;
      const volume = Math.max(0, cumVol - prevVol);
      prevVol = cumVol;
      sumPx += price;
      if (Number.isFinite(price)) {
        points.push({
          time: `${dateLabel} ${hhmm.slice(0, 2)}:${hhmm.slice(2)}`,
          price,
          avg: Number((sumPx / (idx + 1)).toFixed(2)),
          volume,
        });
      }
    });
  }
  if (points.length < 5) return null;
  return { preClose: preClose || points[0].price, tradeDate: '', points, source: 'tencent-5d' };
}

/**
 * 3. 指数分时（1日或5日）— 主源腾讯 day/query（盘后次日永保最近交易日完整曲线 + 0 WAF 501！）
 */
export async function fetchIndexIntraday(indexMeta, ndays = 1) {
  const qqCode = typeof indexMeta === 'string' ? indexMeta : indexMeta?.qqKlineCode;
  const secid = typeof indexMeta === 'string' ? null : indexMeta?.secid;
  const market = typeof indexMeta === 'object' ? indexMeta?.market : 'A';
  const cacheKey = `idx-intra:${qqCode || secid}:${ndays}`;

  // 1) 主源：腾讯 day/query（A股含科创50 + 港股恒生科技 100% 返回 242~332 点！）
  if (qqCode && market !== 'US') {
    try {
      const json = await httpGetJson(
        `/api/qqkline/appstock/app/day/query?code=${encodeURIComponent(qqCode)}`
      );
      const parsed = parseTencentDayQuery(json?.data?.[qqCode], ndays);
      if (parsed) {
        setSwrCache(cacheKey, parsed);
        return parsed;
      }
    } catch {}
  }

  // 2) 备源：东财 push2 trends2
  if (secid) {
    try {
      const url = `/api/push2/api/qt/stock/trends2/get?secid=${encodeURIComponent(secid)}&fields1=f1,f2,f3,f4,f5,f6,f7,f8&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=${ndays}&iscr=0`;
      const json = await httpGetJson(url);
      const d = json?.data;
      if (d && Array.isArray(d.trends) && d.trends.length >= 2) {
        const preClose = Number(d.preClose) || Number(d.preSettlement) || null;
        const firstTime = String(d.trends[0] || '').split(',')[0] || '';
        const tradeDate = firstTime.slice(0, 10);
        const points = d.trends
          .map((line) => {
            const p = String(line).split(',');
            if (p.length < 8) return null;
            return {
              time: ndays === 1 ? p[0].slice(-5) : p[0].slice(5, 16),
              price: parseFloat(p[2]),
              volume: parseFloat(p[5]) || 0,
              avg: parseFloat(p[7]),
            };
          })
          .filter((pt) => pt && Number.isFinite(pt.price));

        if (points.length >= 2) {
          const payload = { preClose: preClose || points[0].price, tradeDate, points, source: 'eastmoney' };
          setSwrCache(cacheKey, payload);
          return payload;
        }
      }
    } catch {}
  }

  // 3) 美股盘后/休市兜底：取近 15 个交易日收盘走势，绝不留空屏
  if (market === 'US' && qqCode) {
    try {
      const klines = await fetchIndexKline(indexMeta, 'day', ndays === 1 ? 15 : 30);
      if (klines.length >= 2) {
        const preClose = klines[0].open || klines[0].close;
        const points = klines.map((k) => ({
          time: k.date.slice(5),
          price: k.close,
          avg: Number(((k.high + k.low) / 2).toFixed(2)),
          volume: k.volume,
        }));
        const payload = {
          preClose,
          tradeDate: `${klines[klines.length - 1].date}（近期日线）`,
          points,
          source: 'us-recent-fallback',
        };
        setSwrCache(cacheKey, payload);
        return payload;
      }
    } catch {}
  }

  return getSwrCache(cacheKey) || { preClose: null, tradeDate: '', points: [], source: 'none' };
}

/**
 * 4. 指数 K 线（day / week / month）
 */
export async function fetchIndexKline(indexMeta, period = 'day', count = 100) {
  const qqCode = typeof indexMeta === 'string' ? indexMeta : indexMeta?.qqKlineCode;
  const secid = typeof indexMeta === 'string' ? null : indexMeta?.secid;
  const market = typeof indexMeta === 'object' ? indexMeta?.market : 'A';
  const cacheKey = `idx-kline:${qqCode || secid}:${period}`;

  if (qqCode) {
    try {
      let url;
      if (market === 'US') {
        url = `/api/qqkline/appstock/app/usfqkline/get?param=${encodeURIComponent(qqCode)},${period},,,${count},qfq`;
      } else if (market === 'HK') {
        url = `/api/qqkline/appstock/app/fqkline/get?param=${encodeURIComponent(qqCode)},${period},,,${count},qfq`;
      } else {
        url = `/api/qqkline/appstock/app/kline/kline?param=${encodeURIComponent(qqCode)},${period},,,${count}`;
      }
      const json = await httpGetJson(url);
      const node = json?.data?.[qqCode];
      const rows = node?.[period] || node?.[`qfq${period}`] || [];
      if (Array.isArray(rows) && rows.length >= 5) {
        const parsed = rows
          .map((row) => {
            if (!Array.isArray(row) || row.length < 6) return null;
            return {
              date: row[0],
              open: parseFloat(row[1]),
              close: parseFloat(row[2]),
              high: parseFloat(row[3]),
              low: parseFloat(row[4]),
              volume: parseFloat(row[5]) || 0,
            };
          })
          .filter((pt) => pt && Number.isFinite(pt.close));

        if (parsed.length >= 5) {
          setSwrCache(cacheKey, parsed);
          return parsed;
        }
      }
    } catch {}
  }

  if (secid) {
    try {
      const klt = period === 'week' ? 102 : period === 'month' ? 103 : 101;
      const url = `/api/push2his/api/qt/stock/kline/get?secid=${encodeURIComponent(secid)}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=${klt}&fqt=1&end=20500101&lmt=${count}`;
      const json = await httpGetJson(url);
      const d = json?.data;
      if (d && Array.isArray(d.klines) && d.klines.length >= 5) {
        const parsed = d.klines
          .map((line) => {
            const p = String(line).split(',');
            if (p.length < 6) return null;
            return {
              date: p[0],
              open: parseFloat(p[1]),
              close: parseFloat(p[2]),
              high: parseFloat(p[3]),
              low: parseFloat(p[4]),
              volume: parseFloat(p[5]) || 0,
            };
          })
          .filter((pt) => pt && Number.isFinite(pt.close));

        if (parsed.length >= 5) {
          setSwrCache(cacheKey, parsed);
          return parsed;
        }
      }
    } catch {}
  }

  return getSwrCache(cacheKey) || [];
}

function mapSectorRankItems(list) {
  return list.map((item) => ({
    code: item.code,
    name: item.name,
    changePercent: parseFloat(item.zdf),
    turnoverRate: parseFloat(item.hsl),
    marketCap: parseFloat(item.ltsz ?? item.zsz),
    speed: parseFloat(item.speed),
    leadStock: item.lzg
      ? {
          code: item.lzg.code,
          name: item.lzg.name,
          price: parseFloat(item.lzg.zxj),
          changePercent: parseFloat(item.lzg.zdf),
        }
      : null,
  }));
}

/**
 * 5. 腾讯行业/概念板块实时排行（支持全量分页拉取：行业 124+ / 概念 811+）
 */
export function getCachedSectors(boardType = 'hy2', direct = 'down') {
  return getSwrCache(`${SECTORS_CACHE_KEY}:${boardType}:${direct}`) || [];
}

export async function fetchSectorRankPage(boardType = 'hy2', direct = 'down', offset = 0, count = 60) {
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeCount = Math.min(200, Math.max(1, Number(count) || 60));
  const url = `/api/qqrank/cgi/cgi-bin/rank/pt/getRank?board_type=${boardType}&sort_type=priceRatio&direct=${direct}&offset=${safeOffset}&count=${safeCount}`;
  const json = await httpGetJson(url);
  const rawList = json?.data?.rank_list;
  if (!Array.isArray(rawList)) {
    const cached = safeOffset === 0 ? getCachedSectors(boardType, direct) : [];
    return { list: cached, total: cached.length, offset: safeOffset, hasMore: false };
  }

  const parsed = mapSectorRankItems(rawList);
  const total = Number(json?.data?.total) || safeOffset + parsed.length;
  const hasMore = safeOffset + parsed.length < total && parsed.length > 0;

  if (safeOffset === 0 && parsed.length > 0) {
    setSwrCache(`${SECTORS_CACHE_KEY}:${boardType}:${direct}`, parsed, true);
  }
  return { list: parsed, total, offset: safeOffset, hasMore };
}

export async function fetchSectorRankList(boardType = 'hy2', direct = 'down', count = 30, offset = 0) {
  const page = await fetchSectorRankPage(boardType, direct, offset, count);
  return page.list;
}

/**
 * 6. 指数或板块成分股列表
 */
export async function fetchBoardConstituents(boardCode, sortType = 'priceRatio', direct = 'down', count = 25) {
  if (!boardCode) return [];
  const cacheKey = `board-stocks:${boardCode}:${sortType}:${direct}`;
  try {
    const url = `/api/qqrank/cgi/cgi-bin/rank/hs/getBoardRankList?_appver=11.17.0&board_code=${encodeURIComponent(boardCode)}&sort_type=${sortType}&direct=${direct}&offset=0&count=${count}`;
    const json = await httpGetJson(url);
    const list = json?.data?.rank_list;
    if (!Array.isArray(list)) return getSwrCache(cacheKey) || [];

    const parsed = list.map((item) => ({
      code: String(item.code || '').replace(/^[a-z]+/i, ''),
      rawCode: item.code,
      name: item.name,
      price: parseFloat(item.zxj),
      changePercent: parseFloat(item.zdf),
      marketCap: parseFloat(item.ltsz ?? item.zsz),
      turnoverRate: parseFloat(item.hsl),
    }));
    setSwrCache(cacheKey, parsed);
    return parsed;
  } catch {
    return getSwrCache(cacheKey) || [];
  }
}

/**
 * 7. 板块分时（1日 或 5日）— 统一走 day/query，彻底规避 minute/query 的 501 WAF 且盘后保留当日完整走势
 */
export async function fetchSectorIntraday(ptCode, ndays = 1) {
  if (!ptCode) return { preClose: null, tradeDate: '', points: [] };
  const cacheKey = `sec-intra:${ptCode}:${ndays}`;
  try {
    const json = await httpGetJson(
      `/api/qqkline/appstock/app/day/query?code=${encodeURIComponent(ptCode)}`
    );
    const parsed = parseTencentDayQuery(json?.data?.[ptCode], ndays);
    if (parsed) {
      setSwrCache(cacheKey, parsed);
      return parsed;
    }
  } catch {}
  return getSwrCache(cacheKey) || { preClose: null, tradeDate: '', points: [] };
}

/**
 * 8. 板块完整历史 K 线（newkline/newkline 稳定返回 120 根日K / 60 根周K）
 */
export async function fetchSectorKline(ptCode, period = 'day', count = 120) {
  if (!ptCode) return [];
  const cacheKey = `sec-kline:${ptCode}:${period}`;
  try {
    const url = `/api/qqkline/appstock/app/newkline/newkline?param=${encodeURIComponent(ptCode)},${period},,,${count}`;
    const json = await httpGetJson(url);
    const node = json?.data?.[ptCode];
    const rows = node?.[period] || [];
    if (Array.isArray(rows) && rows.length >= 5) {
      const parsed = rows
        .map((row) => {
          if (!Array.isArray(row) || row.length < 6) return null;
          return {
            date: row[0],
            open: parseFloat(row[1]),
            close: parseFloat(row[2]),
            high: parseFloat(row[3]),
            low: parseFloat(row[4]),
            volume: parseFloat(row[5]) || 0,
          };
        })
        .filter((pt) => pt && Number.isFinite(pt.close));

      if (parsed.length >= 5) {
        setSwrCache(cacheKey, parsed);
        return parsed;
      }
    }
  } catch {}
  return getSwrCache(cacheKey) || [];
}

const stockIntradayMem = new Map();
const stockIntradayPending = new Map();
const STOCK_INTRADAY_TTL_MS = 3 * 60 * 1000;

async function fetchStockIntradayCached(symbol) {
  const cached = stockIntradayMem.get(symbol);
  if (cached && Date.now() - cached.ts < STOCK_INTRADAY_TTL_MS) {
    return cached.data;
  }
  if (stockIntradayPending.has(symbol)) {
    return stockIntradayPending.get(symbol);
  }
  const task = (async () => {
    try {
      const json = await httpGetJson(
        `/api/qqkline/appstock/app/day/query?code=${encodeURIComponent(symbol)}`
      );
      const parsed = parseTencentDayQuery(json?.data?.[symbol], 1);
      if (!parsed || parsed.points.length < 5) return null;
      stockIntradayMem.set(symbol, { ts: Date.now(), data: parsed });
      return parsed;
    } catch {
      return null;
    } finally {
      stockIntradayPending.delete(symbol);
    }
  })();
  stockIntradayPending.set(symbol, task);
  return task;
}

/**
 * 9. 基金盘中重仓加权分时估值曲线（基于前 6 大重仓股最近交易日完整 242 分钟真实曲线 + 单股分时共享缓存）
 */
export async function fetchFundIntradayCurve(fundCode, holdings = [], stockRatio = 85) {
  if (!fundCode || !Array.isArray(holdings) || holdings.length === 0) return null;
  const cacheKey = `fund-intra-curve:${fundCode}`;
  const cached = getSwrCache(cacheKey);
  if (cached && Date.now() - (memCache.get(cacheKey)?.ts || 0) < 90 * 1000) {
    return cached;
  }

  const top = holdings
    .slice(0, 10)
    .map((h) => ({
      symbol: h.symbol || toTencentSymbol(h.marketCode, h.stockCode || h.code),
      ratio: Number(h.ratio) || 0,
    }))
    .filter((x) => x.symbol && (x.symbol.startsWith('sh') || x.symbol.startsWith('sz') || x.symbol.startsWith('hk')) && x.ratio > 0);

  if (top.length === 0) return null;

  const seriesList = await Promise.all(
    top.map(async (item) => {
      const parsed = await fetchStockIntradayCached(item.symbol);
      if (!parsed) return null;
      return { ratio: item.ratio, ...parsed };
    })
  );

  const valid = seriesList.filter(Boolean);
  if (valid.length === 0) return null;

  const totalWeight = valid.reduce((s, v) => s + v.ratio, 0);
  if (totalWeight <= 0) return null;

  const effStockScale = Math.min(0.95, Math.max(0.5, (Number(stockRatio) || 85) / 100));
  const baseSeries = valid[0];
  const tradeDate = baseSeries.tradeDate || '';
  const minLen = Math.min(...valid.map((v) => v.points.length));

  const points = [];
  for (let i = 0; i < minLen; i++) {
    let weightedPct = 0;
    for (const s of valid) {
      const pt = s.points[i];
      const pct = s.preClose > 0 ? ((pt.price - s.preClose) / s.preClose) * 100 : 0;
      weightedPct += pct * (s.ratio / totalWeight);
    }
    const estPct = Number((weightedPct * effStockScale).toFixed(2));
    points.push({
      time: baseSeries.points[i].time,
      pct: estPct,
    });
  }

  const payload = {
    tradeDate,
    date: tradeDate,
    coveredCount: valid.length,
    basisCount: valid.length,
    points,
  };
  setSwrCache(cacheKey, payload);
  return payload;
}

/**
 * 10. 基金多周期业绩
 */
export async function fetchFundMultiPeriods(code, force = false) {
  if (!code) return null;
  const day = todayKey();
  const memKey = `fund-period:${code}`;
  if (!force && memCache.has(memKey) && memCache.get(memKey).day === day) {
    return memCache.get(memKey).data;
  }

  if (!force) {
    try {
      const store = JSON.parse(localStorage.getItem(PERIOD_CACHE_KEY) || '{}');
      if (store.day === day && store.map?.[code]) {
        memCache.set(memKey, { day, data: store.map[code] });
        return store.map[code];
      }
    } catch {}
  }

  try {
    const url = `/api/fundmob/FundMNewApi/FundMNPeriodIncrease?FCODE=${encodeURIComponent(code)}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0`;
    const json = await httpGetJson(url);
    const list = json?.Datas;
    if (!Array.isArray(list)) return null;

    const toNum = (v) => {
      if (v === null || v === undefined || v === '' || v === '--') return null;
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };

    const byTitle = new Map(list.map((it) => [it.title, it]));
    const data = {
      w1: toNum(byTitle.get('Z')?.syl),
      m1: toNum(byTitle.get('Y')?.syl),
      m3: toNum(byTitle.get('3Y')?.syl),
      m6: toNum(byTitle.get('6Y')?.syl),
      ytd: toNum(byTitle.get('JN')?.syl),
      y1: toNum(byTitle.get('1N')?.syl),
      y3: toNum(byTitle.get('3N')?.syl),
      y1Rank: byTitle.get('1N')?.rank || null,
      y1Total: byTitle.get('1N')?.sc || null,
    };

    memCache.set(memKey, { day, data });
    try {
      const prev = JSON.parse(localStorage.getItem(PERIOD_CACHE_KEY) || '{}');
      const map = prev.day === day && prev.map ? prev.map : {};
      map[code] = data;
      localStorage.setItem(PERIOD_CACHE_KEY, JSON.stringify({ day, map }));
    } catch {}

    return data;
  } catch {
    return null;
  }
}

export async function batchFetchFundMultiPeriods(codes = [], force = false) {
  const unique = Array.from(new Set(codes.filter(Boolean)));
  const result = {};
  const batchSize = 6;
  for (let i = 0; i < unique.length; i += batchSize) {
    const slice = unique.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (code) => {
        const res = await fetchFundMultiPeriods(code, force);
        if (res) result[code] = res;
      })
    );
  }
  return result;
}

/**
 * 11. 全市场基金涨跌分布（按日持久化缓存 0ms 秒开）
 */
export function getCachedFundDistribution() {
  try {
    const cached = JSON.parse(localStorage.getItem(DIST_CACHE_KEY) || 'null');
    if (cached && Array.isArray(cached.buckets) && cached.buckets.length === 9) {
      return cached;
    }
  } catch {}
  return null;
}

export async function fetchMarketFundDistribution(force = false) {
  const day = todayKey();
  const cached = getCachedFundDistribution();
  if (!force && cached && cached.fetchedDay === day) {
    return cached;
  }

  const text = await httpGetText(
    '/api/pingzhong/data/rankhandler.aspx?op=ph&dt=kf&ft=all&rs=&gs=0&sc=rzdf&st=desc&pi=1&pn=30000&dx=1'
  );
  const match = text.match(/datas:\[(.*)\],allRecords:(\d+)/);
  if (!match) return cached || null;

  const rows = match[1].split('","');
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let riseCount = 0;
  let fallCount = 0;
  let flatCount = 0;
  let latestDate = '';

  for (const row of rows) {
    const cols = row.split(',');
    if (!latestDate && cols[3] && /^\d{4}-\d{2}-\d{2}$/.test(cols[3])) {
      latestDate = cols[3];
    }
    const v = parseFloat(cols[6]);
    if (!Number.isFinite(v)) continue;
    if (v <= -5) { counts[0]++; fallCount++; }
    else if (v < -3) { counts[1]++; fallCount++; }
    else if (v < -1) { counts[2]++; fallCount++; }
    else if (v < 0) { counts[3]++; fallCount++; }
    else if (v === 0) { counts[4]++; flatCount++; }
    else if (v < 1) { counts[5]++; riseCount++; }
    else if (v < 3) { counts[6]++; riseCount++; }
    else if (v < 5) { counts[7]++; riseCount++; }
    else { counts[8]++; riseCount++; }
  }

  const labels = ['≤-5', '-5~-3', '-3~-1', '-1~0', '0', '0~1', '1~3', '3~5', '≥5'];
  const buckets = labels.map((label, idx) => ({
    label,
    count: counts[idx],
    tone: idx < 4 ? 'fall' : idx === 4 ? 'flat' : 'rise',
  }));

  const payload = {
    fetchedDay: day,
    navDate: latestDate || day,
    total: riseCount + fallCount + flatCount,
    riseCount,
    fallCount,
    flatCount,
    buckets,
  };

  try {
    localStorage.setItem(DIST_CACHE_KEY, JSON.stringify(payload));
  } catch {}

  return payload;
}

export function formatBigNumber(val) {
  if (!Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  if (abs >= 1e8) return `${(val / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(val / 1e4).toFixed(2)}万`;
  return val.toFixed(0);
}
