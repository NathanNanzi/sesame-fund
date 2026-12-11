/**
 * sesameSuggestionsEngine — 零态动态情境建议引擎（v5.1）
 * 取代旧版写死的 4 条静态提示词，基于：
 *  1) 当前中国交易时钟段（盘前 / 早盘 / 午休 / 午盘 / 14:30尾盘决策窗 / 盘后 / 周末）
 *  2) 实时持仓结构与异动（大涨/大跌单基、单一重仓集中、实盘与模拟仓对比、空仓建账）
 *  3) 账户/历史收益/记忆库缺口与进阶玩法发现
 *  4) 支持「换一批」轮换种子 + 已展示冷却队列，连续刷新绝不生硬重复
 */

export function getMarketPhaseMeta(nowMs = Date.now()) {
  const cn = new Date(nowMs + 8 * 3600 * 1000);
  const day = cn.getUTCDay();
  const h = cn.getUTCHours();
  const m = cn.getUTCMinutes();
  const mins = h * 60 + m;
  const isWeekday = day >= 1 && day <= 5;

  if (!isWeekday) {
    return { phase: 'weekend', label: '周末复盘时间' };
  }
  if (mins >= 420 && mins < 570) {
    return { phase: 'pre_market', label: '盘前准备' };
  }
  if (mins >= 570 && mins <= 690) {
    return { phase: 'intraday_am', label: '早盘盯盘中' };
  }
  if (mins > 690 && mins < 780) {
    return { phase: 'noon_break', label: '午间休盘' };
  }
  if (mins >= 780 && mins < 865) {
    return { phase: 'intraday_pm', label: '午盘观察中' };
  }
  if (mins >= 865 && mins <= 900) {
    return { phase: 'decision_window', label: '15:00 决策窗' };
  }
  if (mins > 900 && mins < 1320) {
    return { phase: 'post_market', label: '盘后复盘' };
  }
  return { phase: 'night', label: '夜间筹划' };
}

/**
 * 构建动态建议池并按情境打分 + 轮换抽样返回 count 条（默认 4 条）
 */
