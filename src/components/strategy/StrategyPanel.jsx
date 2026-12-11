/**
 * StrategyPanel - AI 策略分析中心（Apple iOS 26 精致分组卡片，全矢量图标、零 Emoji）
 */

import { useState, useEffect, useCallback } from 'react';
import {
  Sparkles,
  RefreshCw,
  Activity,
  ClipboardCheck,
  BellRing,
  TrendingUp,
  TrendingDown,
  Minus,
  Cpu,
  Gauge,
} from 'lucide-react';
import {
  fetchMarketDiagnosis,
  fetchOperationAdvice,
  calcStopAlert,
  fetchMarketOverview,
  isLLMConfigured,
} from '../../services/aiService';
import { fetchFundHistory } from '../../services/fundService';
import useSettingsStore from '../../store/useSettingsStore';
import AlertBadge from '../ui/AlertBadge';

export default function StrategyPanel({
  fund,
  position,
  transactions,
  onOpenSettings,
  refreshTrigger = 0,
}) {
  const apiKey = useSettingsStore((s) => s.apiKey);
  const takeProfit = useSettingsStore((s) => s.takeProfit);
  const stopLoss = useSettingsStore((s) => s.stopLoss);

  const [diagnosis, setDiagnosis] = useState(null);
  const [diagnosisLoading, setDiagnosisLoading] = useState(false);

  const [advice, setAdvice] = useState(null);
  const [adviceLoading, setAdviceLoading] = useState(false);

  const [alert, setAlert] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const fundCode = fund?.code;

  const runAnalysis = useCallback(async () => {
    if (!fund) return;
    setIsRefreshing(true);

    const [marketIndices, recentHistory] = await Promise.all([
      fetchMarketOverview(),
      fetchFundHistory(fund.code, '1m').then((h) => h || []).catch(() => []),
    ]);

    setDiagnosisLoading(true);
    try {
      const diagResult = await fetchMarketDiagnosis(fund, marketIndices, recentHistory);
      setDiagnosis(diagResult);
    } catch (err) {
      console.error('[StrategyPanel] 综合诊断失败:', err);
    }
    setDiagnosisLoading(false);

    setAdviceLoading(true);
    try {
      const advResult = await fetchOperationAdvice(
        fund,
        position,
        transactions || [],
        marketIndices,
        recentHistory
      );
      setAdvice(advResult);
    } catch (err) {
      console.error('[StrategyPanel] 操作建议失败:', err);
    }
    setAdviceLoading(false);

    setIsRefreshing(false);
  }, [fund, position, transactions]);

  useEffect(() => {
    if (!fundCode) {
      setDiagnosis(null);
      setAdvice(null);
      setAlert(null);
      return;
    }
    runAnalysis();
  }, [fundCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (refreshTrigger > 0 && fundCode) {
      runAnalysis();
    }
  }, [refreshTrigger]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!fund) {
      setAlert(null);
      return;
    }
    const costPrice = position?.costPrice || 0;
    const profitRate =
      costPrice > 0 ? ((fund.nav - costPrice) / costPrice) * 100 : 0;
    setAlert(calcStopAlert(profitRate, costPrice, fund.nav));
  }, [fund?.nav, position?.costPrice, position?.totalShares, takeProfit, stopLoss]);

  if (!fundCode) return null;

  const suggestionColors = {
    低位观察: 'suggestion-buy',
    加仓买入: 'suggestion-buy',
    持有观察: 'suggestion-hold',
    持有等待: 'suggestion-hold',
    观望等待: 'suggestion-wait',
    止盈提醒: 'suggestion-sell',
    减仓止盈: 'suggestion-sell',
    止损提醒: 'suggestion-stop',
    减仓止损: 'suggestion-stop',
  };

  const riskColors = {
    低: 'risk-low',
    中: 'risk-medium',
    高: 'risk-high',
  };

  const llmConfigured =
    Boolean(apiKey && apiKey.trim() && apiKey.trim() !== 'sk-your-deepseek-api-key-here') ||
    isLLMConfigured();

  const renderTrendIcon = (trendColor) => {
    if (trendColor === 'rise') return <TrendingUp size={15} strokeWidth={2.2} />;
    if (trendColor === 'fall') return <TrendingDown size={15} strokeWidth={2.2} />;
    return <Minus size={15} strokeWidth={2.2} />;
  };

  return (
    <div className="strategy-panel">
      {/* 面板标题 */}
      <div className="strategy-header">
        <h3 className="strategy-title">
          <Sparkles size={17} strokeWidth={2.1} className="panel-title-icon" aria-hidden="true" />
          <span>AI 策略分析中心</span>
        </h3>
        <div className="strategy-header-actions">
          {!llmConfigured && onOpenSettings && (
            <button
              type="button"
              className="strategy-config-btn"
              onClick={onOpenSettings}
            >
              配置 Key
            </button>
          )}
          <button
            type="button"
            className={`strategy-refresh-btn ${isRefreshing ? 'refreshing' : ''}`}
            onClick={runAnalysis}
            disabled={isRefreshing}
          >
            <RefreshCw
              size={13}
              strokeWidth={2.1}
              className={isRefreshing ? 'apple-spin' : ''}
              aria-hidden="true"
            />
            <span>{isRefreshing ? '分析中' : '刷新分析'}</span>
          </button>
        </div>
      </div>

      <div className="strategy-cards">
        {/* 1. 综合诊断 */}
        <div className="strategy-card card-diagnosis">
          <div className="card-header">
            <div className="card-header-left">
              <span className="card-icon-badge" aria-hidden="true">
                <Activity size={14} strokeWidth={2.1} />
              </span>
              <h4 className="card-title">综合诊断</h4>
            </div>
            {diagnosis && (
              <span className={`llm-source-badge ${diagnosis.isAI ? 'source-ai' : 'source-local'}`}>
                <Cpu size={11} strokeWidth={2.2} />
                <span>{diagnosis.isAI ? 'AI 分析' : '本地量化'}</span>
              </span>
            )}
          </div>
          <div className="card-body">
            {diagnosisLoading ? (
              <div className="card-skeleton">
                <div className="skeleton-line" style={{ height: 14, width: '58%' }} />
                <div className="skeleton-line" style={{ height: 12, width: '100%' }} />
                <div className="skeleton-line" style={{ height: 12, width: '84%' }} />
              </div>
            ) : diagnosis ? (
              <>
                <div className="trend-indicator">
                  <span className={`trend-pill trend-${diagnosis.trendColor}`}>
                    {renderTrendIcon(diagnosis.trendColor)}
                    <span>{diagnosis.trend}</span>
                  </span>
                  <div className="confidence-bar">
                    <span className="confidence-label">置信度</span>
                    <div className="confidence-track">
                      <div
                        className="confidence-fill"
                        style={{ width: `${diagnosis.confidence}%` }}
                      />
                    </div>
                    <span className="confidence-value num-tabular">{diagnosis.confidence}%</span>
                  </div>
                </div>
                <p className="diagnosis-text">{diagnosis.diagnosis}</p>
                {diagnosis.updatedAt && (
                  <span className="card-update-time num-tabular">更新于 {diagnosis.updatedAt}</span>
                )}
              </>
            ) : (
              <div className="card-empty">暂无诊断数据</div>
            )}
          </div>
        </div>

        {/* 2. 纪律与风控参考 */}
        <div className="strategy-card card-suggestion">
          <div className="card-header">
            <div className="card-header-left">
              <span className="card-icon-badge" aria-hidden="true">
                <ClipboardCheck size={14} strokeWidth={2.1} />
              </span>
              <h4 className="card-title">纪律与风控参考</h4>
            </div>
            {advice && (
              <span className={`llm-source-badge ${advice.isAI ? 'source-ai' : 'source-local'}`}>
                <Cpu size={11} strokeWidth={2.2} />
                <span>{advice.isAI ? 'AI 分析' : '本地量化'}</span>
              </span>
            )}
          </div>
          <div className="card-body">
            {adviceLoading ? (
              <div className="card-skeleton">
                <div className="skeleton-line" style={{ height: 14, width: '42%' }} />
                <div className="skeleton-line" style={{ height: 12, width: '100%' }} />
                <div className="skeleton-line" style={{ height: 12, width: '78%' }} />
              </div>
            ) : advice ? (
              <>
                <div className="suggestion-header-row">
                  <span
                    className={`suggestion-badge ${
                      suggestionColors[advice.suggestion] || 'suggestion-hold'
                    }`}
                  >
                    {advice.suggestion}
                  </span>
                  {advice.riskLevel && (
                    <span className={`risk-badge ${riskColors[advice.riskLevel] || 'risk-medium'}`}>
                      风险等级 · {advice.riskLevel}
                    </span>
                  )}
                </div>
                <p className="suggestion-detail">{advice.suggestionDetail}</p>
                {advice.updatedAt && (
                  <span className="card-update-time num-tabular">更新于 {advice.updatedAt}</span>
                )}
              </>
            ) : (
              <div className="card-empty">暂无分析参考</div>
            )}
          </div>
        </div>

        {/* 3. 止盈止损提醒 */}
        <div
          className={`strategy-card card-alert ${
            alert && alert.level !== 'normal' && alert.level !== 'no-position'
              ? 'card-alert-active'
              : ''
          }`}
        >
          <div className="card-header">
            <div className="card-header-left">
              <span className="card-icon-badge" aria-hidden="true">
                <BellRing size={14} strokeWidth={2.1} />
              </span>
              <h4 className="card-title">止盈止损提醒</h4>
            </div>
            <span className="llm-source-badge source-local">
              <Gauge size={11} strokeWidth={2.2} />
              <span>实时测算</span>
            </span>
          </div>
          <div className="card-body">
            {alert ? (
              <>
                <div className="alert-thresholds num-tabular">
                  <div className="threshold-item">
                    <span className="threshold-label">止盈线</span>
                    <span className="threshold-value text-rise">+{alert.thresholds.takeProfit}%</span>
                  </div>
                  <div className="threshold-item threshold-center">
                    <span className="threshold-label">当前收益率</span>
                    <span
                      className={`threshold-current-value ${
                        alert.profitRate >= 0 ? 'text-rise' : 'text-fall'
                      }`}
                    >
                      {alert.profitRate >= 0 ? '+' : ''}
                      {alert.profitRate}%
                    </span>
                  </div>
                  <div className="threshold-item align-right">
                    <span className="threshold-label">止损线</span>
                    <span className="threshold-value text-fall">{alert.thresholds.stopLoss}%</span>
                  </div>
                </div>

                {alert.level !== 'no-position' && (
                  <div className="alert-progress-bar">
                    <div className="alert-progress-track">
                      <div
                        className={`alert-progress-fill ${
                          alert.profitRate >= 0 ? 'fill-rise' : 'fill-fall'
                        }`}
                        style={{ width: `${alert.progressPercent}%` }}
                      />
                      <div
                        className="alert-progress-marker"
                        style={{ left: `${alert.progressPercent}%` }}
                      />
                    </div>
                    <div className="alert-progress-labels num-tabular">
                      <span className="text-fall">{alert.thresholds.stopLoss}%</span>
                      <span className="text-muted">0%</span>
                      <span className="text-rise">+{alert.thresholds.takeProfit}%</span>
                    </div>
                  </div>
                )}

                <div className="alert-message-wrapper">
                  <AlertBadge level={alert.level}>{alert.message}</AlertBadge>
                </div>
              </>
            ) : (
              <div className="card-empty">请先选择基金</div>
            )}
          </div>
        </div>
      </div>

      <p className="card-update-time" style={{ marginTop: 8, textAlign: 'center' }}>
        免责声明：以上数据与分析仅供学习与个人复盘记录，不构成任何投资建议。
      </p>
    </div>
  );
}
