/**
 * danmakuService — 真实基友/股友看盘弹幕双轨提纯引擎（纯端侧零后端 · v5.6.3 深度版）
 *
 * 核心去“人机味”架构：
 * 1. 双轨活人采集：不仅读主帖，更顺着活跃热帖（post_comment_count >= 2 且 post_last_time 最新）
 *    并行拉取东财免滑块二级实时回复流（ArticleNewReplyList，~60ms），直取普通散户此刻脱口而出的真回复；
 * 2. 原生身份硬剔除：直接用上游 JSON 原生字段（zmt_article / institution / v_user_code !== '0' /
 *    spec_column / notice_type / media_type > 0 / cms_media_type > 0）一刀切掉财富号、机构号、大V与专栏；
 * 3. 口语人味提纯：清除 [滴汗] 等论坛表情代码与“回复 xxx:”前缀，拦截【收评|…】/周报/第X期/炸锅等标题党，
 *    保留 3–56 字完整原句不截断省略；
 * 4. 冷门小吧同主题补全 + 周末/深夜照常实时拉取 + 24 小时本地留存兜底。
 */

import { httpGetJson, httpGetText } from './httpClient.js';

const CACHE_TTL_MS = 45 * 1000;
const RETAINED_STORAGE_KEY = 'yangji-danmaku-retained-v2';
const RETAINED_TTL_MS = 24 * 3600 * 1000;
const SECTOR_CODE_CACHE_KEY = 'yangji-em-sector-bar-map-v1';
export const MAX_DANMAKU_CHARS = 56;
export const MAX_MAIN_POST_CHARS = 44;

const danmakuCache = new Map();
const sectorCodeMem = new Map();

export const INDEX_GUBA_BAR_MAP = {
  sh000001: { barCode: 'zssh000001', label: '上证指数吧' },
  sz399001: { barCode: 'zssz399001', label: '深证成指吧' },
  sz399006: { barCode: 'zssz399006', label: '创业板指吧' },
  sh000300: { barCode: 'zssh000300', label: '沪深300吧' },
  sh000688: { barCode: 'zssh000688', label: '科创50吧' },
  sh000905: { barCode: 'zssh000905', label: '中证500吧' },
  // 港美股大盘：必须用境内跟踪 ETF 的**裸码吧**（实测 of 前缀会拉回 0 条）
  hkHSTECH: { barCode: '513180', label: '恒生科技ETF吧' },
  hkHSI: { barCode: '159920', label: '恒生ETF吧' },
  usIXIC: { barCode: '513100', label: '纳指ETF吧' },
  usNDX: { barCode: '513100', label: '纳指ETF吧' },
  usINX: { barCode: '513500', label: '标普500吧' },
  usDJI: { barCode: '513400', label: '道指ETF吧' },
};

/**
 * 标的族共享池（全量普查后定案）
 * 实测：单一标的讨论吧普遍冷清（半导体 bk1036 仅 2 条、人工智能 bk0800 为 0 条、消费电子 bk1037 为 0），
 * 必须向同族标的借量 —— 话题天然对口，实测去重后半导体族 39 条、白酒族 52 条。
 * 同族划分依据：成分股重合度 + 板块名语义，非硬编码拍脑袋。
 */
export const DANMAKU_FAMILY_GROUPS = [
  { id: 'semi', label: '半导体族', members: ['bk1036', 'bk1039', 'bk1109', 'bk1037', '688981', '603986', '002371'] },
  { id: 'liquor', label: '白酒消费族', members: ['bk0477', 'of161725', 'of005827', '600519', '000858'] },
  { id: 'us_equity', label: '美股宽基族', members: ['513100', '513500', '513400'] },
  { id: 'hk_equity', label: '港股族', members: ['159920', '513180'] },
  { id: 'ai', label: 'AI算力族', members: ['bk0800', 'bk0448', 'bk0737', '002230', '300308'] },
  { id: 'newenergy', label: '新能源族', members: ['bk1031', 'bk1033', 'bk1029', '300750', '601012'] },
  { id: 'pharma', label: '医药族', members: ['bk0465', '512010', '600276'] },
  { id: 'finance', label: '大金融族', members: ['bk0475', 'bk0473', 'bk0474', '601398', '300059'] },
  { id: 'resources', label: '资源周期族', members: ['bk0732', 'bk0478', 'bk0464', 'bk0437', '600547', '601899'] },
  { id: 'energy', label: '能源公用族', members: ['bk0428', 'bk0437', 'bk0464', '600900', '601088', '601857'] },
  { id: 'defense', label: '军工族', members: ['bk0480', '512660', '600760'] },
  { id: 'robot', label: '机器人族', members: ['bk1090', '300124', '562500'] },
  { id: 'media', label: '传媒族', members: ['bk0486', '002624'] },
];

/** barCode → 同族成员（含自身）快查索引 */
export const DANMAKU_FAMILY_INDEX = (() => {
  const map = new Map();
  for (const group of DANMAKU_FAMILY_GROUPS) {
    for (const m of group.members) {
      const key = String(m).toLowerCase();
      map.set(key, [...new Set([...(map.get(key) || []), ...group.members.map((x) => String(x).toLowerCase())])]);
    }
  }
  return map;
})();