export function buildDynamicSesameSuggestions({
  insights = [],
  holdings = [],
  accounts = [],
  historicalPnl = [],
  memories = [],
  dcaPlans = [],
  nowMs = Date.now(),
  rotationStep = 0,
  excludeIds = [],
  count = 4,
} = {}) {
  const phaseMeta = getMarketPhaseMeta(nowMs);
  const candidates = [];
  const add = (item) => {
    if (!item?.id || !item?.label) return;
    candidates.push(item);
  };

  // 1) 来自实时主动引擎的高优情境洞察
  for (const ins of (insights || []).slice(0, 3)) {
    if (ins?.primaryAction?.prompt) {
      add({
        id: `ins:${ins.key}`,
        tag: '实时提醒',
        label: ins.title,
        prompt: ins.primaryAction.prompt,
        openImage: ins.primaryAction.type === 'ask_advisor_image',
        score: 95,
      });
    }
  }

  // 2) 基于真实持仓异动与多账户结构生成个性化建议
  const hasHoldings = Array.isArray(holdings) && holdings.length > 0;
  const realAcc = (accounts || []).find((a) => a.role === 'real');
  const simAcc = (accounts || []).find((a) => a.role === 'sim');
  const unsetAcc = (accounts || []).find((a) => !a.role || a.role === 'unset');

  if (hasHoldings) {
    const sortedByChange = [...holdings].sort(
      (a, b) => (Number(b.todayChangePct) || 0) - (Number(a.todayChangePct) || 0)
    );
    const best = sortedByChange[0];
    const worst = sortedByChange[sortedByChange.length - 1];
    const top1 = [...holdings].sort((a, b) => (b.weightPct || 0) - (a.weightPct || 0))[0];

    if (worst && Number(worst.todayChangePct) <= -1.0) {
      add({
        id: `dip:${worst.code}`,
        tag: '盘中回调',
        label: `「${worst.name.slice(0, 10)}」今天回调 ${Number(worst.todayChangePct).toFixed(2)}%，能低吸吗？`,
        prompt: `我的持仓「${worst.name}（${worst.code}）」今日跌幅 ${Number(worst.todayChangePct).toFixed(2)}%，请结合我当前仓位占比(${worst.weightPct}%)、持有成本与 7 天费率规则，分析今天适合分批低吸还是按兵不动？`,
        score: 91,
      });
    }

    if (best && Number(best.todayChangePct) >= 1.5) {
      add({
        id: `surge:${best.code}`,
        tag: '强势异动',
        label: `「${best.name.slice(0, 10)}」今天涨了 +${Number(best.todayChangePct).toFixed(2)}%，要不要落袋？`,
        prompt: `我的持仓「${best.name}（${best.code}）」今天上涨 +${Number(best.todayChangePct).toFixed(2)}%，请检查它的持有收益率、7 天赎回费状态和仓位占比，告诉我今天是否需要分批止盈？`,
        score: 89,
      });
    }

    if (top1 && top1.weightPct >= 30) {
      add({
        id: `top1:${top1.code}`,
        tag: '仓位体检',
        label: `第一大重仓「${top1.name.slice(0, 9)}」占 ${top1.weightPct}%，帮我测下回撤风险`,
        prompt: `我目前第一大持仓「${top1.name}（${top1.code}）」占总仓位 ${top1.weightPct}%，请调用工具做一次重仓穿透与压力测试，给出温和分散方案。`,
        score: 85,
      });
    }
  }

  if (realAcc && simAcc) {
    add({
      id: 'compare:real_vs_sim',
      tag: '多账户对比',
      label: `对比实盘「${realAcc.name}」与模拟「${simAcc.name}」谁跑得更稳`,
      prompt: `请分别汇总我的实盘账户「${realAcc.name}」和模拟账户「${simAcc.name}」的全部持仓、总资产、今日盈亏与风险集中度，对比两套打法并给下一步优化建议。`,
      score: 88,
    });
  } else if (unsetAcc) {
    add({
      id: 'role:unset',
      tag: '账户区分',
      label: '帮我区分一下实盘账户和模拟账户，分别定策略',
      prompt: '帮我区分一下实盘账户和模拟账户，并分别制定风控与回测策略',
      score: 84,
    });
  }

  // 3) 交易时段专属动态话题
  if (phaseMeta.phase === 'decision_window') {
    add({
      id: 'phase:cutoff',
      tag: '15:00 截点',
      label: '马上 15:00 收盘了，帮我快速扫一眼今天动不动手',
      prompt: '现在临近 15:00 交易截止，请调用工具快速核对我所有账户持仓的今日盘中估值、量化信号与 7 天赎回费红线，直接告诉我今天哪些该动、哪些该按兵不动。',
      score: 94,
    });
  } else if (phaseMeta.phase === 'pre_market' || phaseMeta.phase === 'intraday_am') {
    add({
      id: 'phase:morning',
      tag: '早盘观察',
      label: '拉取今日大盘与热门板块，看看哪些关联到我的持仓',
      prompt: '请先拉取今日大盘指数与热门板块涨跌，再对照我的真实持仓，一句话告诉我今天最该盯紧哪两个方向。',
      score: 83,
    });
  } else if (phaseMeta.phase === 'post_market' || phaseMeta.phase === 'night') {
    add({
      id: 'phase:post',
      tag: '今日复盘',
      label: '帮我复盘今天各账户盈亏，哪只拉了后腿？',
      prompt: '请调用工具汇总我所有账户今天的盈亏表现，逐只点评贡献最大与拖后腿的基金，并告诉我明天需要注意什么。',
      score: 86,
    });
  } else if (phaseMeta.phase === 'weekend') {
    add({
      id: 'phase:weekend',
      tag: '周末体检',
      label: '周末安静复盘：给全组合做一次重仓穿透 + 费率检查',
      prompt: '周末休市，请帮我做一次深度组合体检：穿透全部持仓前十大重仓股、核查下周满 7 天免罚金的份额，并给出下周仓位纪律建议。',
      score: 87,
    });
  }

  // 4) 历史收益、记忆库、量化与操控能力发现池（提供丰富轮换深度）
  if ((historicalPnl || []).length === 0) {
    add({
      id: 'discover:hist_img',
      tag: '收益补全',
      label: '发张支付宝历史收益截图，帮我补全收益日历',
      prompt: '帮我识别这张历史收益截图，列出数据并向我确认后再补全到收益日历',
      openImage: true,
      score: 80,
    });
  }

  if ((memories || []).length === 0) {
    add({
      id: 'discover:memory',
      tag: '长期记忆',
      label: '记住我的偏好：底仓偏向红利债基，单赛道不超 30%',
      prompt: '请用记忆工具记住我的长期投资偏好：稳健底仓偏好红利低波与纯债，单一高波动行业赛道不超过总仓位 30%。',
      score: 79,
    });
  }

  add({
    id: 'discover:quant_ma20',
    tag: '量化回测',
    label: '写个跌破 20 日均线低吸、涨 12% 止盈的量化策略并回测',
    prompt: '写个跌破20日均线加仓、涨12%止盈且满7天免罚金的量化策略，调用真实复权净值帮我跑一年回测并对比周定投。',
    score: 78,
  });

  add({
    id: 'discover:watchlist_grid',
    tag: '直控搜基',
    label: '帮我在自选里挑一只高分红低波动红利或电力基金',
    prompt: '请先全网搜索业绩稳健的红利低波或电网电力公募基金，对比费率与近期表现后，挑一只合适的直接帮我加入自选。',
    score: 75,
  });

  add({
    id: 'discover:fee_check',
    tag: '费率护盾',
    label: '查查我手里有没有未满 7 天会扣 1.5% 罚金的份额',
    prompt: '请检索我的全部交易流水，排查目前有哪些份额持有未满 7 天，列出它们具体哪一天起免 1.5% 短期惩罚性赎回费。',
    score: 74,
  });

  add({
    id: 'discover:dca_plan',
    tag: '定时纪律',
    label: (dcaPlans || []).length > 0 ? '帮我检查现有的定时加减仓计划是否合理' : '帮我设计一份周定投 + 逢大跌加倍的定时计划',
    prompt:
      (dcaPlans || []).length > 0
        ? '请先查询我当前已设置的定时加减仓计划和持仓结构，评估金额与频率是否合理，需要调整的地方直接给方案。'
        : '请结合我当前的持仓空缺和风控偏好，帮我规划一份每周定时定投计划，确认后可直接帮我写入定时任务。',
    score: 72,
  });

  add({
    id: 'discover:sim_sandbox',
    tag: '模拟实验',
    label: '帮我在模拟仓里搭一套「40%债+30%红利+30%科技」组合',
    prompt: '我想在模拟仓里验证一套「40%纯债 + 30%红利 + 30%科技成长」的哑铃组合，请先核对我的模拟账户并列出具体配置方案。',
    score: 70,
  });

  add({
    id: 'discover:macro_style',
    tag: '风格轮动',
    label: '对比当前成长科技 vs 红利防御风格，我的持仓偏哪边？',
    prompt: '请结合今日行情板块与我的全部持仓，分析我的组合当前偏进攻成长还是偏防守红利，并判断当前风格下是否需要微调。',
    score: 69,
  });

  // 去重并排序
  const dedup = [];
  const seenLabels = new Set();
  for (const item of candidates) {
    if (seenLabels.has(item.label)) continue;
    seenLabels.add(item.label);
    dedup.push(item);
  }
  dedup.sort((a, b) => b.score - a.score);

  const excludeSet = new Set(excludeIds || []);
  const freshPool = dedup.filter((it) => !excludeSet.has(it.id));
  const workingPool = freshPool.length >= count ? freshPool : dedup;

  // 按 rotationStep 做平滑滑窗轮换，保证连点「换一批」3 次不重复
  const total = workingPool.length;
  if (total <= count) {
    return { phaseLabel: phaseMeta.label, items: workingPool };
  }

  const offset = (Math.max(0, Number(rotationStep) || 0) * count) % total;
  const picked = [];
  for (let i = 0; i < count; i++) {
    picked.push(workingPool[(offset + i) % total]);
  }
  return {
    phaseLabel: phaseMeta.label,
    totalPoolSize: total,
    items: picked,
  };
}

