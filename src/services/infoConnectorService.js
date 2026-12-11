/**
 * infoConnectorService — 可插拔的一手金融情报连接器层（基于实测连通率优选）
 *
 * 实测精选 5 个零鉴权、低延迟（160~300ms）一手源，剔除反爬不稳定源：
 *  1. em_fund_notices  — 公募基金法定公告（基金经理变更/限购/分红/估值调整/清盘预警）
 *  2. em_stock_notices — 持仓重仓股批量法定公告（业绩预告/快报/减持/回购/停牌/问询）
 *  3. em_fastnews_7x24 — 东方财富 7×24 财经电报（A股焦点 + 全球财经，自带关联证券代码）
 *  4. sina_7x24        — 新浪财经 7×24 实时快讯（跨源印证与兜底）
 *  5. qq_macro_quotes  — 腾讯实时个股与跨市场先导行情（用于盘面 Priced-In 交叉验证与海外异动）
 */

import { httpGetJson, httpGetText } from './httpClient.js';
import {
  buildFundNoticeLinks,
  buildStockNoticeLinks,
  buildEastmoneyFastNewsUrl,
  extractSinaDocUrl,
  buildMacroOfficialUrl,
} from '../utils/intelSourceLinks.js';

const MAJOR_FUND_NOTICE_RE =
  /基金经理|变更|离任|增聘|暂停.*申购|恢复.*申购|限制大额|限购|分红|收益分配|清盘|终止.*合同|估值调整|份额折算|转型|合并/;
const ROUTINE_FUND_NOTICE_RE =
  /招募说明书|基金合同|托管协议|代销机构|销售机构|季度报告|中期报告|年度报告|提示性公告|产品资料概要|上网提示|清算报告/;

const MAJOR_STOCK_NOTICE_RE =
  /业绩预告|业绩快报|业绩修正|扭亏|预增|预减|预亏|减持|增持|回购|停牌|复牌|重大合同|中标|问询函|监管函|立案|处罚|重组|并购|收购|定增/;
const ROUTINE_STOCK_NOTICE_RE =
  /法律意见书|核查意见|独立董事|监事会|保荐机构|章程|议事规则|召开.*股东大会|律师事务所|审计报告|内幕信息知情人|募集资金.*专项/;

