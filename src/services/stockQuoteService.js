/**
 * stockQuoteService — A/港/美股及行业 ETF 实时行情服务
 * 基于腾讯行情接口 (qt.gtimg.cn)，仅提取数值字段以避免编码乱码，中文名由上游 UTF-8 接口或本地映射提供
 */

import { httpGetText } from './httpClient.js';

/**
 * 14 个主流行业/主题高流动性 ETF（用于板块行情热力榜）
 */
export const SECTOR_ETFS = [
  { id: 'semi', name: '半导体芯片', symbol: 'sh512480', keyword: '半导体' },
  { id: 'ai', name: '人工智能', symbol: 'sh515070', keyword: '人工智能' },
  { id: 'baijiu', name: '白酒消费', symbol: 'sh512690', keyword: '白酒' },
  { id: 'medical', name: '医药卫生', symbol: 'sh512010', keyword: '医药' },
  { id: 'innovative_drug', name: '创新药', symbol: 'sh512170', keyword: '医疗' },
  { id: 'new_energy', name: '新能源车', symbol: 'sh516160', keyword: '新能源' },
  { id: 'pv', name: '光伏产业', symbol: 'sh515790', keyword: '光伏' },
  { id: 'military', name: '国防军工', symbol: 'sh512660', keyword: '军工' },
  { id: 'bank', name: '银行金融', symbol: 'sh512800', keyword: '银行' },
  { id: 'broker', name: '证券券商', symbol: 'sh512000', keyword: '证券' },
  { id: 'gold', name: '黄金贵金属', symbol: 'sh518880', keyword: '黄金' },
  { id: 'dividend', name: '红利低波', symbol: 'sh510880', keyword: '红利' },
  { id: 'hstech', name: '恒生科技', symbol: 'sh513180', keyword: '恒生科技' },
  { id: 'nasdaq', name: '纳斯达克', symbol: 'sh513100', keyword: '纳斯达克' },
];

/**
 * 将东方财富市场代码或纯股票代码转为腾讯行情标识
 * @param {string} marketCode - 如 "1.600519"、"0.300308"、"116.00883"、"105.AAPL"
 * @param {string} plainCode - 如 "600519"、"00883"
 * @returns {string} 如 "sh600519"、"sz300308"、"hk00883"、"usAAPL"
 */
export function toTencentSymbol(marketCode = '', plainCode = '') {
  const mc = String(marketCode || '').trim();
  const raw = String(plainCode || '').trim();

  if (mc.includes('.')) {
    const [market, codePart] = mc.split('.');
    const code = (codePart || raw).trim();
    if (market === '1') return `sh${code}`;
    if (market === '0') {
      if (/^(4|8|92)/.test(code)) return `bj${code}`;
      return `sz${code}`;
    }
    if (market === '116' || market === '128') {
      return `hk${code.padStart(5, '0')}`;
    }
    if (market === '105' || market === '106' || market === '107') {
      return `us${code.toUpperCase()}`;
    }
  }

  if (!raw) return '';
  if (/^\d{5}$/.test(raw)) return `hk${raw}`;
  if (/^[A-Za-z.-]+$/.test(raw)) return `us${raw.toUpperCase()}`;
  if (/^6/.test(raw)) return `sh${raw}`;
  if (/^(0|3)/.test(raw)) return `sz${raw}`;
  if (/^(4|8|92)/.test(raw)) return `bj${raw}`;
  return `sh${raw}`;
}

/**
 * 批量获取股票或 ETF 实时行情（现价、涨跌额、涨跌幅%）
 * @param {string[]} symbols
 * @returns {Promise<Record<string, {price: number, change: number, changePercent: number}>>}
 */
export async function fetchStockQuotes(symbols = []) {
  const unique = Array.from(new Set(symbols.filter(Boolean)));
  if (unique.length === 0) return {};

  const result = {};
  const batchSize = 40;

  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const query = batch.map((s) => `s_${s}`).join(',');
    const url = `/api/qqqt/q=${query}`;
    try {
      const text = await httpGetText(url);
      const lines = text.split(';');
      for (const line of lines) {
        const match = line.match(/v_s_([A-Za-z0-9._-]+)="(.*?)"/);
        if (!match) continue;
        const sym = match[1];
        const parts = match[2].split('~');
        if (parts.length < 6) continue;
        const price = parseFloat(parts[3]);
        const change = parseFloat(parts[4]);
        const changePercent = parseFloat(parts[5]);
        if (Number.isFinite(price)) {
          result[sym] = {
            price,
            change: Number.isFinite(change) ? change : 0,
            changePercent: Number.isFinite(changePercent) ? changePercent : 0,
          };
        }
      }
    } catch (err) {
      console.warn('[stockQuoteService] 批量行情获取失败:', err.message);
    }
  }

  return result;
}

/**
 * 获取 14 个主流板块 ETF 实时涨跌幅榜
 */
export async function fetchSectorQuotes() {
  const quotes = await fetchStockQuotes(SECTOR_ETFS.map((s) => s.symbol));
  return SECTOR_ETFS.map((sector) => {
    const q = quotes[sector.symbol];
    return {
      ...sector,
      price: q?.price ?? 0,
      change: q?.change ?? 0,
      changePercent: q?.changePercent ?? 0,
      hasLive: Boolean(q),
    };
  });
}
