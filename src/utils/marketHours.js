/**
 * marketHours — 中国 A 股 / 公募基金交易时段与盘中估值账期单一事实源（纯函数，UTC+8）
 *
 * 硬规则（根治凌晨/盘前/周末误估算“第二天收益”）：
 * - 非交易日（周六/周日）：phase = 'closed_holiday'，严禁盘中估算，稳定展示上一交易日官方净值。
 * - 交易日 00:00–09:29（盘前未开盘）：phase = 'pre_open'，严禁提前估算“今日收益”，稳定展示昨日收盘账期数据。
 * - 交易日 09:30–15:00（盘中）：phase = 'intraday'，允许基于实时重仓股计算当日盘中估算。
 * - 交易日 15:01–23:59（盘后净值公布窗口）：phase = 'post_close'，当日已收盘，官方净值未出前允许保留当日收尾估算，一旦官方净值更新即切换官方净值。
 */

const CHINA_OFFSET_MS = 8 * 3600 * 1000;
const MARKET_OPEN_MINUTES = 9 * 60 + 30; // 09:30
const MARKET_CLOSE_MINUTES = 15 * 60; // 15:00

/**
 * 解析任意时间戳对应的中国东八区时间分量（不依赖宿主机本地时区）
 * @param {number|Date} [nowInput=Date.now()]
 */
export function getChinaTimeParts(nowInput = Date.now()) {
  const ms = nowInput instanceof Date ? nowInput.getTime() : Number(nowInput);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const d = new Date(safeMs + CHINA_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const weekday = d.getUTCDay(); // 0=周日, 1..5=周一..周五, 6=周六
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const totalMinutes = hour * 60 + minute;
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    totalMinutes,
    dateStr,
  };
}

/**
 * 判断东八区当天是否为 A 股交易日（周一至周五）
 */
export function isChinaTradingDay(nowInput = Date.now()) {
  const { weekday } = getChinaTimeParts(nowInput);
  return weekday >= 1 && weekday <= 5;
}

/**
 * 获取当前市场估值阶段
 * @returns {'closed_holiday' | 'pre_open' | 'intraday' | 'post_close'}
 */
export function getMarketEstimationPhase(nowInput = Date.now()) {
  const { weekday, totalMinutes } = getChinaTimeParts(nowInput);
  if (weekday === 0 || weekday === 6) return 'closed_holiday';
  if (totalMinutes < MARKET_OPEN_MINUTES) return 'pre_open';
  if (totalMinutes <= MARKET_CLOSE_MINUTES) return 'intraday';
  return 'post_close';
}

/**
 * 当前时刻是否允许计算并展示「当日估算」
 * 仅在交易日 09:30 正式开盘后至当日 23:59（含 15:00 后等待官方净值窗口）返回 true；
 * 00:00–09:29 盘前与周末休盘严格返回 false。
 */
export function isIntradayEstimationAllowed(nowInput = Date.now()) {
  const phase = getMarketEstimationPhase(nowInput);
  return phase === 'intraday' || phase === 'post_close';
}

/**
 * 统一守门函数：判断某只基金的 estimation 对象在当前时刻是否应当作为「当日估算」生效
 * @param {object|null|undefined} estimation
 * @param {string} [navDate=''] - 基金最新官方净值日期 YYYY-MM-DD
 * @param {number|Date} [nowInput=Date.now()]
 */
export function isValidLiveEstimation(estimation, navDate = '', nowInput = Date.now()) {
  if (!estimation || estimation.marketClosed) return false;
  if (!isIntradayEstimationAllowed(nowInput)) return false;
  if (estimation.isOfficialUpdated) return false;
  if (
    typeof estimation.estChangePercent !== 'number' ||
    !Number.isFinite(estimation.estChangePercent)
  ) {
    return false;
  }

  const todayStr = getChinaTimeParts(nowInput).dateStr;
  if (navDate && navDate >= todayStr) return false;
  if (estimation.forDate && estimation.forDate !== todayStr) return false;

  return true;
}
