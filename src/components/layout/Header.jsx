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

const TAB_TITLES = {
  portfolio: '持有',
  watchlist: '自选',
  advisor: '芝麻',
  market: '行情',
  calendar: '收益',
};

function Header({
  activeTab = 'portfolio',
  onOpenSettings,
  onRefreshAll,
  isRefreshing = false,
}) {
  const dateLabel = useMemo(() => {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
  }, []);

  const toolbarItems = useMemo(
    () => [
      [
        {
          label: isRefreshing ? '正在刷新行情' : '刷新行情',
          icon: isRefreshing ? (
            <Spinner size="sm" aria-label="刷新中" />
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
          label: '设置',
          icon: <SlidersHorizontal strokeWidth={2} />,
          onSelect: () => {
            hapticLight();
            onOpenSettings?.();
          },
        },
      ],
    ],
    [isRefreshing, onRefreshAll, onOpenSettings]
  );

  const isAdvisorTab = activeTab === 'advisor';

  return (
    <header className="stocks-topbar-wrap">
      <div className="stocks-topbar-inner">
        <div className="stocks-title-block">
          <div className="stocks-title-line">
            <h1 className="stocks-large-title">{TAB_TITLES[activeTab] || '芝麻养基'}</h1>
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
                  更新中
                </motion.span>
              )}
            </AnimatePresence>
          </div>
          <span className="stocks-date-subtitle">{dateLabel}</span>
        </div>

        {/* Glisse 原生液态玻璃双联操作胶囊（刷新 + 设置） */}
        <Toolbar
          aria-label="顶部操作栏"
          items={toolbarItems}
          className="yangji-glisse-toolbar"
        />
      </div>
    </header>
  );
}

export default memo(Header);