/** 取某标的的同族成员（不含自身，用于借量） */
export function getDanmakuFamilyPeers(barCode = '') {
  const key = String(barCode || '').toLowerCase();
  return (DANMAKU_FAMILY_INDEX.get(key) || []).filter((m) => m !== key);
}

/**
 * 6 位基金/ETF 代码 → 正确讨论吧
 * 实测：场内 ETF 用 sh/sz 前缀（sh512480=13 条）或裸码（513100=18 条），场外基金用 of（of005827=15 条）。
 */
export function resolveFundBarCode(digits = '') {
  const d = String(digits || '').replace(/\D/g, '');
  if (d.length !== 6) return '';
  if (/^5/.test(d)) return `sh${d}`;
  if (/^(15|16|18)/.test(d)) return `sz${d}`;
  return `of${d}`;
}

/** 高频热门行业与概念板块 0ms 快查表（同时用于冷门基金主题补全） */
export const BUILTIN_SECTOR_BAR_MAP = [
  { barCode: 'bk1036', name: '半导体', aliases: ['半导体', '芯片', '集成电路', '半导体及元件', '半导体设备', '科创芯片'] },
  { barCode: 'bk0477', name: '酿酒行业', aliases: ['酿酒', '白酒', '酒类', '食品饮料', '消费'] },
  { barCode: 'bk0475', name: '银行', aliases: ['银行', '国有大型银行', '股份制银行', '城商行', '红利'] },
  { barCode: 'bk0473', name: '证券', aliases: ['证券', '券商', '非银金融'] },
  { barCode: 'bk0474', name: '保险', aliases: ['保险'] },
  { barCode: 'bk0732', name: '贵金属', aliases: ['贵金属', '黄金', '黄金概念', '上海金'] },
  { barCode: 'bk0478', name: '有色金属', aliases: ['有色金属', '工业金属', '小金属', '稀土永磁', '铜'] },
  { barCode: 'bk0800', name: '人工智能', aliases: ['人工智能', 'ai', 'aigc', '大模型', 'ai应用', '算力'] },
  { barCode: 'bk1031', name: '光伏设备', aliases: ['光伏', '光伏设备', '太阳能', '新能源'] },
  { barCode: 'bk1033', name: '电池', aliases: ['电池', '锂电池', '固态电池', '储能', '新能源电池'] },
  { barCode: 'bk0428', name: '电力行业', aliases: ['电力', '绿电', '火电', '水电', '核电', '电网设备', '电网'] },
  { barCode: 'bk0448', name: '通信设备', aliases: ['通信', '通信设备', '光模块', 'cpo', '5g', '6g'] },
  { barCode: 'bk1037', name: '消费电子', aliases: ['消费电子', '苹果概念', '华为概念', '电子制造'] },
  { barCode: 'bk0737', name: '软件开发', aliases: ['软件', '软件开发', '信创', '鸿蒙', '云计算', '计算机'] },
  { barCode: 'bk0465', name: '化学制药', aliases: ['医药', '创新药', '化学制药', '生物制品', '中药', '医疗器械', '医疗服务', '医疗'] },
  { barCode: 'bk0480', name: '航天航空', aliases: ['军工', '国防军工', '航天航空', '低空经济', '商业航天'] },
  { barCode: 'bk1029', name: '汽车整车', aliases: ['汽车', '新能源汽车', '汽车整车', '汽车零部件', '无人驾驶'] },
  { barCode: 'bk0464', name: '石油行业', aliases: ['石油', '油气', '石化'] },
  { barCode: 'bk0437', name: '煤炭行业', aliases: ['煤炭'] },
  { barCode: 'bk0451', name: '房地产开发', aliases: ['房地产', '地产'] },
  { barCode: 'bk0486', name: '文化传媒', aliases: ['传媒', '文化传媒', '游戏', '影视', '短剧'] },
  { barCode: 'bk1090', name: '机器人概念', aliases: ['机器人', '人形机器人', '工业母机', '自动化设备'] },
];

/**
 * 板块 → 龙头/领涨成分股映射：板块吧本吧发言太冷清时，
 * 自动接该板块龙头股吧（话题天然对口，实测纯净度 3~14/20）。
 */
export const SECTOR_LEAD_STOCK_MAP = {
  bk1036: { code: '688981', name: '中芯国际' },
  bk0800: { code: '002230', name: '科大讯飞' },
  bk0477: { code: '600519', name: '贵州茅台' },
  bk0473: { code: '300059', name: '东方财富' },
  bk0475: { code: '601398', name: '工商银行' },
  bk0474: { code: '601318', name: '中国平安' },
  bk0732: { code: '600547', name: '山东黄金' },
  bk0478: { code: '601899', name: '紫金矿业' },
  bk1031: { code: '601012', name: '隆基绿能' },
  bk1033: { code: '300750', name: '宁德时代' },
  bk0428: { code: '600900', name: '长江电力' },
  bk0448: { code: '300308', name: '中际旭创' },
  bk1037: { code: '002475', name: '立讯精密' },
  bk0737: { code: '600570', name: '恒生电子' },
  bk0465: { code: '600276', name: '恒瑞医药' },
  bk0480: { code: '600760', name: '中航沈飞' },
  bk1029: { code: '002594', name: '比亚迪' },
  bk0464: { code: '601857', name: '中国石油' },
  bk0437: { code: '601088', name: '中国神华' },
  bk0451: { code: '000002', name: '万科A' },
  bk0486: { code: '002624', name: '完美世界' },
  bk1090: { code: '300124', name: '汇川技术' },
};

