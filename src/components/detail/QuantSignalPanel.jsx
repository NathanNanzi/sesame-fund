/**
 * QuantSignalPanel — 基金详情页「持仓与AI」内嵌量化实盘信号面板（策略反哺软件闭环）
 * 读取 useStrategyStore 中所有已启用的自建 AI 量化策略，用真实复权净值 + 盘中实时估值 + 持有天数，
 * 确定性计算该基金今日处于：触发加仓 / 触发止盈 / 7天锁定拦截 / 今日观望
 */

import { useState, useEffect, useMemo } from 'react';
import { Activity, ShieldAlert, TrendingUp, TrendingDown, MinusCircle } from 'lucide-react';
import useStrategyStore from '../../store/useStrategyStore';
import { t, useI18n } from '../../i18n';
import useTradeStore from '../../store/useTradeStore';
import { fetchQuantAdjustedHistory } from '../../services/quantHistoryService';
import { evaluateStrategyDailySignal } from '../../utils/quantBacktestEngine';
import { calcAvgHoldingDays } from '../../utils/tradeEngine';
import { isValidLiveEstimation } from '../../utils/marketHours';

export default function QuantSignalPanel({ fund, estimation, position, accountId = 'all' }) {
  // 订阅语言变化：切换语言时本组件文案即时刷新
  useI18n();
  const enabledMap = useStrategyStore((s) => s.enabledMap);
  const customStrategies = useStrategyStore((s) => s.customStrategies);
  const getActiveQuantStrategies = useStrategyStore((s) => s.getActiveQuantStrategies);
  const transactions = useTradeStore((s) => s.transactions);

  const quantStrategies = useMemo(
    () => getActiveQuantStrategies(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabledMap, customStrategies, getActiveQuantStrategies]
  );

  const [history, setHistory] = useState([]);

  useEffect(() => {
    if (!fund?.code || quantStrategies.length === 0) return;
    let alive = true;
    fetchQuantAdjustedHistory(fund.code)
      .then((res) => {
        if (alive && res?.ok) setHistory(res.points);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [fund?.code, quantStrategies.length]);

  const avgHoldingDays = useMemo(() => {
    if (!fund?.code) return 999;
    const buyTxs = transactions.filter(
      (tx) =>
        tx.fundCode === fund.code &&
        (accountId === 'all' || (tx.accountId || 'alipay') === accountId) &&
        tx.type === 'buy' &&
        tx.status === 'confirmed'
    );
    return buyTxs.length > 0 ? Math.max(0, calcAvgHoldingDays(buyTxs)) : 999;
  }, [fund?.code, transactions, accountId]);

  if (quantStrategies.length === 0 || !fund?.code) return null;

  const hasEst = isValidLiveEstimation(estimation, fund?.navDate || '');
  const liveNav =
    hasEst && Number(estimation?.estNav) > 0
      ? Number(estimation.estNav)
      : Number(fund.nav) || 0;
  const liveChangePct =
    hasEst
      ? estimation.estChangePercent
      : typeof fund.dailyChange === 'number'
        ? fund.dailyChange
        : 0;

  return (
    <div className="holdings-panel-card quant-signal-card">
      <div className="quant-signal-head">
        <div className="quant-signal-title-row">
          <Activity size={14} className="text-accent" />
          <h4 className="info-card-title" style={{ margin: 0 }}>
            {t('qs.title')}
          </h4>
        </div>
        <span className="quant-signal-count num-tabular">{t('qs.active', { count: quantStrategies.length })}</span>
      </div>

      <div className="quant-signal-list">
        {quantStrategies.map((st) => {
          const evalRes = evaluateStrategyDailySignal({
            dsl: st.quantDsl,
            history,
            liveNav,
            liveChangePct,
            position,
            avgHoldingDays,
          });
          const tone = evalRes.signal;
          const Icon =
            tone === 'buy'
              ? TrendingUp
              : tone === 'sell'
                ? TrendingDown
                : tone === 'blocked_7d'
                  ? ShieldAlert
                  : MinusCircle;

          return (
            <div key={st.id} className={`quant-signal-item is-${tone}`}>
              <div className="quant-signal-item-top">
                <span className="quant-signal-name">{st.name}</span>
                <span className={`quant-signal-badge is-${tone}`}>
                  <Icon size={11} />
                  <span>{evalRes.label}</span>
                </span>
              </div>
              <p className="quant-signal-reason num-tabular">{evalRes.reason}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
