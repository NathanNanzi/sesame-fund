/**
 * Mock Data - 基金模拟数据
 * 包含基金基本信息、历史净值、大盘指数和 AI 策略分析数据
 */

// 生成近 N 天的日期数组
function generateDates(days) {
  const dates = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    // 跳过周末
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    dates.push(d.toISOString().split('T')[0]);
  }
  return dates;
}

// 生成模拟净值走势（带趋势和随机波动）
function generateNavHistory(baseNav, days, trend = 'up', volatility = 0.015) {
  const dates = generateDates(days);
  const data = [];
  let nav = baseNav;
  const trendFactor = trend === 'up' ? 0.001 : trend === 'down' ? -0.001 : 0.0002;

  dates.forEach((date) => {
    const change = (Math.random() - 0.48) * volatility + trendFactor;
    nav = Math.max(0.5, nav * (1 + change));
    data.push({
      date,
      nav: parseFloat(nav.toFixed(4)),
      accNav: parseFloat((nav * 1.05).toFixed(4)),
    });
  });
  return data;
}

// ======== 基金信息库 ========
export const FUND_DATABASE = {
  '000001': {
    code: '000001',
    name: '华夏成长混合',
    type: '混合型',
    company: '华夏基金',
    nav: 1.2345,
    accNav: 3.5670,
    dailyChange: 1.25,
    history: generateNavHistory(1.15, 365, 'up', 0.012),
  },
  '110011': {
    code: '110011',
    name: '易方达中小盘混合',
    type: '混合型',
    company: '易方达基金',
    nav: 5.6789,
    accNav: 6.1234,
    dailyChange: -0.85,
    history: generateNavHistory(5.5, 365, 'sideways', 0.01),
  },
  '161725': {
    code: '161725',
    name: '招商中证白酒指数',
    type: '指数型',
    company: '招商基金',
    nav: 1.4567,
    accNav: 1.8901,
    dailyChange: 2.35,
    history: generateNavHistory(1.3, 365, 'up', 0.018),
  },
  '003834': {
    code: '003834',
    name: '华夏能源革新股票',
    type: '股票型',
    company: '华夏基金',
    nav: 2.8901,
    accNav: 2.8901,
    dailyChange: -1.67,
    history: generateNavHistory(3.1, 365, 'down', 0.02),
  },
  '005827': {
    code: '005827',
    name: '易方达蓝筹精选混合',
    type: '混合型',
    company: '易方达基金',
    nav: 1.9876,
    accNav: 2.3456,
    dailyChange: 0.45,
    history: generateNavHistory(1.9, 365, 'up', 0.008),
  },
  '320007': {
    code: '320007',
    name: '诺安成长混合',
    type: '混合型',
    company: '诺安基金',
    nav: 1.5432,
    accNav: 2.1098,
    dailyChange: 3.12,
    history: generateNavHistory(1.4, 365, 'up', 0.025),
  },
  '012414': {
    code: '012414',
    name: '天弘中证光伏产业指数',
    type: '指数型',
    company: '天弘基金',
    nav: 0.7654,
    accNav: 0.7654,
    dailyChange: -2.18,
    history: generateNavHistory(0.9, 365, 'down', 0.022),
  },
  '001938': {
    code: '001938',
    name: '中欧时代先锋股票',
    type: '股票型',
    company: '中欧基金',
    nav: 1.8765,
    accNav: 2.5432,
    dailyChange: 0.78,
    history: generateNavHistory(1.8, 365, 'sideways', 0.013),
  },
};

// ======== 大盘指数 ========
export const MARKET_INDICES = [
  {
    name: '上证指数',
    code: 'SH000001',
    value: 3256.78,
    change: 15.32,
    changePercent: 0.47,
  },
  {
    name: '深证成指',
    code: 'SZ399001',
    value: 10876.54,
    change: -32.67,
    changePercent: -0.30,
  },
  {
    name: '沪深300',
    code: 'SH000300',
    value: 3912.45,
    change: 23.11,
    changePercent: 0.59,
  },
  {
    name: '创业板指',
    code: 'SZ399006',
    value: 2145.67,
    change: -18.90,
    changePercent: -0.87,
  },
];