/** 跨吧串帖/营销号吧甄别：这些 bar_code 是聚合分发帖，与具体标的话题无关，一律剔除 */
const CROSS_BAR_NOISE_CODES = new Set(['cfhpl', 'cfhpl_1', 'caifuhao']);

/** 广告/公告/营销号标题党/新闻栏目体一票否决正则 */
const NOISE_OR_MARKETING_RE =
  /(?:【[^】]+】|\[[^\]]{2,10}\]\s*[|｜]|[|｜]|第\s*\d+\s*期|周报|早评|午评|收评|晚评|复盘日记|不慌日记|谈股论金|盘后[：:｜|]|炸锅[!！]|重磅[!！]|突发[!！]|大事件[!！]|深度分析|全梳理|全景一览|瓜分好礼|囤金记|微盘好礼|社区管理规则|招募说明书|基金合同|托管协议|产品资料概要|提示性公告|更新公告|季度报告|中期报告|年度报告|清算报告|分红公告|收益分配公告|暂停大额申购|恢复大额申购|基金经理变更|开户.*佣金|加微|加我微信|vx[:：\s]|qq群|免费领|进群|老师带单|晒实盘赢|参与活动|点击领取|转发抽奖|有奖互动|机构说|数据显示|研报|策略师|分析师|投资建议|不构成投资建议)/i;

const FILLER_ONLY_RE =
  /^(?:基金|打卡|签到|顶|路过|围观|早|晚安|哈哈|哈哈哈|666|牛|赞|支持|感谢|谢谢|同意|确实|是的|好的|嗯|加油|来了|不错|厉害|明白|收到)$/i;

const BULL_SENTIMENT_RE =
  /(?:涨停|大涨|吃肉|起飞|抄底|加仓|上车|看好|牛市|红了|回暖|翻红|突破|拉升|分红|稳了|新高|冲啊|满仓|反弹|发财|给力|真香|回血|低吸|低开高走|吃入|格局)/;

const BEAR_SENTIMENT_RE =
  /(?:大跌|暴跌|清盘|套牢|亏了|绿了|割肉|跑路|垃圾|死基|踏空|跳水|砸盘|崩了|新低|回落|跌破|完蛋|离谱|坑人|太惨|腰斩|被套|劝退|装死|亏麻|清仓|吐血|又跌|到顶|卖飞|没稳住|过山车)/;

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function normalizeBoardKey(name = '') {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[ⅡⅢⅣⅠ]/g, '')
    .replace(/(?:行业|概念|板块|指数|主题|产业链|及元件|及配件|开发|设备|服务)$/g, '')
    .replace(/[\s\-_/（）()]+/g, '');
}

function loadRetainedDanmaku(cacheKey) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(RETAINED_STORAGE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw);
    const entry = store?.[cacheKey];
    if (
      entry &&
      Array.isArray(entry.items) &&
      entry.items.length > 0 &&
      Date.now() - Number(entry.fetchedAt || 0) < RETAINED_TTL_MS
    ) {
      return entry;
    }
  } catch {
    // ignore storage read error
  }
  return null;
}

function saveRetainedDanmaku(cacheKey, payload) {
  if (!payload?.items?.length) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const prev = JSON.parse(localStorage.getItem(RETAINED_STORAGE_KEY) || '{}');
    const entries = Object.entries({
      ...prev,
      [cacheKey]: {
        ok: true,
        items: payload.items.slice(0, 36),
        sourceName: payload.sourceName || '',
        barCode: payload.barCode || '',
        fetchedAt: payload.fetchedAt || Date.now(),
      },
    })
      .sort((a, b) => Number(b[1]?.fetchedAt || 0) - Number(a[1]?.fetchedAt || 0))
      .slice(0, 20);
    localStorage.setItem(RETAINED_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage write error
  }
}

/**
 * 第一层原生身份硬剔除：精准识别自媒体财富号、机构号、大 V、媒体专栏与法定公告，
 * 只放行普通真实散户（v_user_code 为空或 '0' 且非媒体/机构/专栏）
 */
export function isOfficialOrMarketingPost(item) {
  if (!item || typeof item !== 'object') return true;
  if (Number(item.post_top_status) > 0) return true;
  if (item.zmt_article) return true;
  if (item.institution) return true;
  if (item.notice_type) return true;
  if (Number(item.media_type || 0) > 0) return true;
  if (Number(item.cms_media_type || 0) > 0) return true;
  const spec = String(item.spec_column ?? '').trim();
  if (spec && spec !== '0') return true;
  const vCode = String(item.v_user_code ?? '').trim();
  if (vCode && vCode !== '0') return true;
  return false;
}

/**
 * 清洗社区原声发言（清除论坛表情方括号 [滴汗]/[大笑]、回复前缀、$代码$、URL），
 * 严格保留 3–56 字完整原句，绝不半截截断加省略号；营销号/栏目体/新闻播报体直接过滤。
 */
