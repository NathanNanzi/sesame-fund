/**
 * danmakuService — 真实基友/股友看盘弹幕只读拉取与净化服务（纯端侧零后端）
 *
 * 数据来源：东方财富公开社区（guba.eastmoney.com，按最新发帖时间排序），仅在用户手动开启弹幕开关后按需只读拉取。
 * 核心工程保障：
 * 1. 全场景覆盖：支持公募基金（of{code}）、12 只 A/港/美大盘指数、以及全量行业/概念板块（bkXXXX + 热门板块基金兜底）；
 * 2. 双模式解析：优先解析页面内嵌 SSR JSON（article_list），次选解析 HTML 列表标题；
 * 3. 长弹幕绝不半截省略：超过 56 字的超长小作文直接过滤丢弃，3–56 字以内真人发言 100% 完整保留原句不加省略号；
 * 4. 强噪音过滤与温和缓存（60s TTL）：剔除官方活动置顶、公告、引流广告，防频控且异常静默降级。
 */

import { httpGetJson, httpGetText } from './httpClient.js';

const CACHE_TTL_MS = 60 * 1000;
const RETAINED_STORAGE_KEY = 'yangji-danmaku-retained-v1';
const RETAINED_TTL_MS = 24 * 3600 * 1000;
const SECTOR_CODE_CACHE_KEY = 'yangji-em-sector-bar-map-v1';
export const MAX_DANMAKU_CHARS = 56;

const danmakuCache = new Map();
const sectorCodeMem = new Map();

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

export const INDEX_GUBA_BAR_MAP = {
  sh000001: { barCode: 'zssh000001', label: '上证指数吧' },
  sz399001: { barCode: 'zssz399001', label: '深证成指吧' },
  sz399006: { barCode: 'zssz399006', label: '创业板指吧' },
  sh000300: { barCode: 'zssh000300', label: '沪深300吧' },
  sh000688: { barCode: 'zssh000688', label: '科创50吧' },
  sh000905: { barCode: 'zssh000905', label: '中证500吧' },
  hkHSTECH: { barCode: 'of513180', label: '恒生科技讨论区' },
  hkHSI: { barCode: 'of159920', label: '恒生指数讨论区' },
  usIXIC: { barCode: 'of513100', label: '纳斯达克讨论区' },
  usNDX: { barCode: 'of513100', label: '纳指100讨论区' },
  usINX: { barCode: 'of513500', label: '标普500讨论区' },
  usDJI: { barCode: 'of513400', label: '道琼斯讨论区' },
};

