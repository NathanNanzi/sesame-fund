/**
 * fundProfileService — 基金深度档案、前十大重仓股与盘中实时估值引擎
 * 数据来源：
 *   1. 东方财富 pingzhongdata（累计业绩对比、同类排名、资产配置、基金经理、规模变动、阶段收益）
 *   2. 东方财富 fundf10 jjcc（最新季报前十大重仓股与持仓占比）
 *   3. 东方财富 fundmobapi FundMNFInfo（批量基金基础净值刷新）
 *   4. 腾讯股票实时行情（重仓股加权计算盘中实时估值与净值贡献）
 */

import { httpGetJson, httpGetText } from './httpClient';
import { fetchStockQuotes, toTencentSymbol } from './stockQuoteService';
import { isIntradayEstimationAllowed } from '../utils/marketHours';

const PROFILE_TTL = 5 * 60 * 1000;
const HOLDINGS_TTL = 10 * 60 * 1000;
const ESTIMATION_TTL = 30 * 1000;

const profileCache = new Map();
const holdingsCache = new Map();
const estimationCache = new Map();

/**
 * 将毫秒时间戳转为中国东八区日期 YYYY-MM-DD
 */
export function toChinaDateStr(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function todayChinaDateStr() {
  return toChinaDateStr(Date.now());
}

/**
 * 安全提取 JS 脚本中 `var name = <JSON>;` 的值（禁止 eval）
 */
function extractJsVarJson(jsText, varName) {
  if (!jsText) return null;
  const declRe = new RegExp(`var\\s+${varName}\\s*=\\s*`);
  const match = declRe.exec(jsText);
  if (!match) return null;

  let i = match.index + match[0].length;
  while (i < jsText.length && /\s/.test(jsText[i])) i++;
  if (i >= jsText.length) return null;

  const startChar = jsText[i];

  if (startChar === '"' || startChar === "'") {
    const quote = startChar;
    let j = i + 1;
    let escaped = false;
    while (j < jsText.length) {
      const ch = jsText[j];
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        const rawStr = jsText.slice(i + 1, j);
        return rawStr;
      }
      j++;
    }
    return null;
  }

  if (startChar === '[' || startChar === '{') {
    const open = startChar;
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let inStr = false;
    let strQuote = '';
    let escaped = false;
    for (let j = i; j < jsText.length; j++) {
      const ch = jsText[j];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === strQuote) inStr = false;
      } else {
        if (ch === '"' || ch === "'") {
          inStr = true;
          strQuote = ch;
        } else if (ch === open) {
          depth++;
        } else if (ch === close) {
          depth--;
          if (depth === 0) {
            const jsonStr = jsText.slice(i, j + 1);
            try {
              return JSON.parse(jsonStr);
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }

  const endIdx = jsText.indexOf(';', i);
  if (endIdx === -1) return null;
  const primitive = jsText.slice(i, endIdx).trim();
  try {
    return JSON.parse(primitive);
  } catch {
    return primitive;
  }
}

/**
 * 获取基金深度档案（业绩曲线、同类排名、资产配置、基金经理、规模与费率）
 */
export async function fetchFundProfile(code, force = false) {
  if (!code) return null;
  const cached = profileCache.get(code);
  if (!force && cached && Date.now() - cached.ts < PROFILE_TTL) {
    return cached.data;
  }

  try {
    const jsText = await httpGetText(`/api/pingzhong/pingzhongdata/${code}.js?v=${Date.now()}`);

    const name = extractJsVarJson(jsText, 'fS_name') || '';
    const sourceRate = extractJsVarJson(jsText, 'fund_sourceRate') || '';
    const rate = extractJsVarJson(jsText, 'fund_Rate') || '';
    const minPurchase = extractJsVarJson(jsText, 'fund_minsg') || '';

    const toNum = (v) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };

    const returns = {
      m1: toNum(extractJsVarJson(jsText, 'syl_1y')),
      m3: toNum(extractJsVarJson(jsText, 'syl_3y')),
      m6: toNum(extractJsVarJson(jsText, 'syl_6y')),
      y1: toNum(extractJsVarJson(jsText, 'syl_1n')),
    };

    const rawTrend = extractJsVarJson(jsText, 'Data_netWorthTrend') || [];
    const netWorthTrend = Array.isArray(rawTrend)
      ? rawTrend
          .map((item) => ({
            date: toChinaDateStr(item.x),
            nav: Number(item.y) || 0,
            dailyChange: Number(item.equityReturn) || 0,
          }))
          .filter((item) => item.date && item.nav > 0)
      : [];

    const rawGrand = extractJsVarJson(jsText, 'Data_grandTotal') || [];
    const grandTotal = Array.isArray(rawGrand)
      ? rawGrand.map((series) => ({
          name: series.name || '',
          data: Array.isArray(series.data)
            ? series.data
                .filter((pt) => Array.isArray(pt) && pt.length >= 2)
                .map(([ms, val]) => ({
                  date: toChinaDateStr(ms),
                  value: Number(val) || 0,
                }))
            : [],
        }))
      : [];

    const rawRank = extractJsVarJson(jsText, 'Data_rateInSimilarPersent') || [];
    const similarRankPercent =
      Array.isArray(rawRank) && rawRank.length > 0
        ? Number(rawRank[rawRank.length - 1][1])
        : null;

    const rawAlloc = extractJsVarJson(jsText, 'Data_assetAllocation');
    let assetAllocation = null;
    if (rawAlloc && Array.isArray(rawAlloc.categories) && Array.isArray(rawAlloc.series)) {
      const idx = rawAlloc.categories.length - 1;
      if (idx >= 0) {
        const findVal = (keyword) => {
          const s = rawAlloc.series.find((x) => (x.name || '').includes(keyword));
          const val = s?.data?.[idx];
          return Number.isFinite(Number(val)) ? Number(val) : 0;
        };
        assetAllocation = {
          date: rawAlloc.categories[idx],
          stock: findVal('股票'),
          bond: findVal('债券'),
          cash: findVal('现金'),
          netAssets: findVal('净资产'),
        };
      }
    }

    const rawScale = extractJsVarJson(jsText, 'Data_fluctuationScale');
    let scaleHistory = [];
    if (rawScale && Array.isArray(rawScale.categories) && Array.isArray(rawScale.series)) {
      scaleHistory = rawScale.categories.map((date, idx) => ({
        date,
        scale: Number(rawScale.series[idx]?.y) || 0,
        mom: rawScale.series[idx]?.mom || '',
      }));
    }

    const rawManagers = extractJsVarJson(jsText, 'Data_currentFundManager') || [];
    const managers = Array.isArray(rawManagers)
      ? rawManagers.map((m) => ({
          name: m.name || '未知',
          workTime: m.workTime || '',
          fundSize: m.fundSize || '',
          star: Number(m.star) || 0,
          pic: m.pic || '',
          powerAvg: m.power?.avr || '',
          powerCategories: Array.isArray(m.power?.categories) ? m.power.categories : [],
          powerData: Array.isArray(m.power?.data) ? m.power.data : [],
        }))
      : [];

    const rawPos = extractJsVarJson(jsText, 'Data_fundSharesPositions') || [];
    const estimatedStockPos =
      Array.isArray(rawPos) && rawPos.length > 0
        ? Number(rawPos[rawPos.length - 1][1])
        : null;

    const latestStockRatio =
      assetAllocation?.stock && assetAllocation.stock > 0
        ? assetAllocation.stock
        : estimatedStockPos;

    const profile = {
      code,
      name,
      sourceRate,
      rate,
      minPurchase,
      returns,
      netWorthTrend,
      grandTotal,
      similarRankPercent: Number.isFinite(similarRankPercent) ? similarRankPercent : null,
      assetAllocation,
      scaleHistory,
      managers,
      latestStockRatio: Number.isFinite(latestStockRatio) ? latestStockRatio : null,
    };

    profileCache.set(code, { ts: Date.now(), data: profile });
    return profile;
  } catch (err) {
    console.warn(`[fundProfileService] fetchFundProfile(${code}) 失败:`, err.message);
    return null;
  }
}

/**
 * 解析东方财富 jjcc 响应里的 HTML 内容
 */
function extractApidataContent(rawText) {
  if (!rawText) return '';
  const startMarker = 'content:"';
  const startIdx = rawText.indexOf(startMarker);
  if (startIdx === -1) return '';
  const afterStart = startIdx + startMarker.length;

  const endMarker = '",arryear:';
  let endIdx = rawText.indexOf(endMarker, afterStart);
  if (endIdx === -1) {
    endIdx = rawText.lastIndexOf('"};');
  }
  if (endIdx === -1) return '';

  return rawText
    .slice(afterStart, endIdx)
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

/**
 * 获取基金最新季报前十大重仓股
 */
export async function fetchFundHoldings(code, force = false) {
  if (!code) return null;
  const cached = holdingsCache.get(code);
  if (!force && cached && Date.now() - cached.ts < HOLDINGS_TTL) {
    return cached.data;
  }

  try {
    const url = `/api/fundf10/FundArchivesDatas.aspx?type=jjcc&code=${code}&topline=10&rt=${Date.now()}`;
    const text = await httpGetText(url);
    const html = extractApidataContent(text);
    if (!html) {
      const emptyResult = { code, reportDate: '', quarterLabel: '', items: [] };
      holdingsCache.set(code, { ts: Date.now(), data: emptyResult });
      return emptyResult;
    }

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const titleText = doc.querySelector('.boxitem h4, h4')?.textContent || '';
    const dateMatch = titleText.match(/(\d{4}-\d{2}-\d{2})/);
    const quarterMatch = titleText.match(/(\d{4}年\d季度)/);

    const firstTable = doc.querySelector('table');
    const rows = firstTable ? Array.from(firstTable.querySelectorAll('tbody tr')) : [];

    const items = [];
    for (const tr of rows) {
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length < 7) continue;

      const linkEl = tr.querySelector('a[href*="unify/r/"]');
      const href = linkEl?.getAttribute('href') || '';
      const marketMatch = href.match(/unify\/r\/([0-9]+\.[A-Za-z0-9._-]+)/);
      const marketCode = marketMatch ? marketMatch[1] : '';

      const stockCode = (cells[1]?.textContent || '').trim();
      const stockName = (cells[2]?.textContent || '').trim();
      const ratioCell = cells.find((c) => /%$/.test(c.textContent.trim()));
      const ratio = ratioCell ? parseFloat(ratioCell.textContent.replace('%', '').trim()) : 0;

      const sharesWan = parseFloat((cells[cells.length - 2]?.textContent || '').replace(/,/g, '')) || 0;
      const marketValueWan = parseFloat((cells[cells.length - 1]?.textContent || '').replace(/,/g, '')) || 0;

      if (stockCode && stockName && Number.isFinite(ratio)) {
        items.push({
          marketCode,
          symbol: toTencentSymbol(marketCode, stockCode),
          code: stockCode,
          name: stockName,
          ratio,
          sharesWan,
          marketValueWan,
        });
      }
    }

    const result = {
      code,
      reportDate: dateMatch ? dateMatch[1] : '',
      quarterLabel: quarterMatch ? quarterMatch[1] : '',
      items: items.slice(0, 10),
    };
    holdingsCache.set(code, { ts: Date.now(), data: result });
    return result;
  } catch (err) {
    console.warn(`[fundProfileService] fetchFundHoldings(${code}) 失败:`, err.message);
    return null;
  }
}

/**
 * 基于前十大重仓股 + 实时行情 + 股票总仓位估算盘中净值涨跌
 */
export async function fetchFundEstimation(code, latestNav = 0, navDate = '', force = false, nowInput = Date.now()) {
  if (!code) return null;
  const todayStr = toChinaDateStr(
    nowInput instanceof Date ? nowInput.getTime() : Number(nowInput) || Date.now()
  );

  // 硬规则：非交易日（周末）及交易日 09:30 开盘前（00:00–09:29）严禁估算“今日/第二天”收益，
  // 必须稳定展示上一交易日（昨日收盘）官方净值账期数据。
  if (!isIntradayEstimationAllowed(nowInput)) {
    return {
      code,
      estNav: null,
      estChangePercent: null,
      isOfficialUpdated: true,
      marketClosed: true,
      forDate: '',
      updatedAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      reportDate: '',
      quarterLabel: '',
      stockRatio: null,
      top10Ratio: 0,
      holdings: [],
    };
  }

  const cached = estimationCache.get(code);
  if (!force && cached && cached.forDate === todayStr && Date.now() - cached.ts < ESTIMATION_TTL) {
    return cached.data;
  }

  const [holdingsRes, profileRes] = await Promise.all([
    fetchFundHoldings(code, force).catch(() => null),
    fetchFundProfile(code, force).catch(() => null),
  ]);

  const rawItems = holdingsRes?.items || [];
  const symbols = rawItems.map((h) => h.symbol).filter(Boolean);
  const quotes = symbols.length > 0 ? await fetchStockQuotes(symbols) : {};

  let weightSum = 0;
  let weightedReturnSum = 0;

  const holdings = rawItems.map((item) => {
    const q = quotes[item.symbol];
    const ratioFrac = item.ratio / 100;
    const changePercent = q ? q.changePercent : null;
    const contribution =
      changePercent !== null ? parseFloat((ratioFrac * changePercent).toFixed(4)) : null;

    if (changePercent !== null && item.ratio > 0) {
      weightSum += ratioFrac;
      weightedReturnSum += ratioFrac * changePercent;
    }

    return {
      ...item,
      price: q?.price ?? null,
      changePercent,
      contribution,
    };
  });

  const stockRatio = profileRes?.latestStockRatio ?? null;
  let estChangePercent = null;

  if (weightSum > 0) {
    const avgTopReturn = weightedReturnSum / weightSum;
    const totalStockFrac = stockRatio !== null ? Math.min(0.98, Math.max(weightSum, stockRatio / 100)) : weightSum;
    if (totalStockFrac > weightSum && weightSum >= 0.05) {
      estChangePercent = weightedReturnSum + (totalStockFrac - weightSum) * avgTopReturn * 0.85;
    } else {
      estChangePercent = weightedReturnSum;
    }
    estChangePercent = parseFloat(estChangePercent.toFixed(2));
  }

  const estNav =
    estChangePercent !== null && latestNav > 0
      ? parseFloat((latestNav * (1 + estChangePercent / 100)).toFixed(4))
      : null;

  const result = {
    code,
    estNav,
    estChangePercent,
    isOfficialUpdated: Boolean(navDate && navDate >= todayStr),
    marketClosed: false,
    forDate: todayStr,
    updatedAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    reportDate: holdingsRes?.reportDate || '',
    quarterLabel: holdingsRes?.quarterLabel || '',
    stockRatio,
    top10Ratio: parseFloat((weightSum * 100).toFixed(2)),
    holdings,
  };

  estimationCache.set(code, { ts: Date.now(), forDate: todayStr, data: result });
  return result;
}

/**
 * 批量刷新多只基金最新官方净值（东方财富移动端批量接口）
 * 失败时静默返回 {}，不影响原有逐只刷新降级逻辑
 */
export async function batchFetchFundBasic(codes = []) {
  const unique = Array.from(new Set(codes.filter(Boolean)));
  if (unique.length === 0) return {};

  try {
    const url = `/api/fundmob/FundMNewApi/FundMNFInfo?pageIndex=1&pageSize=100&plat=Android&appType=ttjj&product=EFund&Version=1&deviceid=yangji&Fcodes=${unique.join(',')}`;
    const data = await httpGetJson(url);
    const list = Array.isArray(data?.Datas) ? data.Datas : [];
    const mapped = {};

    for (const item of list) {
      if (!item.FCODE) continue;
      const nav = parseFloat(item.NAV);
      const accNav = parseFloat(item.ACCNAV);
      const dailyChange = parseFloat(item.NAVCHGRT);
      mapped[item.FCODE] = {
        code: item.FCODE,
        name: item.SHORTNAME || `基金(${item.FCODE})`,
        nav: Number.isFinite(nav) ? nav : 0,
        gsz: Number.isFinite(nav) ? nav : 0,
        accNav: Number.isFinite(accNav) ? accNav : 0,
        dailyChange: Number.isFinite(dailyChange) ? dailyChange : 0,
        navDate: item.PDATE || '',
        gzTime: item.PDATE || '',
        isLive: true,
      };
    }
    return mapped;
  } catch (err) {
    console.warn('[fundProfileService] batchFetchFundBasic 降级:', err.message);
    return {};
  }
}