export function sanitizeDanmakuText(rawText = '', { isReply = false } = {}) {
  const s = decodeHtmlEntities(rawText)
    .replace(/<[^>]+>/g, '')
    .replace(/\$[^$]{2,28}\$/g, '')
    .replace(/\[[\u4e00-\u9fa5a-zA-Z]{1,6}\]/g, '')
    .replace(/^回复\s*[^:：\s]{1,18}\s*[:：]\s*/u, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const maxChars = isReply ? MAX_DANMAKU_CHARS : MAX_MAIN_POST_CHARS;
  if (!s || s.length < 3 || s.length > maxChars) return '';
  if (NOISE_OR_MARKETING_RE.test(s)) return '';
  if (/^[\d\s.,:/\-+—~!?？！。]+$/.test(s)) return '';
  if (FILLER_ONLY_RE.test(s)) return '';
  // 非回复主帖若含冒号且字数较长，高度疑似自媒体新闻标题体（如「章盟主翻脸：1.45亿砍在跌停板…」），直接剔除
  if (!isReply && /[：:]/.test(s) && s.length > 20) return '';
  // 剔除带日期前缀的盘后流水账标题（如「12月11日操作」「2026.12.11分析」）
  if (!isReply && /^(?:20\d{2}[.\-/年])?\d{1,2}[.\-/月]\d{1,2}日?\s*(?:操作|记录|分析|盘后|复盘)/i.test(s)) {
    return '';
  }

  return s;
}

/**
 * 轻量情绪分类（优先参考发帖人自选 bullish_bearish，再结合口语情绪词）
 */
export function classifyDanmakuSentiment(text = '', bullishBearish = 0) {
  if (Number(bullishBearish) === 1) return 'bull';
  if (Number(bullishBearish) === 2) return 'bear';
  const s = String(text || '');
  const isBear = BEAR_SENTIMENT_RE.test(s);
  const isBull = BULL_SENTIMENT_RE.test(s);
  if (isBear && !isBull) return 'bear';
  if (isBull && !isBear) return 'bull';
  return 'neutral';
}

/**
 * 在内置高频表与东财目录中按板块名匹配最精准的 bkXXXX 讨论吧代码
 */
export function matchSectorBoardCode(sectorName = '', catalog = []) {
  const rawName = String(sectorName || '').trim();
  if (!rawName) return null;

  if (/^bk\d{4,}$/i.test(rawName)) {
    return { barCode: rawName.toLowerCase(), label: `${rawName.toUpperCase()}板块吧` };
  }

  const rawLower = rawName.toLowerCase();
  const normTarget = normalizeBoardKey(rawName);
  const list = Array.isArray(catalog) ? catalog : [];

  for (const item of list) {
    if (!item?.code || !item?.name) continue;
    if (String(item.name).trim().toLowerCase() === rawLower) {
      return { barCode: String(item.code).toLowerCase(), label: `${item.name}吧` };
    }
  }

  if (normTarget.length >= 2) {
    for (const item of list) {
      if (!item?.code || !item?.name) continue;
      if (normalizeBoardKey(item.name) === normTarget) {
        return { barCode: String(item.code).toLowerCase(), label: `${item.name}吧` };
      }
    }
  }

  for (const entry of BUILTIN_SECTOR_BAR_MAP) {
    if (
      entry.name.toLowerCase() === rawLower ||
      entry.aliases.some((a) => a.toLowerCase() === rawLower || normalizeBoardKey(a) === normTarget)
    ) {
      return { barCode: entry.barCode, label: `${entry.name}吧` };
    }
  }

  if (normTarget.length >= 2) {
    let best = null;
    let bestScore = 0;
    for (const item of list) {
      const k = normalizeBoardKey(item?.name || '');
      if (k.length < 2) continue;
      if (normTarget.includes(k) || k.includes(normTarget)) {
        const score = Math.min(k.length, normTarget.length) / Math.max(k.length, normTarget.length);
        if (score > bestScore && score >= 0.45) {
          bestScore = score;
          best = { barCode: String(item.code).toLowerCase(), label: `${item.name}吧` };
        }
      }
    }
    if (best) return best;

    for (const entry of BUILTIN_SECTOR_BAR_MAP) {
      for (const alias of entry.aliases) {
        const k = normalizeBoardKey(alias);
        if (k.length >= 2 && (normTarget.includes(k) || k.includes(normTarget))) {
          return { barCode: entry.barCode, label: `${entry.name}吧` };
        }
      }
    }
  }

  return null;
}

/**
 * 单次轻量联想查询（零 token、约 35ms）：按板块中文名精确查找东财 BKxxxx 代码并持久化缓存
 */
async function lookupSectorBoardViaSuggest(sectorName = '') {
  const clean = String(sectorName || '').trim();
  if (!clean) return null;

  if (sectorCodeMem.has(clean)) return sectorCodeMem.get(clean);

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SECTOR_CODE_CACHE_KEY);
      if (raw) {
        const map = JSON.parse(raw);
        if (map && map[clean]) {
          sectorCodeMem.set(clean, map[clean]);
          return map[clean];
        }
      }
    }
  } catch {
    // ignore storage read error
  }

  try {
    const q = encodeURIComponent(clean.replace(/(?:行业|概念|板块|指数)$/g, '').trim() || clean);
    const json = await httpGetJson(`/api/emsearch/api/suggest/get?input=${q}&type=14&count=8`);
    const rows = json?.QuotationCodeTable?.Data;
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const bkList = rows.filter((r) => r?.Code && /^BK\d{4,}$/i.test(String(r.Code)));
    if (bkList.length === 0) return null;

    const exact =
      bkList.find((r) => String(r.Name || '').trim().toLowerCase() === clean.toLowerCase()) ||
      bkList[0];
    const resolved = {
      barCode: String(exact.Code).toLowerCase(),
      label: `${exact.Name || clean}吧`,
    };
    sectorCodeMem.set(clean, resolved);

    try {
      if (typeof localStorage !== 'undefined') {
        const prev = JSON.parse(localStorage.getItem(SECTOR_CODE_CACHE_KEY) || '{}');
        const next = { ...prev, [clean]: resolved };
        localStorage.setItem(SECTOR_CODE_CACHE_KEY, JSON.stringify(next));
      }
    } catch {
      // ignore storage write error
    }
    return resolved;
  } catch {
    return null;
  }
}

