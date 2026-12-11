/**
 * tradeEngine.js — 基金交易计算引擎
 * 遵循中国场外公募基金通用交易规则
 *
 * 规则要点：
 * - T+1 确认（交易日 15:00 前按当日净值，15:00 后按下一交易日净值）
 * - 申购费外扣法 0.15%（默认场外基金一折申购费率）
 * - 赎回费按持有天数阶梯计算
 * - 成本价 = 总投入 / 总份额（加权平均）
 */

// ===== 费率配置 =====

/** 申购费率（默认场外一折费率） */
export const BUY_FEE_RATE = 0.0015; // 0.15%

/** 赎回费率阶梯（按持有天数） */
export const SELL_FEE_TIERS = [
  { minDays: 0, maxDays: 7, rate: 0.015 },     // < 7天: 1.5%
  { minDays: 7, maxDays: 365, rate: 0.005 },    // 7天~1年: 0.5%
  { minDays: 365, maxDays: 730, rate: 0.0025 },  // 1年~2年: 0.25%
  { minDays: 730, maxDays: Infinity, rate: 0 },   // ≥ 2年: 0%
];

// ===== 费率计算 =====

/**
 * 计算申购手续费（外扣法）
 * 外扣法: 手续费 = 申购金额 / (1 + 费率) × 费率
 * @param {number} amount - 申购金额（元）
 * @param {number} feeRate - 申购费率，默认 0.15%
 * @returns {{ fee: number, netAmount: number }}
 */
export function calcBuyFee(amount, feeRate = BUY_FEE_RATE) {
  const fee = parseFloat(((amount / (1 + feeRate)) * feeRate).toFixed(2));
  const netAmount = parseFloat((amount - fee).toFixed(2));
  return { fee, netAmount };
}

/**
 * 根据持有天数获取赎回费率
 * @param {number} holdingDays - 持有天数
 * @returns {number} 赎回费率
 */
export function getSellFeeRate(holdingDays) {
  for (const tier of SELL_FEE_TIERS) {
    if (holdingDays >= tier.minDays && holdingDays < tier.maxDays) {
      return tier.rate;
    }
  }
  return 0;
}

/**
 * 计算赎回手续费
 * 赎回手续费 = 赎回份额 × 赎回日净值 × 赎回费率
 * @param {number} shares - 赎回份额
 * @param {number} nav - 赎回确认日净值
 * @param {number} holdingDays - 持有天数
 * @returns {{ fee: number, grossAmount: number, netAmount: number, feeRate: number }}
 */
export function calcSellFee(shares, nav, holdingDays) {
  const feeRate = getSellFeeRate(holdingDays);
  const grossAmount = parseFloat((shares * nav).toFixed(2));
  const fee = parseFloat((grossAmount * feeRate).toFixed(2));
  const netAmount = parseFloat((grossAmount - fee).toFixed(2));
  return { fee, grossAmount, netAmount, feeRate };
}

// ===== T+1 确认日计算 =====

/**
 * 判断给定日期是否为交易日（简化版：仅排除周末）
 * 注：真实交易日还需排除法定节假日，此处简化处理
 * @param {Date} date
 * @returns {boolean}
 */
export function isTradingDay(date) {
  const day = date.getDay();
  return day !== 0 && day !== 6; // 非周日非周六
}

/**
 * 获取下一个交易日
 * @param {Date} date
 * @returns {Date}
 */
export function getNextTradingDay(date) {
  const next = new Date(date);
  do {
    next.setDate(next.getDate() + 1);
  } while (!isTradingDay(next));
  return next;
}

/**
 * 根据下单时间计算所属交易日 (T日)
 * - 交易日 15:00 前 → 当日
 * - 15:00 后或非交易日 → 下一个交易日
 * @param {Date|string} orderTime - 下单时间
 * @returns {string} 交易日期 YYYY-MM-DD
 */
export function calcNavDate(orderTime) {
  const dt = new Date(orderTime);
  const hour = dt.getHours();

  let navDate;
  if (isTradingDay(dt) && hour < 15) {
    // 交易日 15:00 前 → 当日
    navDate = dt;
  } else {
    // 15:00 后或非交易日 → 下一个交易日
    navDate = getNextTradingDay(dt);
  }

  return formatDate(navDate);
}

