/**
 * Header — 苹果 iOS 26「股市」悬浮大标题 + Glisse 原生双联液态玻璃工具胶囊 + 流体状态形变
 * - 右上角精简为「刷新 + 设置」双键胶囊（深浅色主题切换保留在设置页「外观与性能」），为顶部中央「芝麻」动态形象留出充裕空间
 * - 位于 Glisse ScrollArea 顶部渐进模糊上方：内容向上滑入时自然渐进柔化并折射于液态玻璃胶囊后
 */

import { useMemo, memo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Toolbar, Spinner } from 'glisse';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { hapticLight } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const TAB_TITLE_KEYS = {
  portfolio: 'header.title.portfolio',
  watchlist: 'header.title.watchlist',
  advisor: 'header.title.advisor',
  market: 'header.title.market',
  calendar: 'header.title.calendar',
};

/** 大标题日期：固定按中国时区（+8）算交易日，但按当前语言格式化 */
function formatMarketDate(locale) {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(d);
  } catch {
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  }
}

function Header({
  activeTab = 'portfolio',
  onOpenSettings,
  onRefreshAll,
  isRefreshing = false,
}) {
  // 订阅语言变化：切换语言时标题、工具栏与日期一起刷新
  const { locale } = useI18n();
  const dateLabel = useMemo(() => formatMarketDate(locale), [locale]);

  const toolbarItems = useMemo(
    () => [
      [
        {
          label: isRefreshing ? t('header.refreshing') : t('header.refresh'),
          icon: isRefreshing ? (
            <Spinner size="sm" {...{ 'aria-label': t('header.ariaRefreshing') }} />
          ) : (
            <RefreshCw strokeWidth={2} />
          ),
          disabled: isRefreshing,
          onSelect: () => {
            hapticLight();
            onRefreshAll?.();
          },
        },
        {
          label: t('header.settings'),
          icon: <SlidersHorizontal strokeWidth={2} />,
          onSelect: () => {
            hapticLight();
            onOpenSettings?.();
          },
        },
      ],
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isRefreshing, onRefreshAll, onOpenSettings, locale]
  );

  const isAdvisorTab = activeTab === 'advisor';

  return (
    <header className="stocks-topbar-wrap">
      <div className="stocks-topbar-inner">
        <div className="stocks-title-block">
          <div className="stocks-title-line">
            <h1 className="stocks-large-title">
              {TAB_TITLE_KEYS[activeTab] ? t(TAB_TITLE_KEYS[activeTab]) : t('app.name')}
            </h1>
            <AnimatePresence>
              {isRefreshing && !isAdvisorTab && (
                <motion.span
                  layout
                  initial={{ opacity: 0, scale: 0.72, width: 0 }}
                  animate={{ opacity: 1, scale: 1, width: 'auto' }}
                  exit={{ opacity: 0, scale: 0.72, width: 0 }}
                  transition={{ type: 'spring', duration: 0.34, bounce: 0.14 }}
                  className="fluid-status-capsule"
                >
                  {t('header.updating')}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
          <span className="stocks-date-subtitle">{dateLabel}</span>
        </div>

        {/* Glisse 原生液态玻璃双联操作胶囊（刷新 + 设置） */}
        <Toolbar
          {...{ 'aria-label': t('header.ariaToolbar') }}
          items={toolbarItems}
          className="yangji-glisse-toolbar"
        />
      </div>
    </header>
  );
}

export default memo(Header);