/**
 * 将基金代码、大盘指数或行业/概念板块解析为东方财富公开社区对应的吧标识
 */
export function resolveDanmakuTarget({
  kind = 'fund',
  code = '',
  id = '',
  name = '',
  boardCatalog = [],
  fallbackFundCode = '',
  fallbackFundName = '',
} = {}) {
  if (kind === 'index') {
    const key = String(id || code || '').trim();
    const mapped = INDEX_GUBA_BAR_MAP[key];
    if (mapped) {
      return {
        barCode: mapped.barCode,
        sourceName: `东方财富 · ${mapped.label}`,
      };
    }
    const digits = String(code || '').replace(/\D/g, '');
    if (digits.length === 6) {
      const prefix = digits.startsWith('399') ? 'zssz' : 'zssh';
      return {
        barCode: `${prefix}${digits}`,
        sourceName: `东方财富 · ${name || digits}吧`,
      };
    }
    return {
      barCode: 'zssh000001',
      sourceName: '东方财富 · 上证指数吧',
    };
  }

  if (kind === 'sector') {
    if (/^bk\d{4,}$/i.test(String(code || '').trim())) {
      const bar = String(code).trim().toLowerCase();
      return {
        barCode: bar,
        sourceName: `东方财富 · ${name ? `${name}吧` : `${bar.toUpperCase()}板块吧`}`,
      };
    }
    const matched = matchSectorBoardCode(name, boardCatalog);
    if (matched) {
      return {
        barCode: matched.barCode,
        sourceName: `东方财富 · ${matched.label}`,
      };
    }
    const fbDigits = String(fallbackFundCode || '').replace(/\D/g, '');
    if (fbDigits.length === 6) {
      const cleanName = String(fallbackFundName || name || '')
        .replace(/(?:发起式)?(?:联接)?[A-Z]$/i, '')
        .replace(/(?:混合|股票|债券|指数|增强|证券投资基金)$/g, '')
        .trim();
      return {
        barCode: `of${fbDigits}`,
        sourceName: `东方财富 · ${cleanName ? `${cleanName.slice(0, 8)}基金吧` : `${fbDigits}基金吧`}`,
      };
    }
    return null;
  }

  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length !== 6) return null;
  const cleanName = String(name || '')
    .replace(/(?:发起式)?(?:联接)?[A-Z]$/i, '')
    .replace(/(?:混合|股票|债券|指数|增强|证券投资基金)$/g, '')
    .trim();
  const shortLabel = cleanName ? `${cleanName.slice(0, 8)}基金吧` : `${digits}基金吧`;
  return {
    barCode: `of${digits}`,
    sourceName: `东方财富 · ${shortLabel}`,
  };
}

/**
 * 解析热帖二级实时回复流（gbapi ArticleNewReplyList）—— 活人密度最高的核心弹幕源
 */