/** 高频热门行业与概念板块 0ms 快查表（命中即直连，长尾板块自动查东财全量行业/概念目录） */
export const BUILTIN_SECTOR_BAR_MAP = [
  { barCode: 'bk1036', name: '半导体', aliases: ['半导体', '芯片', '集成电路', '半导体及元件', '半导体设备'] },
  { barCode: 'bk0477', name: '酿酒行业', aliases: ['酿酒', '白酒', '酒类', '食品饮料'] },
  { barCode: 'bk0475', name: '银行', aliases: ['银行', '国有大型银行', '股份制银行', '城商行'] },
  { barCode: 'bk0473', name: '证券', aliases: ['证券', '券商', '非银金融'] },
  { barCode: 'bk0474', name: '保险', aliases: ['保险'] },
  { barCode: 'bk0732', name: '贵金属', aliases: ['贵金属', '黄金', '黄金概念'] },
  { barCode: 'bk0478', name: '有色金属', aliases: ['有色金属', '工业金属', '小金属', '稀土永磁', '铜'] },
  { barCode: 'bk0800', name: '人工智能', aliases: ['人工智能', 'ai', 'aigc', '大模型', 'ai应用', '算力'] },
  { barCode: 'bk1031', name: '光伏设备', aliases: ['光伏', '光伏设备', '太阳能'] },
  { barCode: 'bk1033', name: '电池', aliases: ['电池', '锂电池', '固态电池', '储能', '新能源电池'] },
  { barCode: 'bk0428', name: '电力行业', aliases: ['电力', '绿电', '火电', '水电', '核电', '电网设备'] },
  { barCode: 'bk0448', name: '通信设备', aliases: ['通信', '通信设备', '光模块', 'cpo', '5g', '6g'] },
  { barCode: 'bk1037', name: '消费电子', aliases: ['消费电子', '苹果概念', '华为概念', '电子制造'] },
  { barCode: 'bk0737', name: '软件开发', aliases: ['软件', '软件开发', '信创', '鸿蒙', '云计算', '计算机'] },
  { barCode: 'bk0465', name: '化学制药', aliases: ['医药', '创新药', '化学制药', '生物制品', '中药', '医疗器械', '医疗服务'] },
  { barCode: 'bk0480', name: '航天航空', aliases: ['军工', '国防军工', '航天航空', '低空经济', '商业航天'] },
  { barCode: 'bk1029', name: '汽车整车', aliases: ['汽车', '新能源汽车', '汽车整车', '汽车零部件', '无人驾驶'] },
  { barCode: 'bk0464', name: '石油行业', aliases: ['石油', '油气', '石化'] },
  { barCode: 'bk0437', name: '煤炭行业', aliases: ['煤炭'] },
  { barCode: 'bk0451', name: '房地产开发', aliases: ['房地产', '地产'] },
  { barCode: 'bk0486', name: '文化传媒', aliases: ['传媒', '文化传媒', '游戏', '影视', '短剧'] },
  { barCode: 'bk1090', name: '机器人概念', aliases: ['机器人', '人形机器人', '工业母机', '自动化设备'] },
];

const NOISE_OR_AD_RE =
  /(?:瓜分好礼|囤金记|微盘好礼|社区管理规则|招募说明书|基金合同|托管协议|产品资料概要|提示性公告|更新公告|季度报告|中期报告|年度报告|清算报告|分红公告|收益分配公告|暂停大额申购|恢复大额申购|基金经理变更|开户.*佣金|加微|加我微信|vx[:：\s]|qq群|免费领|进群|老师带单|晒实盘赢|参与活动|点击领取|转发抽奖|有奖互动|【[^】]{2,12}基金[^】]{0,10}】)/i;

const BULL_SENTIMENT_RE =
  /(?:涨停|大涨|吃肉|起飞|抄底|加仓|上车|看好|牛市|红了|回暖|翻红|突破|拉升|分红|稳了|新高|冲啊|满仓|反弹|发财|给力|真香|回血|低吸)/;

const BEAR_SENTIMENT_RE =
  /(?:大跌|暴跌|清盘|套牢|亏了|绿了|割肉|跑路|垃圾|死基|踏空|跳水|砸盘|崩了|新低|回落|跌破|完蛋|离谱|坑人|太惨|腰斩|被套|劝退|装死|亏麻|清仓|吐血|又跌)/;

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

/**
 * 清洗单条社区标题为完整不截断的真实发言（3–56 字，超长长文直接过滤不截半截）
 */
export function sanitizeDanmakuText(rawText = '') {
  const s = decodeHtmlEntities(rawText)
    .replace(/<[^>]+>/g, '')
    .replace(/\$[^$]{2,28}\$/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s || s.length < 3) return '';
  // 超长小作文直接过滤，保证凡是飘上屏的弹幕 100% 完整展示，绝不半截省略号
  if (s.length > MAX_DANMAKU_CHARS) return '';
  if (NOISE_OR_AD_RE.test(s)) return '';
  if (/^[\d\s.,:/\-+—~!?？！。]+$/.test(s)) return '';
  if (/^(?:基金|打卡|签到|顶|路过|围观|早|晚安|哈哈)$/i.test(s)) return '';

  return s;
}

/**
 * 轻量情绪分类（用于极克制的 5px 圆点与微着色提示，不喧宾夺主）
 */