function parseDateTimeMs(raw) {
  if (!raw) return Date.now();
  if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000;
  const s = String(raw).trim().replace(' ', 'T');
  const withTz = /[Z+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}+08:00`;
  const t = Date.parse(withTz);
  return Number.isFinite(t) ? t : Date.now();
}

function classifyFundNoticeCategory(title = '') {
  if (/基金经理|离任|增聘/.test(title)) return '基金经理变动';
  if (/限购|限制大额|暂停.*申购|恢复.*申购/.test(title)) return '申购/限购变动';
  if (/分红|收益分配/.test(title)) return '基金分红';
  if (/清盘|终止.*合同|转型|合并/.test(title)) return '清盘/转型预警';
  if (/估值调整/.test(title)) return '重仓估值调整';
  if (/份额折算/.test(title)) return '份额折算';
  return '基金法定公告';
}

function classifyStockNoticeCategory(title = '', colName = '') {
  const txt = `${title} ${colName}`;
  if (/业绩预告|业绩快报|预增|预减|预亏|扭亏/.test(txt)) return '业绩预告/快报';
  if (/减持/.test(txt)) return '股东减持';
  if (/增持|回购/.test(txt)) return '回购/增持';
  if (/停牌|复牌/.test(txt)) return '停复牌公告';
  if (/立案|处罚|监管函|问询函/.test(txt)) return '监管/问询风险';
  if (/重组|并购|收购|重大合同|中标/.test(txt)) return '重大经营/并购';
  return colName || '上市公司公告';
}

function normalizeSixDigitCode(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(?:^|[.])(\d{6})$/);
  return m ? m[1] : /^\d{6}$/.test(s) ? s : '';
}

function stripHtml(text = '') {
  return String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 连接器 1：公募基金法定公告（api.fund.eastmoney.com/f10/JJGG）
 */
export async function fetchFundStatutoryNotices(fundCodes = [], maxFunds = 6) {
  const codes = Array.from(new Set(fundCodes.filter((c) => /^\d{6}$/.test(c)))).slice(0, maxFunds);
  if (codes.length === 0) return [];

  const events = [];
  await Promise.all(
    codes.map(async (code) => {
      try {
        const url = `/api/eastmoney/f10/JJGG?fundcode=${code}&pageIndex=1&pageSize=8&type=0`;
        const data = await httpGetJson(url);
        const list = Array.isArray(data?.Data) ? data.Data : [];
        for (const item of list) {
          const title = String(item?.TITLE || '').trim();
          if (!title) continue;
          const isMajor = MAJOR_FUND_NOTICE_RE.test(title);
          const isRoutine = ROUTINE_FUND_NOTICE_RE.test(title) && !isMajor;
          if (isRoutine) continue;

          const publishedAt = String(item?.PUBLISHDATE || '').slice(0, 19);
          const { sourceUrl, pdfUrl } = buildFundNoticeLinks(code, item?.ID);
          events.push({
            id: `em_fn:${item.ID || `${code}-${publishedAt}-${title.slice(0, 16)}`}`,
            sourceId: 'em_fund_notices',
            sourceLabel: '公募法定公告',
            primaryLevel: 'statutory',
            isCriticalStatutory: isMajor,
            publishedAt,
            publishedMs: parseDateTimeMs(publishedAt),
            title,
            rawSnippet: title,
            sourceUrl,
            pdfUrl,
            linkedFundCodes: [code],
            linkedStockCodes: [],
            noticeCategory: classifyFundNoticeCategory(title),
          });
        }
      } catch {
        // 单只基金公告源故障自动跳过，不阻塞主链路
      }
    })
  );

  return events;
}

/**
 * 连接器 2：持仓重仓股批量法定公告（单请求拉取最多 12 只 A 股）
 */
export async function fetchStockStatutoryNotices(stockCodes = [], maxStocks = 12) {
  const codes = Array.from(
    new Set(stockCodes.map((c) => normalizeSixDigitCode(c)).filter((c) => /^[036]\d{5}$/.test(c)))
  ).slice(0, maxStocks);
  if (codes.length === 0) return [];

  try {
    const url = `/api/emnotice/api/security/ann?sr=-1&page_size=24&page_index=1&ann_type=A&stock_list=${codes.join(',')}&f_node=0&s_node=0`;
    const data = await httpGetJson(url);
    const list = Array.isArray(data?.data?.list) ? data.data.list : [];
    const events = [];

    for (const item of list) {
      const title = String(item?.title_ch || item?.title || '').trim();
      if (!title) continue;
      const colName = String(item?.columns?.[0]?.column_name || '');
      const isMajor = MAJOR_STOCK_NOTICE_RE.test(`${title} ${colName}`);
      const isRoutine = ROUTINE_STOCK_NOTICE_RE.test(`${title} ${colName}`) && !isMajor;
      if (isRoutine) continue;

      const itemCodes = (item?.codes || [])
        .map((c) => normalizeSixDigitCode(c?.stock_code))
        .filter(Boolean);
      const publishedAt = String(item?.notice_date || '').slice(0, 19);
      const { sourceUrl, pdfUrl } = buildStockNoticeLinks(itemCodes[0], item?.art_code);

      events.push({
        id: `em_sn:${item.art_code || `${itemCodes[0]}-${publishedAt}-${title.slice(0, 16)}`}`,
        sourceId: 'em_stock_notices',
        sourceLabel: '上市公司法定公告',
        primaryLevel: 'statutory',
        isCriticalStatutory: isMajor,
        publishedAt,
        publishedMs: parseDateTimeMs(publishedAt),
        title,
        rawSnippet: `${colName ? `[${colName}] ` : ''}${title}`,
        sourceUrl,
        pdfUrl,
        linkedFundCodes: [],
        linkedStockCodes: itemCodes,
        noticeCategory: classifyStockNoticeCategory(title, colName),
      });
    }
    return events;
  } catch {
    return [];
  }
}

/**
 * 连接器 3：东方财富 7×24 财经电报（A股焦点 101 + 全球财经 102，自带关联股票代码）
 */
export async function fetchEastmoneyFastNews(pageSize = 30) {
  const columns = [
    { col: '101', label: '东财A股电报' },
    { col: '102', label: '东财7×24电报' },
  ];
  const events = [];

  await Promise.all(
    columns.map(async ({ col, label }) => {
      try {
        const url = `/api/emfast/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=${col}&sortEnd=&pageSize=${pageSize}&req_trace=${Date.now()}`;
        const data = await httpGetJson(url);
        const list = Array.isArray(data?.data?.fastNewsList) ? data.data.fastNewsList : [];
        for (const item of list) {
          const title = stripHtml(item?.title || '');
          const summary = stripHtml(item?.summary || title);
          if (!title && !summary) continue;

          const stockCodes = (item?.stockList || [])
            .map((s) => normalizeSixDigitCode(s))
            .filter(Boolean);
          const publishedAt = String(item?.showTime || '').trim();

          events.push({
            id: `em_fn724:${item.code || `${col}-${publishedAt}-${title.slice(0, 14)}`}`,
            sourceId: 'em_fastnews_7x24',
            sourceLabel: label,
            primaryLevel: 'wire',
            isCriticalStatutory: false,
            publishedAt,
            publishedMs: parseDateTimeMs(publishedAt),
            title: title || summary.slice(0, 46),
            rawSnippet: summary.slice(0, 220),
            sourceUrl: buildEastmoneyFastNewsUrl(item?.code),
            linkedFundCodes: [],
            linkedStockCodes: stockCodes,
            noticeCategory: stockCodes.length > 0 ? '个股实时电报' : '行业/宏观快讯',
          });
        }
      } catch {
        // ignore single column failure
      }
    })
  );

  return events;
}

/**
 * 连接器 4：新浪财经 7×24 实时快讯（跨源印证 + 兜底）
 */
export async function fetchSinaFastNews(pageSize = 25) {
  try {
    const url = `/api/sinazhibo/api/zhibo/feed?page=1&page_size=${pageSize}&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=${pageSize}`;
    const data = await httpGetJson(url);
    const list = data?.result?.data?.feed?.list || [];
    const events = [];
    for (const item of list) {
      const clean = stripHtml(item?.rich_text || '');
      if (!clean) continue;
      const bracketTitle = clean.match(/^【([^】]{4,48})】/)?.[1] || clean.slice(0, 44);
      const tags = (item?.tag || []).map((t) => t?.name).filter(Boolean);
      const publishedAt = String(item?.create_time || '').trim();

      events.push({
        id: `sina_724:${item.id || `${publishedAt}-${bracketTitle.slice(0, 14)}`}`,
        sourceId: 'sina_7x24',
        sourceLabel: '新浪7×24快讯',
        primaryLevel: 'wire',
        isCriticalStatutory: false,
        publishedAt,
        publishedMs: parseDateTimeMs(publishedAt),
        title: bracketTitle,
        rawSnippet: clean.slice(0, 220),
        sourceUrl: extractSinaDocUrl(item),
        linkedFundCodes: [],
        linkedStockCodes: [],
        noticeCategory: tags.includes('焦点') ? '焦点快讯' : '市场快讯',
      });
    }
    return events;
  } catch {
    return [];
  }
}

function toTencentSymbol(code) {
  const c = normalizeSixDigitCode(code);
  if (!c) return '';
  if (c.startsWith('6') || c.startsWith('5')) return `sh${c}`;
  if (c.startsWith('0') || c.startsWith('3') || c.startsWith('1')) return `sz${c}`;
  if (c.startsWith('8') || c.startsWith('4')) return `bj${c}`;
  return '';
}

const MACRO_LEADING_SYMBOLS = [
  { sym: 'usNDX', key: 'macro_ndx', name: '纳斯达克100', sectorTag: '美股科技/半导体' },
  { sym: 'hkHSI', key: 'macro_hsi', name: '恒生指数', sectorTag: '港股/中概' },
  { sym: 'hf_GC', key: 'macro_gold', name: 'COMEX黄金', sectorTag: '黄金/贵金属' },
];

/**
 * 连接器 5：腾讯实时重仓股行情 + 跨市场先导宏观指标（用于盘面 Priced-In 交叉验证与海外异动）
 */
export async function fetchLivePriceSnapshotsAndMacroEvents(stockCodes = []) {
  const stockSyms = Array.from(
    new Set(stockCodes.map((c) => toTencentSymbol(c)).filter(Boolean))
  ).slice(0, 24);
  const macroSyms = MACRO_LEADING_SYMBOLS.map((m) => m.sym);
  const allSyms = [...stockSyms, ...macroSyms];
  if (allSyms.length === 0) return { priceMap: {}, macroEvents: [] };

  try {
    const raw = await httpGetText(`/api/qqqt/q=${allSyms.join(',')}`);
    const priceMap = {};
    const macroEvents = [];
    const lines = String(raw || '').split(';');

    for (const line of lines) {
      const m = line.match(/v_([a-zA-Z0-9_]+)="([^"]*)"/);
      if (!m) continue;
      const sym = m[1];
      const body = m[2];
      if (!body) continue;

      // 期货格式（hf_GC 为逗号分隔：现价,涨跌幅?,...,昨结）
      if (sym.startsWith('hf_')) {
        const parts = body.split(',');
        const price = parseFloat(parts[0]);
        const prev = parseFloat(parts[7]);
        const pct = prev > 0 && Number.isFinite(price) ? ((price - prev) / prev) * 100 : null;
        if (Number.isFinite(pct)) {
          priceMap[sym] = { name: 'COMEX黄金', price, changePct: Number(pct.toFixed(2)) };
        }
        continue;
      }

      const parts = body.split('~');
      const code = parts[2] || sym.replace(/^(sh|sz|bj|us|hk)/, '');
      const price = parseFloat(parts[3]);
      const prevClose = parseFloat(parts[4]);
      let pct = parseFloat(parts[32]);
      if (!Number.isFinite(pct) && prevClose > 0 && Number.isFinite(price)) {
        pct = ((price - prevClose) / prevClose) * 100;
      }
      if (Number.isFinite(pct)) {
        const entry = {
          code,
          name: parts[1] || code,
          price: Number.isFinite(price) ? price : 0,
          changePct: Number(pct.toFixed(2)),
        };
        priceMap[sym] = entry;
        if (/^\d{6}$/.test(code)) priceMap[code] = entry;
      }
    }

    // 当跨市场先导指标出现显著异动（|涨跌幅| >= 2.2%）时，生成一手宏观先导事件
    const nowIso = new Date().toISOString();
    for (const meta of MACRO_LEADING_SYMBOLS) {
      const q = priceMap[meta.sym];
      if (!q || Math.abs(q.changePct) < 2.2) continue;
      const dir = q.changePct > 0 ? '大涨' : '大跌';
      macroEvents.push({
        id: `qq_macro:${meta.key}:${nowIso.slice(0, 10)}`,
        sourceId: 'qq_macro_quotes',
        sourceLabel: '跨市场先导行情',
        primaryLevel: 'macro',
        isCriticalStatutory: false,
        publishedAt: nowIso,
        publishedMs: Date.now(),
        title: `${meta.name}${dir} ${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}%`,
        rawSnippet: `一手先导指标 ${meta.name} 最新变动 ${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}%（最新 ${q.price}），将直接影响相关${meta.sectorTag}方向基金的下一交易日净值预期。`,
        sourceUrl: buildMacroOfficialUrl(meta.sym),
        linkedFundCodes: [],
        linkedStockCodes: [],
        macroSectorTag: meta.sectorTag,
        macroChangePct: q.changePct,
        noticeCategory: '海外/跨市场异动',
      });
    }

    return { priceMap, macroEvents };
  } catch {
    return { priceMap: {}, macroEvents: [] };
  }
}

/**
 * 聚合拉取全部一手连接器数据（并行非阻塞，任一源挂掉不影响其余源）
 */
export async function fetchAllPrimaryIntel({
  fundCodes = [],
  stockCodes = [],
} = {}) {
  const [fundNotices, stockNotices, emFast, sinaFast, snapRes] = await Promise.all([
    fetchFundStatutoryNotices(fundCodes),
    fetchStockStatutoryNotices(stockCodes),
    fetchEastmoneyFastNews(30),
    fetchSinaFastNews(25),
    fetchLivePriceSnapshotsAndMacroEvents(stockCodes),
  ]);

  return {
    events: [
      ...fundNotices,
      ...stockNotices,
      ...emFast,
      ...sinaFast,
      ...(snapRes.macroEvents || []),
    ],
    priceMap: snapRes.priceMap || {},
    stats: {
      fundNotices: fundNotices.length,
      stockNotices: stockNotices.length,
      emFast: emFast.length,
      sinaFast: sinaFast.length,
      macroEvents: (snapRes.macroEvents || []).length,
    },
  };
}