export function parseGbapiRepliesJson(json, { maxItems = 24 } = {}) {
  const list = Array.isArray(json?.re) ? json.re : [];
  if (list.length === 0) return [];

  const deduped = [];
  const seen = new Set();
  for (const reply of list) {
    if (!reply) continue;
    const text = sanitizeDanmakuText(reply.reply_text || '', { isReply: true });
    if (!text) continue;
    const norm = text.replace(/[\s，。！？、,.!?…~]+/g, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push({
      id: `dm-rep-${reply.reply_id || deduped.length}`,
      text,
      time: String(reply.reply_publish_time || ''),
      sentiment: classifyDanmakuSentiment(text),
      isReply: true,
    });
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

/**
 * 精确校验帖子归属：只保留 stockbar_code 与请求一致的本吧发言，
 * 剔除东财接口混入的跨吧串帖（如半导体吧里混中芯国际个股贴）与 cfhpl 财富号聚合帖。
 */
export function isSameBarPost(item, expectedBarCode = '') {
  const bar = String(item?.stockbar_code ?? '').trim().toLowerCase();
  // 无归属字段：仅当未要求严格匹配时放行（兼容不返回 bar_code 的第三方式数据源）
  if (!bar) return !expectedBarCode;
  if (CROSS_BAR_NOISE_CODES.has(bar)) return false;
  if (!expectedBarCode) return true;
  return bar === String(expectedBarCode).trim().toLowerCase();
}

/**
 * 解析东方财富纯 JSON 社区主帖列表（先精确校验本吧归属 + 原生身份硬剔除，再做口语清洗）
 * @param {object} json 上游原始 JSON
 * @param {{maxItems?: number, expectedBarCode?: string}} opts expectedBarCode 传则只留本吧发言
 */
export function parseGbapiDanmakuJson(json, { maxItems = 36, expectedBarCode = '' } = {}) {
  const list = Array.isArray(json?.re) ? json.re : [];
  if (list.length === 0) return [];

  const deduped = [];
  const seen = new Set();
  for (const item of list) {
    if (!isSameBarPost(item, expectedBarCode)) continue;
    if (isOfficialOrMarketingPost(item)) continue;
    const text = sanitizeDanmakuText(item.post_title || '', { isReply: false });
    if (!text) continue;
    const norm = text.replace(/[\s，。！？、,.!?…~]+/g, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push({
      id: String(item.post_id || `dm-api-${deduped.length}`),
      text,
      time: String(item.post_publish_time || ''),
      sentiment: classifyDanmakuSentiment(text, item.bullish_bearish),
      isReply: false,
    });
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

/**
 * 解析东方财富公开页面 HTML（仅作为 gbapi 异常时的降级备源，自动识别滑块验证页）
 */
export function parseGubaDanmakuHtml(html = '', { maxItems = 36, expectedBarCode = '' } = {}) {
  const raw = String(html || '');
  if (!raw || /<title>\s*身份核实\s*<\/title>|em_capt\.js/i.test(raw)) return [];

  const candidates = [];
  const jsonMatch = raw.match(/var\s+article_list\s*=\s*(\{[\s\S]*?\});/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      return parseGbapiDanmakuJson(parsed, { maxItems, expectedBarCode });
    } catch {
      // fallback to HTML link parsing
    }
  }

  const linkRe = /<a[^>]+href="\/news,[^"]+"[^>]*title="([^"]+)"/g;
  let match;
  let idx = 0;
  while ((match = linkRe.exec(raw)) !== null) {
    const text = sanitizeDanmakuText(match[1], { isReply: false });
    if (!text) continue;
    candidates.push({
      id: `dm-h-${idx++}`,
      text,
      time: '',
      sentiment: classifyDanmakuSentiment(text),
      isReply: false,
    });
  }

  const deduped = [];
  const seen = new Set();
  for (const item of candidates) {
    const norm = item.text.replace(/[\s，。！？、,.!?…~]+/g, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push(item);
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

function mergeAndRankHumanDanmaku(replies = [], mainPosts = [], maxItems = 36) {
  const seen = new Set();
  const deduped = [];
  // 二级实时回复优先于主帖，同组内按最新时间倒序，让刚发出来的活人吐槽最先飘过
  const sortedReplies = [...replies].sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));
  const sortedPosts = [...mainPosts].sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));

  // 交错融合：2 条实时二级回复穿插 1 条纯散户口语短主帖，兼顾新鲜感与话题多样性
  const interleaved = [];
  let ri = 0;
  let pi = 0;
  while (ri < sortedReplies.length || pi < sortedPosts.length) {
    if (ri < sortedReplies.length) interleaved.push(sortedReplies[ri++]);
    if (ri < sortedReplies.length) interleaved.push(sortedReplies[ri++]);
    if (pi < sortedPosts.length) interleaved.push(sortedPosts[pi++]);
  }

  for (const item of interleaved) {
    const norm = String(item?.text || '').replace(/[\s，。！？、,.!?…~]+/g, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push(item);
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

/**
 * 可插拔弹幕数据源注册表（纵深防御核心）
 *
 * 每个 provider 只需实现 fetchBar(barCode, opts) → items[]，
 * 上层完全不用知道源是谁；以后新增雪球/同花顺/自建轻中转，只要 push 一个 provider 即可。
 * 现网实测：只有东财免登录可用，其余（新浪股吧/雪球/同花顺论股堂）均为 JS 渲染或需登录态，
 * 因此当前注册 2 个东财通道（纯 JSON 主源 + HTML 备源），已内含 24h 本地留存作为第三层兜底。
 */
export const DANMAKU_SOURCE_PROVIDERS = [
  {
    id: 'eastmoney-gbapi',
    label: '东方财富社区',
    priority: 1,
    /** 纯 JSON 接口，免滑块，含 stockbar_code 归属字段 */
    async fetchBar(barCode, { maxItems = 36 } = {}) {
      const json = await httpGetJson(
        `/api/gbapi/webarticlelist/api/Article/Articlelist?code=${encodeURIComponent(barCode)}&sorttype=1&pageindex=1&pagesize=45&plat=Web&version=100&product=Guba&deviceid=1&type=0`
      );
      return {
        items: parseGbapiDanmakuJson(json, { maxItems, expectedBarCode: barCode }),
        rawPosts: Array.isArray(json?.re) ? json.re : [],
      };
    },
  },
  {
    id: 'eastmoney-guba-html',
    label: '东方财富网页版',
    priority: 2,
    /** 网页 SSR 备源，遇滑块验证页自动返回空 */
    async fetchBar(barCode, { maxItems = 36 } = {}) {
      const html = await httpGetText(`/api/guba/list,${encodeURIComponent(barCode)},f.html`);
      return { items: parseGubaDanmakuHtml(html, { maxItems, expectedBarCode: barCode }), rawPosts: [] };
    },
  },
];

/**
 * 双轨采集单个讨论吧的真散户弹幕（严格只留本吧归属）：
 * 1) 按优先级遍历可插拔源，取首个有结果的；
 * 2) 顺着本吧热帖并行拉二级实时回复流（活人密度最高）；
 * 3) 与普通散户短主帖去重融合输出。
 */
async function fetchBarItemsDirect(barCode, maxItems = 36) {
  const providers = [...DANMAKU_SOURCE_PROVIDERS].sort((a, b) => a.priority - b.priority);

  for (const provider of providers) {
    let rawPosts = [];
    let humanPosts = [];
    try {
      const res = await provider.fetchBar(barCode, { maxItems });
      humanPosts = res?.items || [];
      rawPosts = res?.rawPosts || [];
    } catch {
      continue;
    }

    // 只顺着「本吧」热帖捞二级实时回复，杜绝跑到别的标的贴子底下
    const hotPosts = rawPosts
      .filter(
        (p) =>
          p &&
          !Number(p.post_top_status) &&
          Number(p.post_comment_count || 0) >= 2 &&
          p.post_id &&
          isSameBarPost(p, barCode)
      )
      .sort((a, b) => String(b.post_last_time || '').localeCompare(String(a.post_last_time || '')))
      .slice(0, 3);

    let replies = [];
    if (hotPosts.length > 0) {
      const replyBatches = await Promise.all(
        hotPosts.map(async (p) => {
          try {
            const replyUrl = `/api/gbapi/reply/api/Reply/ArticleNewReplyList?postid=${encodeURIComponent(p.post_id)}&sort=1&sorttype=1&p=1&ps=15&plat=Web&version=100&product=Guba&deviceid=1`;
            const rJson = await httpGetJson(replyUrl);
            return parseGbapiRepliesJson(rJson, { maxItems: 14 });
          } catch {
            return [];
          }
        })
      );
      replies = replyBatches.flat();
    }

    const merged = mergeAndRankHumanDanmaku(replies, humanPosts, maxItems);
    if (merged.length > 0) return merged;
  }

  return [];
}

/** 板块本吧冷清时的天然对口补全：先用手上领涨股，再落板块龙头股 */
async function fillFromSectorStocks(barCode, { maxItems, fallbackStockCode, fallbackStockName, name }) {
  const candidates = [];
  const leadDigits = String(fallbackStockCode || '').replace(/\D/g, '');
  if (leadDigits.length === 6) {
    candidates.push({ code: leadDigits, name: fallbackStockName || '' });
  }
  const mapped = SECTOR_LEAD_STOCK_MAP[String(barCode).toLowerCase()];
  if (mapped && mapped.code !== leadDigits) {
    candidates.push({ code: mapped.code, name: mapped.name });
  }

  for (const cand of candidates) {
    const items = await fetchBarItemsDirect(cand.code, maxItems);
    if (items.length > 0) {
      return { items, barCode: cand.code, label: `${cand.name || name}股吧` };
    }
  }
  return null;
}

/**
 * 拉取指定基金、大盘指数或行业/概念板块的真人实时弹幕（周末/深夜照常拉取最新实时回复与讨论）
 */
export async function fetchCommunityDanmaku({
  kind = 'fund',
  code = '',
  id = '',
  name = '',
  fallbackFundCode = '',
  fallbackFundName = '',
  fallbackStockCode = '',
  fallbackStockName = '',
  force = false,
  maxItems = 36,
} = {}) {
  let target = resolveDanmakuTarget({
    kind,
    code,
    id,
    name,
    fallbackFundCode: '',
    fallbackFundName: '',
  });

  if (kind === 'sector' && !target?.barCode) {
    const suggested = await lookupSectorBoardViaSuggest(name);
    if (suggested?.barCode) {
      target = {
        barCode: suggested.barCode,
        sourceName: `东方财富 · ${suggested.label}`,
      };
    } else {
      target = resolveDanmakuTarget({
        kind,
        code,
        id,
        name,
        fallbackFundCode,
        fallbackFundName,
      });
    }
  }

  const leadStockDigits = String(fallbackStockCode || '').replace(/\D/g, '');
  if (kind === 'sector' && !target?.barCode && leadStockDigits.length === 6) {
    target = {
      barCode: leadStockDigits,
      sourceName: `东方财富 · ${fallbackStockName || name}股吧`,
    };
  }

  if (!target?.barCode) {
    return { ok: false, items: [], sourceName: '', barCode: '' };
  }

  const cacheKey = `${kind}:${target.barCode}`;
  const cached = danmakuCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < CACHE_TTL_MS && cached.payload?.items?.length > 0) {
    return cached.payload;
  }

  try {
    let items = await fetchBarItemsDirect(target.barCode, maxItems);
    let finalSourceName = target.sourceName;
    let finalBarCode = target.barCode;

    // ===== 核心：分层召回第二层 —— 同族标的借量（解决「很多界面变空」）=====
    // 实测单标的本吧普遍冷清（半导体 bk1036=2、AI bk0800=0、道指 513400=0、恒生科技 513180=0），
    // 不足 8 条时向同族标的（成分股/同类板块/同跟踪 ETF）借量，话题天然对口。
    if (items.length < 8) {
      const peers = getDanmakuFamilyPeers(target.barCode).slice(0, 6);
      if (peers.length > 0) {
        const peerBatches = await Promise.all(
          peers.map((p) => fetchBarItemsDirect(p, maxItems).catch(() => []))
        );
        const peerItems = peerBatches.flat();
        if (peerItems.length > 0) {
          items = items.length > 0 ? mergeAndRankHumanDanmaku(items, peerItems, maxItems) : peerItems;
          finalSourceName = `${target.sourceName} · 同族共振`;
        }
      }
    }

    // ===== 分层召回第三层 —— 宽基市场氛围兜底 =====
    // 同族整体冷清时（如电力/煤炭等资源族本身没热度），落回上证指数吧：
    // 那是全市场看盘情绪，对任何标的都是「一起看盘」的氛围而不算串台。
    if (items.length < 8 && !['zssh000001', 'zssz399001'].includes(String(target.barCode).toLowerCase())) {
      const broadItems = await fetchBarItemsDirect('zssh000001', maxItems).catch(() => []);
      if (broadItems.length > 0) {
        items = items.length > 0 ? mergeAndRankHumanDanmaku(items, broadItems, maxItems) : broadItems;
        finalSourceName = `${finalSourceName} · 大盘情绪`;
      }
    }

    // 冷门小基金吧若全是基金经理通稿、真散户回复不足 8 条，自动按基金主题补入对应行业板块吧的真散户讨论
    if (kind === 'fund' && items.length < 8 && name) {
      const themeBoard = matchSectorBoardCode(name);
      if (themeBoard?.barCode) {
        const themeItems = await fetchBarItemsDirect(themeBoard.barCode, maxItems);
        if (themeItems.length > 0) {
          items = mergeAndRankHumanDanmaku(items, themeItems, maxItems);
          if (items.length > 0 && finalSourceName) {
            finalSourceName = `${finalSourceName} · ${themeBoard.label}`;
          }
        }
      }
    }

    // 板块本吧发言太冷清（东财混入大量跨吧串帖，严格过滤后只剩 0~5 条）：
    // 自动接该板块领涨成分股 / 龙头股吧 —— 话题天然对口，实测纯度 3~14/20。
    if (kind === 'sector' && items.length < 6) {
      const stockFill = await fillFromSectorStocks(target.barCode, {
        maxItems,
        fallbackStockCode,
        fallbackStockName,
        name,
      });
      if (stockFill?.items?.length > 0) {
        items = items.length > 0 ? mergeAndRankHumanDanmaku(items, stockFill.items, maxItems) : stockFill.items;
        finalSourceName = `${target.sourceName} · ${stockFill.label}`;
        finalBarCode = stockFill.barCode;
      }
    }

    // 仍不足：用该板块热门主题基金吧兜底
    const fbDigits = String(fallbackFundCode || '').replace(/\D/g, '');
    if (kind === 'sector' && items.length < 6 && fbDigits.length === 6 && target.barCode !== `of${fbDigits}`) {
      const fbTarget = resolveDanmakuTarget({
        kind: 'fund',
        code: fbDigits,
        name: fallbackFundName || name,
      });
      if (fbTarget?.barCode) {
        const fbItems = await fetchBarItemsDirect(fbTarget.barCode, maxItems);
        if (fbItems.length > 0) {
          items = items.length > 0 ? mergeAndRankHumanDanmaku(items, fbItems, maxItems) : fbItems;
          finalSourceName = `${finalSourceName} · ${fbTarget.sourceName.replace('东方财富 · ', '')}`;
        }
      }
    }

    if (items.length > 0) {
      const payload = {
        ok: true,
        items,
        sourceName: finalSourceName,
        barCode: finalBarCode,
        fetchedAt: Date.now(),
      };
      danmakuCache.set(cacheKey, { ts: Date.now(), payload });
      saveRetainedDanmaku(cacheKey, payload);
      return payload;
    }

    const retained = cached?.payload?.items?.length > 0 ? cached.payload : loadRetainedDanmaku(cacheKey);
    if (retained) return retained;

    return {
      ok: false,
      items: [],
      sourceName: finalSourceName,
      barCode: finalBarCode,
      fetchedAt: Date.now(),
    };
  } catch {
    const retained = cached?.payload?.items?.length > 0 ? cached.payload : loadRetainedDanmaku(cacheKey);
    if (retained) return retained;
    return {
      ok: false,
      items: [],
      sourceName: target.sourceName,
      barCode: target.barCode,
      fetchedAt: Date.now(),
    };
  }
}

export function clearDanmakuCache() {
  danmakuCache.clear();
}