/**
 * 根据下单时间计算份额确认日 (T+1日)
 * 份额确认日必定是 T日 的下一个交易日
 * @param {Date|string} orderTime - 下单时间
 * @returns {string} 确认日期 YYYY-MM-DD
 */
export function calcConfirmDate(orderTime) {
  const navDateStr = calcNavDate(orderTime);
  const navDate = new Date(navDateStr);
  const confirmDate = getNextTradingDay(navDate);
  return formatDate(confirmDate);
}

// ===== 份额与金额计算 =====

/**
 * 计算买入确认份额
 * 份额 = 净申购金额 / 确认日净值
 * @param {number} amount - 申购金额
 * @param {number} nav - 确认日净值
 * @returns {{ shares: number, fee: number, netAmount: number }}
 */
export function calcBuyShares(amount, nav) {
  const { fee, netAmount } = calcBuyFee(amount);
  const shares = parseFloat((netAmount / nav).toFixed(2));
  return { shares, fee, netAmount };
}

/**
 * 计算卖出到账金额
 * @param {number} shares - 卖出份额
 * @param {number} nav - 确认日净值
 * @param {number} holdingDays - 平均持有天数
 * @returns {{ netAmount: number, fee: number, grossAmount: number, feeRate: number }}
 */
export function calcSellAmount(shares, nav, holdingDays) {
  return calcSellFee(shares, nav, holdingDays);
}

// ===== 持仓汇总计算 =====

/**
 * 从交易记录汇总计算持仓指标
 * @param {Array} transactions - 已确认的交易记录
 * @param {number} currentNav - 最新净值
 * @param {number} yesterdayNav - 昨日净值（用于计算今日收益）
 * @returns {Object} 持仓汇总
 */
export function calcPosition(transactions, currentNav, yesterdayNav = 0) {
  if (!transactions || transactions.length === 0) {
    return {
      totalShares: 0,
      totalInvested: 0,
      costPrice: 0,
      currentValue: 0,
      holdingProfit: 0,
      holdingProfitRate: 0,
      todayProfit: 0,
      totalProfit: 0,
      realizedProfit: 0,
    };
  }

  let totalShares = 0;
  let totalInvested = 0; // 总投入（净申购金额之和）
  let realizedProfit = 0; // 已实现收益

  // 遍历确认的交易记录
  for (const tx of transactions) {
    if (tx.status !== 'confirmed') continue;

    if (tx.type === 'buy') {
      totalShares += tx.shares;
      // 场外申购计价口径：总投入即为用户支付的金额（含手续费）
      totalInvested += tx.amount;
    } else if (tx.type === 'sell') {
      // 卖出时：按比例减少总投入本金
      const costBasis = totalShares > 0
        ? (totalInvested / totalShares) * tx.shares
        : 0;
      // 卖出得到的钱
      const sellProceeds = tx.netAmount || (tx.shares * tx.nav - tx.fee);
      // 已实现收益 = 卖出得到的钱 - 卖出部分的成本
      realizedProfit += (sellProceeds - costBasis);

      totalShares -= tx.shares;
      if (totalShares > 0) {
        totalInvested = totalInvested - costBasis;
      } else {
        totalInvested = 0;
      }
    }
  }

  // 确保不出现负数份额
  totalShares = Math.max(0, parseFloat(totalShares.toFixed(2)));
  totalInvested = Math.max(0, parseFloat(totalInvested.toFixed(2)));

  const costPrice = totalShares > 0
    ? parseFloat((totalInvested / totalShares).toFixed(4))
    : 0;

  const currentValue = parseFloat((totalShares * currentNav).toFixed(2));
  const holdingProfit = parseFloat((currentValue - totalInvested).toFixed(2));
  const holdingProfitRate = totalInvested > 0
    ? parseFloat(((holdingProfit / totalInvested) * 100).toFixed(2))
    : 0;

  // 今日收益 = 持有份额 × (今日净值 - 昨日净值)
  const todayProfit = yesterdayNav > 0
    ? parseFloat((totalShares * (currentNav - yesterdayNav)).toFixed(2))
    : 0;

  const totalProfit = parseFloat((holdingProfit + realizedProfit).toFixed(2));

  return {
    totalShares,
    totalInvested,
    costPrice,
    currentValue,
    holdingProfit,
    holdingProfitRate,
    todayProfit,
    totalProfit,
    realizedProfit: parseFloat(realizedProfit.toFixed(2)),
  };
}