export const IDLE_SUGGESTIONS_THRESHOLD_MS = 30 * 60 * 1000;
export const CROSS_PHASE_MIN_GAP_MS = 10 * 60 * 1000;

/**
 * 提取对话流中最后一条消息的时间戳（毫秒）
 */
export function getLastMessageTimestamp(messages = [], sessionUpdatedAt = 0) {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const ts = Number(m?.createdAt || m?.ts || m?.timestamp || 0);
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  const fallback = Number(sessionUpdatedAt || 0);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

/**
 * 判断日常对话界面是否应当在聊天消息列表下方静默复现「猜你想问」引导卡片：
 * - 零态（无消息）返回 false（由零态首页完整展示）
 * - 正在生成（streaming）返回 false
 * - 本轮最后一条消息已被用户手动收起返回 false
 * - 距离最后一条消息 >= 30 分钟，或跨交易时段重新进入且间隔 >= 10 分钟，返回 true
 */
export function shouldShowIdleSuggestions({
  messages = [],
  sessionUpdatedAt = 0,
  nowMs = Date.now(),
  streaming = false,
  dismissedForLastTs = 0,
  thresholdMs = IDLE_SUGGESTIONS_THRESHOLD_MS,
} = {}) {
  if (streaming) return false;
  if (!Array.isArray(messages) || messages.length === 0) return false;

  const lastTs = getLastMessageTimestamp(messages, sessionUpdatedAt);
  if (lastTs <= 0) return false;
  if (dismissedForLastTs >= lastTs) return false;

  const elapsed = nowMs - lastTs;
  if (elapsed < 0) return false;
  if (elapsed >= thresholdMs) return true;

  if (elapsed >= CROSS_PHASE_MIN_GAP_MS) {
    const lastPhase = getMarketPhaseMeta(lastTs).phase;
    const nowPhase = getMarketPhaseMeta(nowMs).phase;
    if (lastPhase !== nowPhase) return true;
  }

  return false;
}
