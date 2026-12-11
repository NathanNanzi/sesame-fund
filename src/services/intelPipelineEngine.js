/**
 * intelPipelineEngine — 持仓敏感图谱（Exposure Graph）+ 两级去重过滤漏斗 + 盘面 Priced-In 交叉验证
 *
 * 设计原则（做深不做大）：
 *  1. Exposure-First Routing：先由用户真实持仓 + 前十大重仓股构建反向实体图谱，只有打中图谱且权重达标的事件才放行。
 *  2. Cross-Source Dedup：2-gram 中文指纹 Jaccard 相似度去重（≥ 0.52 视为同事件），同事件只保留最高一手源（法定公告 > 电报 > 宏观）。
 *  3. Priced-In Cross-Check：将新闻情绪与重仓股/基金当前实时涨跌幅比对，识破“利好兑现不涨/已计价”陷阱。
 *  4. Budgeted 2B Persona Briefing：按用户设定的每日 Token 预算（默认 2 次/天）与所选人设，极省 Token 润色私人投研纸条；
 *     未配 Key 或预算用尽时无缝降级至 0 Token 确定性人设简报。
 */

import { calcAvgHoldingDays, calcPosition } from '../utils/tradeEngine.js';
import { getPersonaById } from '../config/advisorPersonas.js';
import { isValidLiveEstimation } from '../utils/marketHours.js';

export const SECTOR_TAXONOMY = [
  {
    key: '半导体/芯片',
    fundRe: /半导体|芯片|集成电路|科创芯片|电子|算力|人工智能|AI/i,
    newsRe: /半导体|芯片|光刻机|国产算力|GPU|晶圆|英伟达|费城半导体|存储芯片|中芯|海光|寒武纪/i,
  },
  {
    key: '白酒/消费',
    fundRe: /白酒|消费|食品饮料|酒ETF/i,
    newsRe: /白酒|茅台|五粮液|泸州老窖|批价|消费刺激|社零/i,
  },
  {
    key: '电力/电网',
    fundRe: /电力|电网|绿电|能源|公用事业|特高压/i,
    newsRe: /电网|特高压|电力|绿电|火电|核电|电价|国家电网/i,
  },
  {
    key: '黄金/贵金属',
    fundRe: /黄金|上海金|贵金属|金ETF|有色/i,
    newsRe: /黄金|现货黄金|COMEX黄金|金价|央行购金|贵金属/i,
  },
  {
    key: '红利/高股息',
    fundRe: /红利|低波|高股息|价值/i,
    newsRe: /红利|高股息|分红新规|央企分红|国企分红/i,
  },
  {
    key: '美股科技/半导体',
    fundRe: /纳斯达克|纳指|标普|美股|QDII|全球科技/i,
    newsRe: /纳斯达克|纳指|美联储|标普500|降息|美债收益率|费城半导体/i,
  },
  {
    key: '港股/中概',
    fundRe: /恒生|港股|中概|恒科|香港/i,
    newsRe: /恒生指数|恒生科技|港股|南向资金|中概股/i,
  },
  {
    key: '医药/医疗',
    fundRe: /医药|医疗|创新药|生物|中药/i,
    newsRe: /创新药|集采|医保谈判|医药|FDA|临床试验/i,
  },
  {
    key: '新能源/光伏',
    fundRe: /新能源|光伏|锂电|储能|电池|汽车/i,
    newsRe: /光伏|锂电|碳酸锂|储能|新能源车|多晶硅/i,
  },
  {
    key: '债券/固收',
    fundRe: /债|纯债|短债|利率债|信用债|同业存单/i,
    newsRe: /国债收益率|降准|LPR|MLF|债市|央行买债|特别国债/i,
  },
];

const POSITIVE_NEWS_RE =
  /预增|扭亏|大增|超预期|增持|回购|中标|重大合同|获批|降息|降准|分红|利好|突破|新高|大涨|恢复.*申购|宽松|刺激政策|特别国债/;
const NEGATIVE_NEWS_RE =
  /预减|预亏|大跌|暴跌|减持|立案|处罚|问询函|监管函|停牌|清盘|终止.*合同|离任|暂停.*申购|限购|限制大额|违约|下调|关税|制裁|利空|估值调整|加息|缩表|通胀反弹|滞胀|鹰派/;

/**
 * P0 重大宏观事件分类器（央行议息/加息/降息/CPI/非农/重大政策）
 * - 命中 P0 的系统性宏观事件突破持仓板块硬绑定、突破普通日配额直推、支持破夜间静默
 */