// ===== 持有天数计算 =====

/**
 * 计算加权平均持有天数（基于所有买入记录）
 * @param {Array} buyTransactions - 买入交易记录
 * @param {Date|string} sellDate - 卖出日期
 * @returns {number} 加权平均持有天数
 */
export function calcAvgHoldingDays(buyTransactions, sellDate = new Date()) {
  const sell = new Date(sellDate);
  if (buyTransactions.length === 0) return 0;

  let totalWeightedDays = 0;
  let totalShares = 0;

  for (const tx of buyTransactions) {
    if (tx.status !== 'confirmed' || tx.type !== 'buy') continue;
    const buyDate = new Date(tx.confirmDate);
    const days = Math.floor((sell - buyDate) / (1000 * 60 * 60 * 24));
    totalWeightedDays += days * tx.shares;
    totalShares += tx.shares;
  }

  return totalShares > 0 ? Math.floor(totalWeightedDays / totalShares) : 0;
}

// ===== 工具函数 =====

/**
 * 格式化日期为 YYYY-MM-DD
 * @param {Date} date
 * @returns {string}
 */
export function formatDate(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 生成简易 UUID
 * @returns {string}
 */
export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

/**
 * 交易同步幂等指纹（账户 + 基金代码 + 方向 + 日期 + 金额/份额）
 * 防止同一张加减仓/定投/转换截图重复导入产生双倍流水
 */
export function buildTradeSyncFingerprint({
  accountId = 'alipay',
  fundCode = '',
  type = 'buy',
  date = '',
  amount = 0,
  shares = 0,
}) {
  const acc = String(accountId || 'alipay').trim().toLowerCase();
  const code = String(fundCode || '').trim();
  const dir = String(type || 'buy').trim().toLowerCase();
  const day = String(date || '').slice(0, 10);
  const valKey =
    Number(amount) > 0
      ? `a:${Number(amount).toFixed(2)}`
      : `s:${Number(shares || 0).toFixed(2)}`;
  return `${acc}|${code}|${dir}|${day}|${valKey}`;
}

/**
 * 判断定时加减仓计划在指定时刻是否到期（仅在交易日且到达设定时间后触发）
 */
export function isScheduledPlanDueToday(plan, nowInput = new Date()) {
  if (!plan || !plan.isActive) return false;
  const now = new Date(nowInput);
  if (!isTradingDay(now)) return false;

  const [hStr, mStr] = String(plan.execTime || '14:30').split(':');
  const parsedH = parseInt(hStr, 10);
  const parsedM = parseInt(mStr, 10);
  const targetH = Math.min(23, Math.max(0, Number.isFinite(parsedH) ? parsedH : 14));
  const targetM = Math.min(59, Math.max(0, Number.isFinite(parsedM) ? parsedM : 30));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  if (nowMinutes < targetH * 60 + targetM) return false;

  const freq = plan.frequency || 'weekly';
  if (freq === 'daily') return true;
  if (freq === 'weekly') {
    const dow = now.getDay(); // 1..5
    return dow === Number(plan.dayOfWeek || 3);
  }
  if (freq === 'biweekly') {
    const dow = now.getDay();
    if (dow !== Number(plan.dayOfWeek || 3)) return false;
    const start = plan.startDate ? new Date(plan.startDate) : new Date(now.getFullYear(), 0, 1);
    const diffWeeks = Math.floor((now.getTime() - start.getTime()) / (7 * 24 * 3600 * 1000));
    return diffWeeks >= 0 && diffWeeks % 2 === 0;
  }
  if (freq === 'monthly') {
    const targetDay = Math.min(28, Math.max(1, Number(plan.dayOfMonth || 15)));
    const todayDate = now.getDate();
    if (todayDate === targetDay) return true;
    // 若目标日落在周末，则顺延到紧邻的周一触发
    if (now.getDay() === 1 && (todayDate === targetDay + 1 || todayDate === targetDay + 2)) {
      return true;
    }
    return false;
  }
  return false;
}