export function classifyDanmakuSentiment(text = '') {
  const s = String(text || '');
  const isBear = BEAR_SENTIMENT_RE.test(s);
  const isBull = BULL_SENTIMENT_RE.test(s);
  if (isBear && !isBull) return 'bear';
  if (isBull && !isBear) return 'bull';
  return 'neutral';
}

/**
 * 在内置高频表与东财全量行业/概念目录中按板块名匹配最精准的 bkXXXX 讨论吧代码
 */
export function matchSectorBoardCode(sectorName = '', catalog = []) {
  const rawName = String(sectorName || '').trim();
  if (!rawName) return null;

  // 若本身已是 BKxxxx 编码直接返回
  if (/^bk\d{4,}$/i.test(rawName)) {
    return { barCode: rawName.toLowerCase(), label: `${rawName.toUpperCase()}板块吧` };
  }

  const rawLower = rawName.toLowerCase();
  const normTarget = normalizeBoardKey(rawName);

  // 1) 优先在东财全量目录中做精确同名匹配（对全量 496 行业 + 567 概念最精准）
  const list = Array.isArray(catalog) ? catalog : [];
  for (const item of list) {
    if (!item?.code || !item?.name) continue;
    if (String(item.name).trim().toLowerCase() === rawLower) {
      return { barCode: String(item.code).toLowerCase(), label: `${item.name}吧` };
    }
  }

  // 2) 规范化去后缀精确匹配东财全量目录
  if (normTarget.length >= 2) {
    for (const item of list) {
      if (!item?.code || !item?.name) continue;
      if (normalizeBoardKey(item.name) === normTarget) {
        return { barCode: String(item.code).toLowerCase(), label: `${item.name}吧` };
      }
    }
  }

  // 3) 内置高频板块别名快查
  for (const entry of BUILTIN_SECTOR_BAR_MAP) {
    if (
      entry.name.toLowerCase() === rawLower ||
      entry.aliases.some((a) => a.toLowerCase() === rawLower || normalizeBoardKey(a) === normTarget)
    ) {
      return { barCode: entry.barCode, label: `${entry.name}吧` };
    }
  }

  // 4) 包含关系兜底匹配（如「半导体及元件」命中「半导体」，「白酒概念」命中「白酒/酿酒」）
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
 * 单次轻量联想查询（零 token、约 35ms）：按板块中文名精确查找东财 BKxxxx 代码并持久化缓存，
 * 避免批量并发拉目录触发频控。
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
 * 解析东方财富纯 JSON 社区接口（gbapi.eastmoney.com）返回数据（免网页滑块，稳定含今日/近期留存发言）
 */
export function parseGbapiDanmakuJson(json, { maxItems = 36 } = {}) {
  const list = Array.isArray(json?.re) ? json.re : [];
  if (list.length === 0) return [];

  const deduped = [];
  const seen = new Set();
  for (const item of list) {
    if (!item) continue;
    if (item.post_top_status && Number(item.post_top_status) > 0) continue;
    const text = sanitizeDanmakuText(item.post_title || '');
    if (!text) continue;
    const norm = text.replace(/[\s，。！？、,.!?…~]+/g, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push({
      id: String(item.post_id || `dm-api-${deduped.length}`),
      text,
      author: String(item.user_nickname || '').trim().slice(0, 12),
      time: String(item.post_publish_time || '').slice(5, 16),
      sentiment: classifyDanmakuSentiment(text),
    });
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

/**
 * 解析东方财富基金吧/指数吧/板块吧公开页面 HTML（作为 gbapi 异常时的降级备源）
 */
export function parseGubaDanmakuHtml(html = '', { maxItems = 36 } = {}) {
  const raw = String(html || '');
  if (!raw || /<title>\s*身份核实\s*<\/title>|em_capt\.js/i.test(raw)) return [];

  const candidates = [];

  // 路径 1：优先提取页面内嵌 SSR JSON `var article_list = {...};`（含精准发布时间与置顶标记）
  const jsonMatch = raw.match(/var\s+article_list\s*=\s*(\{[\s\S]*?\});/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      const list = Array.isArray(parsed?.re) ? parsed.re : [];
      for (const item of list) {
        if (!item) continue;
        if (item.post_top_status && Number(item.post_top_status) > 0) continue;
        const text = sanitizeDanmakuText(item.post_title || '');
        if (!text) continue;
        candidates.push({
          id: String(item.post_id || `dm-j-${candidates.length}`),
          text,
          author: String(item.user_nickname || '').trim().slice(0, 12),
          time: String(item.post_publish_time || '').slice(5, 16),
          sentiment: classifyDanmakuSentiment(text),
        });
      }
    } catch {
      // JSON 解析失败时平滑回退到 HTML 标题解析
    }
  }

  // 路径 2：HTML 列表模板（基金吧常用）
  if (candidates.length === 0) {
    const linkRe = /<a[^>]+href="\/news,[^"]+"[^>]*title="([^"]+)"/g;
    let match;
    let idx = 0;
    while ((match = linkRe.exec(raw)) !== null) {
      const text = sanitizeDanmakuText(match[1]);
      if (!text) continue;
      candidates.push({
        id: `dm-h-${idx++}`,
        text,
        author: '',
        time: '',
        sentiment: classifyDanmakuSentiment(text),
      });
    }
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

async function fetchBarItemsDirect(barCode, maxItems = 36) {
  // 主源：东财官方纯 JSON 接口 gbapi.eastmoney.com（实测免网页滑块，45-130ms，天然包含今日/近期留存发言）
  const apiUrl = `/api/gbapi/webarticlelist/api/Article/Articlelist?code=${encodeURIComponent(barCode)}&sorttype=1&pageindex=1&pagesize=48&plat=Web&version=100&product=Guba&deviceid=1&type=0`;
  try {
    const json = await httpGetJson(apiUrl);
    const items = parseGbapiDanmakuJson(json, { maxItems });
    if (items.length > 0) return items;
  } catch {
    // fallback to HTML route below
  }

  // 备源：HTML SSR 页面（若触发滑块验证则安全返回空数组）
  try {
    const html = await httpGetText(`/api/guba/list,${encodeURIComponent(barCode)},f.html`);
    return parseGubaDanmakuHtml(html, { maxItems });
  } catch {
    return [];
  }
}

/**
 * 拉取指定基金、大盘指数或行业/概念板块的实时/今日留存基友弹幕
 * - 主源走免滑块纯 JSON API（夜间休市自动返回今日及近期留存讨论）
 * - 本地 24 小时留存兜底（弱网或临时异常时自动回填留存弹幕，绝不轻易空屏）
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

  // 板块模式下若高频静态表未命中，用单次轻量联想查出精确 BKxxxx 代码并持久化缓存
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

  // 若仍无板块吧和主题基金，兜底到该板块领涨成分股股吧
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

    // 极少数冷门概念吧如果暂空，依次平滑兜底至该板块热门主题基金吧或领涨成分股股吧
    const fbDigits = String(fallbackFundCode || '').replace(/\D/g, '');
    if (kind === 'sector' && items.length === 0 && fbDigits.length === 6 && target.barCode !== `of${fbDigits}`) {
      const fbTarget = resolveDanmakuTarget({
        kind: 'fund',
        code: fbDigits,
        name: fallbackFundName || name,
      });
      if (fbTarget?.barCode) {
        const fbItems = await fetchBarItemsDirect(fbTarget.barCode, maxItems);
        if (fbItems.length > 0) {
          items = fbItems;
          finalSourceName = fbTarget.sourceName;
          finalBarCode = fbTarget.barCode;
        }
      }
    }

    if (kind === 'sector' && items.length === 0 && leadStockDigits.length === 6 && target.barCode !== leadStockDigits) {
      const stItems = await fetchBarItemsDirect(leadStockDigits, maxItems);
      if (stItems.length > 0) {
        items = stItems;
        finalSourceName = `东方财富 · ${fallbackStockName || name}股吧`;
        finalBarCode = leadStockDigits;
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

    // 在线返回空时回退至本地 24 小时今日留存弹幕，绝不轻易空白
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