const P0_MACRO_RULES = [
  {
    id: 'fed_rate_decision',
    category: '美联储利率决议',
    re: /(美联储|FOMC|联邦公开市场委员会|鲍威尔).{0,24}(加息|降息|利率决议|维持.{0,8}利率|基准利率|点阵图|缩表|量化紧缩|货币政策)|((美国|联邦基金).{0,10}(加息|降息|利率决议|基点))/i,
  },
  {
    id: 'us_inflation_jobs',
    category: '美国核心宏观数据',
    re: /(美国|美).{0,12}(CPI|核心CPI|PCE|核心PCE|非农就业|非农数据|失业率|GDP).{0,20}(超预期|低于预期|高于预期|公布|同比|环比|意外|飙升|大降|爆表)/i,
  },
  {
    id: 'pboc_monetary',
    category: '中国央行货币政策',
    re: /(中国央行|人民银行|央行).{0,20}(降准|降息|下调.*利率|上调.*利率|LPR|MLF|逆回购利率|存款准备金率|互换便利|创设.*工具)/i,
  },
  {
    id: 'china_top_policy',
    category: '重磅宏观政策',
    re: /(中央政治局会议|国务院常务会议|国常会|中央经济工作会议|财政部.*发布会|证监会.*重大|一揽子增量政策|超长期特别国债|平准基金)/i,
  },
  {
    id: 'global_systemic_shock',
    category: '全球系统性风险/关税',
    re: /(美国.*对华.*加征.*关税|全面关税|贸易战升级|主权债务违约|银行倒闭|熔断|紧急降息|紧急加息|日本央行.*加息|欧洲央行.*(加息|降息|利率决议))/i,
  },
];

const P0_MACRO_STRONG_EXCLUDE_RE =
  /机构观点|分析师预计|市场猜测|早盘前瞻|日历预告|本周关注|明日将|今晚将|本周将|下周将|下周.{0,6}(?:降息|加息|降准|公布|召开)|即将公布|即将召开|问卷调查|调查显示|小作文|传闻|网传|大V|微博.*称|预计.*维持|预测.*录得|是否会|会不会|能否.*召开|或将.*加息|或将.*降息|或将.*降准/i;

/**
 * 谣言/辟谣/日历预告硬排除（扫描标题与摘要全文）
 */
const P0_RUMOR_OR_PREVIEW_RE =
  /(?:小作文|传闻|网传|谣言|辟谣|假消息|市场猜测|机构观点|日历预告|明日将|今晚将|下周将|即将公布|即将召开)/i;

/**
 * 投行/券商/商业银行/分析师/外媒/消息人士发言体拦截：
 * - 杜绝「美银：等到美联储恐慌性转向降息」「富国银行：…」「东方财富证券：…」「知情人士透露：…」「外媒称…」「路透：消息人士透露…」等非官方直发口水/传闻误升为 P0
 * - 商业银行通配使用负向后顾，避免误伤「人民银行/中国人民银行/中央银行/日本银行/英格兰银行」等真央行
 */
const P0_COMMENTARY_SPEAKER_RE =
  /(?:(?:美银|美国银行|富国银行|花旗银行?|高盛|摩根大通|摩根士丹利|大摩|小摩|瑞银|德银|德意志银行|野村|巴克莱|汇丰|渣打|法兴|法巴|瑞穗|贝莱德|桥水|富达|先锋领航|中金|中信建投|中信|华泰|国泰君安|海通|广发|招商|兴业|天风|东吴|方正|国盛|民生|平安|银河|申万宏源|东方财富|光大|国信|长江|华创|浙商|安信|国投|国金|东兴|开源|华福|财通|西部|东北|华西|华安|中原|信达|中泰|中银|华鑫|国海|东海|国元|西南|财信|首创|万联|[\u4e00-\u9fa5]{1,8}(?:证券|期货|资管|投行|私募|基金公司|研究院|研究所)|[\u4e00-\u9fa5]{1,5}(?<!人民|中央|日本|英格兰|储备)银行|投行|券商|策略师|分析师|经济学家|首席|研究员|交易员|基金经理|业内人士|市场人士|专家|学者|评论员|机构)(?:策略师|分析师|经济学家|首席(?:经济学家|策略师)?|研报|研究|团队|宏观|固收)?|据?(?:外媒|美媒|英媒|日媒|韩媒|港媒|台媒|媒体|路透社?|彭博社?|华尔街日报|金融时报|知情人士|消息人士|相关人士|匿名人士|匿名官员|接近[\u4e00-\u9fa5]{1,6}人士))\s*(?:[：:]|称|表示|认为|预计|预测|建议|指出|警告|展望|点评|快评|观点|研报|报告|押注|预期|强调|重申|透露|报道|援引|披露|获悉|消息)/i;

