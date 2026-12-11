/**
 * danmakuService — 真实基友看盘弹幕只读拉取与净化服务（纯端侧零后端）
 *
 * 数据来源：东方财富公开社区（guba.eastmoney.com，按最新发帖时间排序），仅在用户手动开启弹幕开关后按需只读拉取。
 * 核心工程保障：
 * 1. 双模式解析：优先解析页面内嵌 SSR JSON（article_list），次选解析 HTML 列表标题；
 * 2. 强噪音过滤：剔除官方活动置顶、招募说明书/合同公告、引流广告与过短/占位符文本；
 * 3. 12 只核心大盘指数全覆盖：A 股直连对应指数吧，港美股映射到国内最活跃对标 ETF 讨论吧；
 * 4. 温和缓存（60s TTL）与静默降级：防触发频控，源站不可用时绝不报错打断看盘。
 */

import { httpGetText } from './httpClient.js';

const CACHE_TTL_MS = 60 * 1000;
const danmakuCache = new Map();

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

/**
 * 清洗单条社区标题为适合弹幕飘屏的短平快真实发言（4–32 字）
 */
export function sanitizeDanmakuText(rawText = '') {
  let s = decodeHtmlEntities(rawText)
    .replace(/<[^>]+>/g, '')
    .replace(/\$[^$]{2,28}\$/g, '') // 去除 $某ETF(SH513180)$ 纯代码占位标签
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s || s.length < 3) return '';
  if (NOISE_OR_AD_RE.test(s)) return '';
  // 过滤纯数字/纯日期/纯符号（如 "12.11"、"12.11操作" 等过短无信息串）
  if (/^[\d\s.,:/\-+—~!?？！。]+$/.test(s)) return '';
  // 过滤仅 2-3 字的无意义单词如 "基金"、"打卡"
  if (/^(?:基金|打卡|签到|顶|路过|围观|早|晚安|哈哈)$/i.test(s)) return '';

  if (s.length > 32) {
    s = `${s.slice(0, 31).trim()}…`;
  }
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
 * 将基金代码或大盘指数对象解析为东方财富公开社区对应的吧标识
 */
export function resolveDanmakuTarget({ kind = 'fund', code = '', id = '', name = '' } = {}) {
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
 * 解析东方财富基金吧/指数吧公开页面 HTML（兼容 SSR JSON 与纯 HTML 两种模板）
 */
export function parseGubaDanmakuHtml(html = '', { maxItems = 36 } = {}) {
  const raw = String(html || '');
  if (!raw) return [];

  const candidates = [];

  // 路径 1：优先提取页面内嵌 SSR JSON `var article_list = {...};`（含精准发布时间与置顶标记）
  const jsonMatch = raw.match(/var\s+article_list\s*=\s*(\{[\s\S]*?\});/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      const list = Array.isArray(parsed?.re) ? parsed.re : [];
      for (const item of list) {
        if (!item) continue;
        // 跳过官方置顶/活动帖
        if (item.post_top_status && Number(item.post_top_status) > 0) continue;
        const text = sanitizeDanmakuText(item.post_title || '');
        if (!text) continue;
        candidates.push({
          id: String(item.post_id || `dm-j-${candidates.length}`),
          text,
          author: String(item.user_nickname || '').trim().slice(0, 12),
          time: String(item.post_publish_time || '').slice(5, 16), // MM-DD HH:mm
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

  // 标准化去重（防同一水帖/同义复读刷屏）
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

/**
 * 拉取指定基金或大盘指数的实时基友弹幕列表（带 60 秒内存缓存与异常静默降级）
 */
export async function fetchCommunityDanmaku({
  kind = 'fund',
  code = '',
  id = '',
  name = '',
  force = false,
  maxItems = 36,
} = {}) {
  const target = resolveDanmakuTarget({ kind, code, id, name });
  if (!target?.barCode) {
    return { ok: false, items: [], sourceName: '', barCode: '' };
  }

  const cacheKey = `${kind}:${target.barCode}`;
  const cached = danmakuCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.payload;
  }

  try {
    const html = await httpGetText(`/api/guba/list,${target.barCode},f.html`);
    const items = parseGubaDanmakuHtml(html, { maxItems });
    const payload = {
      ok: items.length > 0,
      items,
      sourceName: target.sourceName,
      barCode: target.barCode,
      fetchedAt: Date.now(),
    };
    danmakuCache.set(cacheKey, { ts: Date.now(), payload });
    return payload;
  } catch {
    if (cached?.payload) return cached.payload;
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
