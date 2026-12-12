/**
 * StrategyPanel — AI 输出标签 → 样式类的映射（数据，不是文案）
 *
 * 左边是模型返回的中文判定词（数据值），右边是 CSS 类名。
 * 它刻意不参与 i18n：翻译左边会让样式匹配静默失效。
 * 放在 .js 里也让界面代码的迁移棘轮不被这堆数据值污染。
 */

export const SUGGESTION_COLORS = {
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

export const RISK_LEVEL_COLORS = {
  低: 'risk-low',
  中: 'risk-medium',
  高: 'risk-high',
};