/**
 * 假设条件/观点评论/概率押注/未落地草案句式拦截
 */
const P0_TITLE_HYPOTHETICAL_RE =
  /(?:等到|一旦|如果|假如|若是|才算|才是.*时机|将是.*时机|买入.*时机|抄底.*时机|恐慌性转向|市场押注|定价.*(?:降息|加息)|概率.*(?:升至|降至|达到)|料将|有望|落地在即|方案已起草|正在起草|计划起草|拟起草|考虑.*(?:加征|降息|加息|降准)|可能.*(?:加息|降息|降准|转向)|或将.*(?:加息|降息|降准|转向)|应该.*(?:加息|降息)|建议.*(?:买入|加仓|配置|逢低)|前瞻|预览|看点|怎么看|如何影响)/i;

/**
 * 已落地官方事实门控：必须出现明确落地动作或已公布数据结果，而非泛谈观点
 */
const P0_REALIZED_FACT_RE =
  /(?:宣布|决定|公布|正式|落地|实施|维持.*(?:不变|利率)|下调|上调|加息\s*\d|降息\s*\d|降准\s*\d|录得|同比|环比|超预期|低于预期|高于预期|召开|部署|出台|印发|加征.*关税|触发熔断|宣布倒闭|申请破产|意外爆冷|意外飙升)/i;

export function classifyMacroSeverity(title = '', rawSnippet = '') {
  const cleanTitle = String(title || '').trim();
  const cleanSnippet = String(rawSnippet || '').trim();
  const txt = `${cleanTitle} ${cleanSnippet}`.trim();
  if (!txt) return { severity: 'P2', macroCategory: '', isP0Macro: false };

  // 1) 标题硬排除门控：标题主语为投行/券商/外媒/消息人士发言，或为观点/假设/未落地草案/传闻/疑问句时直接降级
  if (
    cleanTitle &&
    (P0_MACRO_STRONG_EXCLUDE_RE.test(cleanTitle) ||
      P0_COMMENTARY_SPEAKER_RE.test(cleanTitle) ||
      P0_TITLE_HYPOTHETICAL_RE.test(cleanTitle) ||
      P0_RUMOR_OR_PREVIEW_RE.test(cleanTitle) ||
      /[?？]\s*$/.test(cleanTitle))
  ) {
    return { severity: 'P2', macroCategory: '', isP0Macro: false };
  }

  // 2) 全文谣言/辟谣/预告门控：摘要明确为传闻、小作文、辟谣或未来预告时直接降级
  if (P0_RUMOR_OR_PREVIEW_RE.test(cleanSnippet)) {
    return { severity: 'P2', macroCategory: '', isP0Macro: false };
  }

  // 3) 拆离正文附带的机构点评/评论句，避免真官方落地事件被正文末尾“高盛分析师称/中金研报指出/市场人士表示”误杀
  const factualSnippet = cleanSnippet
    .split(/[。！？!?\n；;]+/)
    .map((seg) => seg.trim())
    .filter(
      (seg) =>
        seg &&
        !P0_COMMENTARY_SPEAKER_RE.test(seg) &&
        !P0_MACRO_STRONG_EXCLUDE_RE.test(seg) &&
        !P0_TITLE_HYPOTHETICAL_RE.test(seg)
    )
    .join(' ');

  const factualText = `${cleanTitle} ${factualSnippet}`.trim();
  if (!factualText) return { severity: 'P2', macroCategory: '', isP0Macro: false };

  // 4) 已落地事实门控：没有已公布/已宣布/已实施等硬事实动词时，一律不判 P0
  if (!P0_REALIZED_FACT_RE.test(factualText)) {
    return { severity: 'P2', macroCategory: '', isP0Macro: false };
  }

  for (const rule of P0_MACRO_RULES) {
    if (rule.re.test(factualText)) {
      return {
        severity: 'P0',
        macroRuleId: rule.id,
        macroCategory: rule.category,
        isP0Macro: true,
      };
    }
  }
  return { severity: 'P2', macroCategory: '', isP0Macro: false };
}

const PRIMARY_LEVEL_RANK = { statutory: 3, wire: 2, macro: 1 };

/**
 * 第一步：从用户真实持仓 + 前十大重仓股构建「个人敏感暴露图谱」
 */