// ======== 本地离线分析模板（仅作模拟展示与降级参考，不构成投资建议） ========
export const AI_STRATEGIES = {
  up: {
    trend: '上升通道',
    trendIcon: '📈',
    trendColor: 'rise',
    diagnosis:
      '该基金近期净值维持上行节奏，均线呈多头排列，板块表现相对活跃（以上为本地静态演示模板）。',
    suggestion: '持有观察',
    suggestionDetail:
      '近期走势偏强，可持续跟踪短期均线与回撤幅度，并结合个人设定的止盈提醒线自主评估（仅供参考，不构成投资建议）。',
    confidence: 78,
  },
  down: {
    trend: '下跌趋势',
    trendIcon: '📉',
    trendColor: 'fall',
    diagnosis:
      '该基金近期净值连续回调，短期均线承压，波动风险相对偏高（以上为本地静态演示模板）。',
    suggestion: '止损提醒',
    suggestionDetail:
      '短期走势偏弱，请关注个人设定的止损提醒线与单赛道仓位占比，注意控制波动风险（仅供参考，不构成投资建议）。',
    confidence: 72,
  },
  sideways: {
    trend: '横盘震荡',
    trendIcon: '➡️',
    trendColor: 'neutral',
    diagnosis:
      '该基金净值在窄幅区间内震荡整理，趋势方向尚不明朗（以上为本地静态演示模板）。',
    suggestion: '观望等待',
    suggestionDetail:
      '当前处于区间震荡阶段，可重点观察波动区间与自身持仓成本偏离度，结合个人纪律独立判断（仅供参考，不构成投资建议）。',
    confidence: 55,
  },
  strongUp: {
    trend: '强势上涨',
    trendIcon: '🚀',
    trendColor: 'rise',
    diagnosis:
      '该基金近期涨幅较大，短期偏离均线幅度走阔，高位波动概率上升（以上为本地静态演示模板）。',
    suggestion: '止盈提醒',
    suggestionDetail:
      '短期涨幅相对显著，请留意高位回撤风险，并对照个人预设的止盈提醒线做好复盘记录（仅供参考，不构成投资建议）。',
    confidence: 85,
  },
  buy: {
    trend: '底部反弹',
    trendIcon: '🔄',
    trendColor: 'rise',
    diagnosis:
      '该基金在前期回调后出现企稳迹象，短期波动逐步收敛（以上为本地静态演示模板）。',
    suggestion: '低位观察',
    suggestionDetail:
      '经历阶段回调后出现企稳信号，可结合估值区间、个人仓位上限与定投纪律独立评估（仅供参考，不构成投资建议）。',
    confidence: 68,
  },
};

// 根据基金走势决定策略类型
export function getStrategyForFund(fund, costPrice) {
  if (!fund) return AI_STRATEGIES.sideways;

  const currentNav = fund.nav;
  const dailyChange = fund.dailyChange;
  const profitRate = costPrice > 0 ? ((currentNav - costPrice) / costPrice) * 100 : 0;

  // 基于涨跌幅和收益率综合判断
  if (dailyChange > 2 && profitRate > 10) return AI_STRATEGIES.strongUp;
  if (dailyChange > 1 || profitRate > 5) return AI_STRATEGIES.up;
  if (dailyChange < -1.5 || profitRate < -5) return AI_STRATEGIES.down;
  if (dailyChange < -0.5 && profitRate < -2) return AI_STRATEGIES.down;
  if (profitRate < -3 && dailyChange > 0.5) return AI_STRATEGIES.buy;
  return AI_STRATEGIES.sideways;
}

// ======== 预设止盈止损阈值 ========
export const ALERT_THRESHOLDS = {
  takeProfit: 10, // +10% 止盈
  stopLoss: -5,   // -5% 止损
};