export function buildPortfolioExposureGraph({
  funds = [],
  transactions = [],
  accounts = [],
  holdingsByFund = {},
  estimations = {},
  now = new Date(),
} = {}) {
  const fundMap = new Map(funds.map((f) => [f.code, f]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const confirmedTxs = (transactions || []).filter((tx) => tx.status === 'confirmed');

  const byFund = new Map();
  for (const tx of confirmedTxs) {
    if (!tx.fundCode) continue;
    if (!byFund.has(tx.fundCode)) byFund.set(tx.fundCode, []);
    byFund.get(tx.fundCode).push(tx);
  }

  const heldFunds = [];
  let totalAsset = 0;

  for (const [code, txs] of byFund.entries()) {
    const f = fundMap.get(code) || {
      code,
      name: txs[0]?.fundName || code,
      nav: txs[0]?.nav || 1,
      dailyChange: 0,
      type: '',
    };
    const nav = Number(f.nav) > 0 ? Number(f.nav) : 1;
    const pos = calcPosition(txs, nav);
    if (!(pos.totalShares > 0.01)) continue;

    const est = estimations[code];
    const hasEst = isValidLiveEstimation(est, f.navDate || '', now);
    const liveNav = hasEst && est.estNav > 0 ? est.estNav : nav;
    const liveChangePct = hasEst ? est.estChangePercent : Number(f.dailyChange) || 0;
    const currentValue = pos.totalShares * liveNav;
    const accIds = Array.from(new Set(txs.map((t) => t.accountId || 'alipay')));
    const hasRealAccount = accIds.some((id) => accountMap.get(id)?.role === 'real');
    const avgDays = calcAvgHoldingDays(txs.filter((t) => t.type === 'buy'), now);

    totalAsset += currentValue;
    heldFunds.push({
      code,
      name: f.name || code,
      type: f.type || '',
      currentValue,
      weightPct: 0,
      liveChangePct,
      hasRealAccount,
      avgDays,
      topStocks: Array.isArray(holdingsByFund[code]?.items)
        ? holdingsByFund[code].items
        : Array.isArray(holdingsByFund[code])
          ? holdingsByFund[code]
          : [],
    });
  }

  const byFundCode = new Map();
  const byStockCode = new Map();
  const byStockName = new Map();
  const bySector = new Map();

  for (const h of heldFunds) {
    h.weightPct = totalAsset > 0 ? Number(((h.currentValue / totalAsset) * 100).toFixed(2)) : 0;
    byFundCode.set(h.code, h);

    // 建立重仓股反向暴露索引（跨基金合并隐含仓位权重）
    for (const st of h.topStocks) {
      const sCode = String(st?.code || '').trim();
      const sName = String(st?.name || '').trim();
      const ratio = Number(st?.ratio) || 0;
      if (!sCode && !sName) continue;
      const effectivePct = (h.weightPct * ratio) / 100;
      const key = /^\d{6}$/.test(sCode) ? sCode : sName;
      const prev = byStockCode.get(key) || {
        code: sCode,
        name: sName,
        totalEffectivePct: 0,
        hasRealAccount: false,
        funds: [],
      };
      prev.totalEffectivePct = Number((prev.totalEffectivePct + effectivePct).toFixed(2));
      prev.hasRealAccount = prev.hasRealAccount || h.hasRealAccount;
      prev.funds.push({
        code: h.code,
        name: h.name,
        weightPct: h.weightPct,
        stockRatio: ratio,
        avgDays: h.avgDays,
        hasRealAccount: h.hasRealAccount,
        liveChangePct: h.liveChangePct,
      });
      byStockCode.set(key, prev);
      if (sName.length >= 2) {
        byStockName.set(sName, key);
      }
    }

    // 建立板块/主题索引
    const text = `${h.name} ${h.type}`;
    for (const tax of SECTOR_TAXONOMY) {
      if (tax.fundRe.test(text)) {
        const prev = bySector.get(tax.key) || {
          key: tax.key,
          totalWeightPct: 0,
          hasRealAccount: false,
          funds: [],
        };
        prev.totalWeightPct = Number((prev.totalWeightPct + h.weightPct).toFixed(2));
        prev.hasRealAccount = prev.hasRealAccount || h.hasRealAccount;
        prev.funds.push(h);
        bySector.set(tax.key, prev);
      }
    }
  }

  return {
    totalAsset,
    heldFunds: heldFunds.sort((a, b) => b.weightPct - a.weightPct),
    byFundCode,
    byStockCode,
    byStockName,
    bySector,
    allStockCodes: Array.from(byStockCode.keys()).filter((k) => /^[036]\d{5}$/.test(k)),
    allFundCodes: heldFunds.map((h) => h.code),
  };
}

/**
 * 标题 2-gram 中文指纹提取 + Jaccard 相似度（跨源精确去重）
 */
function buildBigrams(text = '') {
  const clean = String(text)
    .replace(/【[^】]*】/g, (m) => m.slice(1, -1))
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
    .toLowerCase();
  const set = new Set();
  if (clean.length <= 2) {
    if (clean) set.add(clean);
    return set;
  }
  for (let i = 0; i < clean.length - 1; i++) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

export function titleJaccardSimilarity(a, b) {
  const sa = buildBigrams(a);
  const sb = buildBigrams(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const tok of sa) {
    if (sb.has(tok)) inter++;
  }
  return inter / (sa.size + sb.size - inter);
}

/**
 * 第二步：跨源指纹去重（同事件 8 家媒体转载只留最高一手源 1 条）
 */
export function deduplicateIntelEvents(rawEvents = [], simThreshold = 0.5) {
  // 先按一手源优先级降序、时间降序排序，保证法定公告恒压倒二手电报
  const sorted = [...rawEvents].sort((a, b) => {
    const rankDiff = (PRIMARY_LEVEL_RANK[b.primaryLevel] || 0) - (PRIMARY_LEVEL_RANK[a.primaryLevel] || 0);
    if (rankDiff !== 0) return rankDiff;
    return (b.publishedMs || 0) - (a.publishedMs || 0);
  });

  const kept = [];
  for (const ev of sorted) {
    const isDup = kept.some((k) => {
      if (k.id === ev.id) return true;
      // 同一股票 + 同类公告 24 小时内去重
      if (
        ev.linkedStockCodes?.length > 0 &&
        k.linkedStockCodes?.length > 0 &&
        ev.linkedStockCodes[0] === k.linkedStockCodes[0] &&
        ev.noticeCategory === k.noticeCategory &&
        Math.abs((ev.publishedMs || 0) - (k.publishedMs || 0)) < 24 * 3600 * 1000
      ) {
        return true;
      }
      // 标题 2-gram 指纹相似度超过阈值
      if (titleJaccardSimilarity(ev.title, k.title) >= simThreshold) {
        return true;
      }
      return false;
    });
    if (!isDup) kept.push(ev);
  }
  return kept;
}

/**
 * 第三步：盘面 Priced-In 交叉验证（把新闻情绪与对应标的此刻涨跌幅对齐）
 */
export function computePricedInVerdict(event, matchedFunds = [], matchedStocks = [], priceMap = {}) {
  const txt = `${event.title || ''} ${event.rawSnippet || ''}`;
  const isNeg = NEGATIVE_NEWS_RE.test(txt);
  const isPos = POSITIVE_NEWS_RE.test(txt) && !isNeg;
  const sentiment = isNeg ? 'negative' : isPos ? 'positive' : 'neutral';

  // 优先取命中重仓股的实时涨跌；其次取跨市场宏观涨跌；最后取命中基金的盘中估值涨跌
  let refName = '';
  let refPct = null;

  if (typeof event.macroChangePct === 'number') {
    refName = event.title.split(/[大涨大跌]/)[0] || '先导指标';
    refPct = event.macroChangePct;
  } else if (matchedStocks.length > 0) {
    const st = matchedStocks[0];
    const q = priceMap[st.code];
    if (q && typeof q.changePct === 'number') {
      refName = st.name || q.name || st.code;
      refPct = q.changePct;
    }
  }
  if (refPct === null && matchedFunds.length > 0) {
    refName = matchedFunds[0].name;
    refPct = matchedFunds[0].liveChangePct;
  }

  if (refPct === null || !Number.isFinite(refPct)) {
    return {
      sentiment,
      refName: refName || '相关标的',
      refPct: null,
      status: 'unpriced',
      label: '等待盘面定价',
      detail: '当前非盘中或暂无实时行情',
    };
  }

  const pctText = `${refName} ${refPct >= 0 ? '+' : ''}${refPct.toFixed(2)}%`;

  if (sentiment === 'positive' && refPct <= -0.8) {
    return {
      sentiment,
      refName,
      refPct,
      status: 'divergent_weak',
      label: '利好不涨 · 谨防兑现',
      detail: `${pctText}，市场对利好反应偏冷`,
    };
  }
  if (sentiment === 'positive' && refPct >= 2.5) {
    return {
      sentiment,
      refName,
      refPct,
      status: 'already_priced',
      label: '利好已快速计价',
      detail: `${pctText}，切忌情绪追高`,
    };
  }
  if (sentiment === 'negative' && refPct >= 0.8) {
    return {
      sentiment,
      refName,
      refPct,
      status: 'divergent_strong',
      label: '利空抗跌 · 先观察',
      detail: `${pctText}，盘面承接较强`,
    };
  }
  if (sentiment === 'negative' && refPct <= -1.8) {
    return {
      sentiment,
      refName,
      refPct,
      status: 'pricing_risk',
      label: '盘面正在计价利空',
      detail: `${pctText}，严控仓位与7天费率`,
    };
  }
  return {
    sentiment,
    refName,
    refPct,
    status: 'normal',
    label: '盘面平稳定价中',
    detail: pctText,
  };
}

/**
 * 第四步：两级过滤漏斗与打分排序（核心：高噪音拦截率 + 100% 重大法定公告召回）
 */
export function filterAndRankIntelEvents({
  events = [],
  exposureGraph,
  priceMap = {},
  seenEventIds = [],
  nowMs = Date.now(),
  minImpactScore = 62,
  maxItems = 2,
} = {}) {
  if (!exposureGraph || exposureGraph.heldFunds.length === 0) {
    return { accepted: [], rejectedCount: events.length, totalRaw: events.length, dedupCount: 0 };
  }

  const seenSet = new Set(seenEventIds || []);
  const deduped = deduplicateIntelEvents(events);
  const scored = [];

  for (const ev of deduped) {
    if (seenSet.has(ev.id)) continue;

    // 时效性硬门控：法定公告 72h 内有效，实时电报/宏观 18h 内有效
    const ageHours = Math.max(0, (nowMs - (ev.publishedMs || nowMs)) / 3600000);
    const maxAgeHours = ev.primaryLevel === 'statutory' ? 72 : 18;
    if (ageHours > maxAgeHours) continue;

    const matchedFundMap = new Map();
    const matchedStocks = [];
    let matchType = 'none';
    let baseScore = 0;
    let exposureWeight = 0;
    let hasReal = false;

    // 0) P0 重大宏观事件判定（央行议息/加息/降息/CPI/非农/重磅政策）
    //    解除持仓板块 ≥20% 硬绑定：系统性宏观事件影响全市场，自动关联主力持仓并直通放行
    const textForMatch = `${ev.title || ''} ${ev.rawSnippet || ''}`;
    const macroClass =
      ev.primaryLevel === 'wire' || ev.primaryLevel === 'macro'
        ? classifyMacroSeverity(ev.title, ev.rawSnippet)
        : { severity: 'P2', macroCategory: '', isP0Macro: false };

    if (macroClass.isP0Macro) {
      // 优先关联与该宏观强相关的板块基金，若无则自动关联前 3 大主力持仓（实盘优先）
      for (const tax of SECTOR_TAXONOMY) {
        const sec = exposureGraph.bySector.get(tax.key);
        if (sec && tax.newsRe.test(textForMatch)) {
          for (const f of sec.funds) matchedFundMap.set(f.code, f);
          hasReal = hasReal || sec.hasRealAccount;
          exposureWeight += sec.totalWeightPct;
        }
      }
      if (matchedFundMap.size === 0) {
        const topHeld = exposureGraph.heldFunds.slice(0, 3);
        for (const f of topHeld) {
          matchedFundMap.set(f.code, f);
          hasReal = hasReal || f.hasRealAccount;
          exposureWeight += f.weightPct;
        }
      }
      matchType = 'macro_p0';
      baseScore = Math.max(baseScore, 88);
    }

    // 1) 基金本体法定公告精确命中（最高优先级，必召回！）
    for (const fc of ev.linkedFundCodes || []) {
      const fExp = exposureGraph.byFundCode.get(fc);
      if (fExp) {
        matchedFundMap.set(fExp.code, fExp);
        hasReal = hasReal || fExp.hasRealAccount;
        exposureWeight += fExp.weightPct;
        matchType = 'fund_statutory';
        baseScore = Math.max(baseScore, ev.isCriticalStatutory ? 66 : 44);
      }
    }

    // 2) 重仓股代码或名称精确命中
    const candidateStockKeys = new Set(ev.linkedStockCodes || []);
    for (const [sName, sKey] of exposureGraph.byStockName.entries()) {
      if (sName.length >= 2 && textForMatch.includes(sName)) {
        candidateStockKeys.add(sKey);
      }
    }

    for (const sKey of candidateStockKeys) {
      const stExp = exposureGraph.byStockCode.get(sKey);
      if (!stExp) continue;
      matchedStocks.push(stExp);
      hasReal = hasReal || stExp.hasRealAccount;
      exposureWeight += stExp.totalEffectivePct;
      for (const fRef of stExp.funds) {
        const fFull = exposureGraph.byFundCode.get(fRef.code) || fRef;
        matchedFundMap.set(fFull.code, fFull);
      }
      if (ev.primaryLevel === 'statutory') {
        matchType = matchType === 'none' ? 'stock_statutory' : matchType;
        baseScore = Math.max(baseScore, ev.isCriticalStatutory ? 58 : 36);
      } else {
        matchType = matchType === 'none' ? 'stock_wire' : matchType;
        baseScore = Math.max(baseScore, 42);
      }
    }

    // 3) 跨市场先导宏观异动命中（如纳指/恒生/黄金大涨大跌 ≥ 2.2%）
    if (ev.primaryLevel === 'macro' && ev.macroSectorTag) {
      const sec = exposureGraph.bySector.get(ev.macroSectorTag);
      if (sec && sec.totalWeightPct >= 5) {
        for (const f of sec.funds) matchedFundMap.set(f.code, f);
        hasReal = hasReal || sec.hasRealAccount;
        exposureWeight += sec.totalWeightPct;
        matchType = 'macro_shock';
        baseScore = Math.max(baseScore, 44 + Math.min(18, Math.abs(ev.macroChangePct || 0) * 4));
      }
    }

    // 4) 板块主题快讯命中（仅在强仓位 ≥ 20% 且明显事件驱动关键词时才放行，严防噪音！）
    if (matchedFundMap.size === 0 && ev.primaryLevel === 'wire') {
      const hasStrongCatalyst =
        POSITIVE_NEWS_RE.test(textForMatch) || NEGATIVE_NEWS_RE.test(textForMatch);
      if (hasStrongCatalyst) {
        for (const tax of SECTOR_TAXONOMY) {
          const sec = exposureGraph.bySector.get(tax.key);
          if (!sec || sec.totalWeightPct < 20) continue;
          if (tax.newsRe.test(textForMatch)) {
            for (const f of sec.funds) matchedFundMap.set(f.code, f);
            hasReal = hasReal || sec.hasRealAccount;
            exposureWeight += sec.totalWeightPct;
            matchType = 'sector_wire';
            baseScore = Math.max(baseScore, 28);
            break;
          }
        }
      }
    }

    if (matchedFundMap.size === 0 || baseScore === 0) continue;

    const matchedFunds = Array.from(matchedFundMap.values()).sort((a, b) => b.weightPct - a.weightPct);
    const expBoost =
      matchType.startsWith('stock_')
        ? Math.min(26, exposureWeight * 4.8)
        : Math.min(24, exposureWeight * 0.55);
    const realMultiplier = hasReal ? 1.15 : 1.0;
    const impactScore = Math.min(99, Math.round((baseScore + expBoost) * realMultiplier));

    // 硬门控：P0 重大宏观事件 & 重磅公募法定公告必过闸；其余必须跨过 minImpactScore
    const isP0Macro = Boolean(macroClass.isP0Macro);
    const mustRecall = isP0Macro || (matchType === 'fund_statutory' && ev.isCriticalStatutory);
    if (!mustRecall && impactScore < minImpactScore) continue;

    const severity = isP0Macro || (ev.primaryLevel === 'statutory' && ev.isCriticalStatutory)
      ? 'P0'
      : 'P1';

    const pricedIn = computePricedInVerdict(ev, matchedFunds, matchedStocks, priceMap);
    const minDays = Math.min(...matchedFunds.map((f) => f.avgDays ?? 999));

    let actionHint = '当前无需冲动操作，按既定策略观察即可';
    if (isP0Macro) {
      actionHint = 'P0 重大宏观事件将重塑全球流动性与风险偏好，留意下一交易日开盘定价与 15:00 前仓位再平衡';
    } else if (matchType === 'fund_statutory' && /限购|暂停/.test(ev.title)) {
      actionHint = '确认定投计划是否受限购影响，必要时调整金额或备选标的';
    } else if (matchType === 'fund_statutory' && /基金经理|离任/.test(ev.title)) {
      actionHint = '建议检查新任基金经理历史业绩，再评估是否需要分批换仓';
    } else if (pricedIn.status === 'divergent_weak' || pricedIn.status === 'already_priced') {
      actionHint = '利好已在价格中消化或承接偏弱，今天切忌追高，按兵不动更稳妥';
    } else if (pricedIn.status === 'pricing_risk') {
      actionHint =
        minDays < 7
          ? `当前持仓未满 7 天（仅 ${minDays} 天，赎回将扣 1.5% 罚金），先观察仓位切勿恐慌割肉`
          : '盘面正在计价利空，15:00 前可评估是否按止损/风控纪律分批降仓';
    } else if (ev.primaryLevel === 'macro') {
      actionHint = '留意下一交易日开盘与 15:00 前净值估算变动，提前决定加减仓节奏';
    }

    scored.push({
      ...ev,
      matchType,
      matchedFunds: matchedFunds.map((f) => ({
        code: f.code,
        name: f.name,
        weightPct: f.weightPct,
        avgDays: f.avgDays,
        hasRealAccount: f.hasRealAccount,
      })),
      matchedStocks: matchedStocks.map((s) => ({
        code: s.code,
        name: s.name,
        totalEffectivePct: s.totalEffectivePct,
      })),
      hasRealAccount: hasReal,
      impactScore: isP0Macro ? Math.max(92, impactScore) : impactScore,
      severity,
      isP0Macro,
      macroCategory: macroClass.macroCategory || '',
      noticeCategory: isP0Macro ? `P0 重大宏观 · ${macroClass.macroCategory}` : ev.noticeCategory,
      // 硬底线：P0 仅用于队列内高优排位，绝不突破每日总上限、新闻子配额或夜间免打扰
      bypassQuota: false,
      bypassQuietHours: false,
      pricedIn,
      actionHint,
      // 3B：重磅法定公告 + P0 重大宏观事件在周末/非交易日允许提示（仍严守日上限与夜间免打扰）
      allowOffHoursNotify: isP0Macro || (ev.primaryLevel === 'statutory' && Boolean(ev.isCriticalStatutory)),
    });
  }

  scored.sort((a, b) => {
    const sevRank = (x) => (x.severity === 'P0' ? 2 : 1);
    const sd = sevRank(b) - sevRank(a);
    if (sd !== 0) return sd;
    return b.impactScore - a.impactScore;
  });
  // P0 排在最前优先消费配额，但严格遵守 maxItems 截断，绝不再无限越界
  const safeCap = Math.max(0, Number(maxItems) || 0);
  const accepted = scored.slice(0, safeCap);

  return {
    accepted,
    rejectedCount: Math.max(0, deduped.length - accepted.length),
    totalRaw: events.length,
    dedupCount: deduped.length,
  };
}

/**
 * 第五步：按所选人设生成主动简报正文（2B：有预算+Key 时极省 Token 调 LLM；否则 0 Token 确定性人设模板）
 */
export async function composePersonaIntelBrief(
  intelItem,
  {
    personaId = 'researcher',
    allowAiPolish = false,
    callLlmShort = null, // async (systemPrompt, userPrompt) => string
  } = {}
) {
  const persona = getPersonaById(personaId);
  const fallbackText = persona.formatDeterministicBrief(intelItem);

  if (!allowAiPolish || typeof callLlmShort !== 'function') {
    return {
      text: fallbackText,
      usedLlm: false,
      personaId: persona.id,
      personaName: persona.name,
    };
  }

  try {
    const fundsDesc = intelItem.matchedFunds
      .slice(0, 3)
      .map(
        (f) =>
          `${f.name}(${f.code}, 仓位${f.weightPct}%, 持有${f.avgDays}天, ${f.hasRealAccount ? '实盘' : '模拟/未标'})`
      )
      .join('；');
    const stocksDesc =
      intelItem.matchedStocks?.length > 0
        ? `命中重仓股：${intelItem.matchedStocks.map((s) => `${s.name}(隐含占比${s.totalEffectivePct}%)`).join('、')}`
        : '';

    const sys = `你是「芝麻养基」的私人基金助理。${persona.briefPromptStyle} 严禁编造任何未提供的数字或新闻，必须严格忠实于给定的一手事实与盘面校验结果。`;
    const usr = `【一手来源】${intelItem.sourceLabel}（${intelItem.publishedAt}）\n【标题】${intelItem.title}\n【摘录】${intelItem.rawSnippet}\n【命中持仓】${fundsDesc}\n${stocksDesc}\n【盘面交叉验证】${intelItem.pricedIn.label}（${intelItem.pricedIn.detail}）\n【风控底线】${intelItem.actionHint}\n\n请直接输出一条发进聊天窗的简短主动消息（不要加标题和寒暄）：`;

    const aiText = await callLlmShort(sys, usr);
    const clean = String(aiText || '').trim();
    if (clean.length >= 16) {
      return {
        text: clean,
        usedLlm: true,
        personaId: persona.id,
        personaName: persona.name,
      };
    }
  } catch {
    // 任意网络或模型异常均平滑回退至 0 Token 人设简报
  }

  return {
    text: fallbackText,
    usedLlm: false,
    personaId: persona.id,
    personaName: persona.name,
  };
}
