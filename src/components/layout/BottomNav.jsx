/**
 * BottomNav — 五宫格中心焦点液态玻璃底栏（持有 · 自选 · 芝麻 · 行情 · 日历）
 * - 克制版华为鸿蒙光感交互（方案 A + 整体图文微光）：
 *   1. 未读主动简报时：彻底取消绕全栏的彩色边与仅压图标的光团，改为「芝麻」图标+文字整块四周柔和背光微光 + 正下方玻璃倒角 1.5px 晴蓝冰白微光丝；
 *   2. 触摸光感微澜：点按任意底栏项时，从落点泛起一道极轻的白色/晴蓝玻璃镜面反光（380ms 轻柔散去）；
 *   3. 全程纯 GPU transform / opacity 合成动画，锁死 120FPS 性能红线。
 */

import { useMemo, useState, useCallback, useEffect, useRef, memo } from 'react';
import { TabBar } from 'glisse';
import { Wallet, Star, TrendingUp, CalendarDays } from 'lucide-react';
import { IconAdvisor } from '../ui/AppleIcons';
import useProactiveStore from '../../store/useProactiveStore';
import useSesameStore from '../../store/useSesameStore';
import { hapticNav } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const TAB_X_PCT = {
  portfolio: 10,
  watchlist: 30,
  advisor: 50,
  market: 70,
  calendar: 90,
};

function BottomNav({ activeTab, onChangeTab }) {
  // 订阅语言变化：locale 进入 useMemo 依赖，切换语言时底栏文案即时刷新
  const { locale } = useI18n();
  const unreadCount = useProactiveStore((s) => s.unreadProactiveIds?.length || 0);
  const isSesameThinking = useSesameStore((s) => Boolean(s.isThinking));
  const hasUnreadGlow = unreadCount > 0 && activeTab !== 'advisor';
  const hasAdvisorGlow = hasUnreadGlow || isSesameThinking;
  const [lightWave, setLightWave] = useState(null);
  const waveTimerRef = useRef(null);

  useEffect(
    () => () => {
      if (waveTimerRef.current) clearTimeout(waveTimerRef.current);
    },
    []
  );

  const handleTabChange = useCallback(
    (nextTab) => {
      if (nextTab !== activeTab) {
        hapticNav();
        const isLuminousPulse = nextTab === 'advisor';
        setLightWave({
          id: Date.now(),
          xPct: TAB_X_PCT[nextTab] ?? 50,
          luminous: isLuminousPulse || hasAdvisorGlow,
        });
        if (waveTimerRef.current) clearTimeout(waveTimerRef.current);
        waveTimerRef.current = setTimeout(() => setLightWave(null), 460);
      }
      onChangeTab?.(nextTab);
    },
    [activeTab, hasAdvisorGlow, onChangeTab]
  );

  const advisorAriaLabel = isSesameThinking
    ? t('nav.advisor.thinking')
    : hasUnreadGlow
      ? t('nav.advisor.unread')
      : t('nav.advisor.idle');

  const items = useMemo(
    () => [
      {
        value: 'portfolio',
        label: t('nav.portfolio'),
        icon: <Wallet strokeWidth={1.9} />,
      },
      {
        value: 'watchlist',
        label: t('nav.watchlist'),
        icon: <Star strokeWidth={1.9} />,
      },
      {
        value: 'advisor',
        label: t('nav.advisor'),
        icon: (
          <span
            className={`advisor-tab-icon-wrap ${hasAdvisorGlow ? 'has-luminous-sense' : ''}`}
            aria-label={advisorAriaLabel}
          >
            <IconAdvisor
              active={activeTab === 'advisor'}
              luminous={hasAdvisorGlow}
              size={22}
            />
          </span>
        ),
      },
      {
        value: 'market',
        label: t('nav.market'),
        icon: <TrendingUp strokeWidth={1.9} />,
      },
      {
        value: 'calendar',
        label: t('nav.calendar'),
        icon: <CalendarDays strokeWidth={1.9} />,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTab, hasAdvisorGlow, advisorAriaLabel, locale]
  );

  return (
    <div className="floating-dock-wrap">
      <div
        className={`dock-luminous-shell ${hasAdvisorGlow ? 'is-luminous' : ''} ${
          isSesameThinking ? 'is-thinking' : ''
        }`}
      >
        {/* 1. 玻璃浮岛本体（未读或思考态下，第 3 项「芝麻」图标+文字整块带四周柔和微光） */}
        <TabBar
          {...{ 'aria-label': t('nav.aria.main') }}
          items={items}
          value={activeTab}
          onValueChange={handleTabChange}
          className="yangji-glisse-tabbar yangji-glisse-tabbar-5"
        />

        {/* 2. 克制鸿蒙光感层：仅「芝麻」底边 1.5px 微光丝 + 极淡玻璃底漫射 + 轻柔触摸镜面反光（回复结束平滑淡出） */}
        <div className="dock-luminous-overlay" aria-hidden="true">
          <div className={`dock-luminous-fx ${hasAdvisorGlow ? 'is-visible' : ''}`}>
            <span className="dock-luminous-mist" />
            <span className="dock-luminous-seam" />
          </div>
          {lightWave && (
            <span
              key={lightWave.id}
              className={`dock-touch-wave ${lightWave.luminous ? 'is-luminous' : ''}`}
              style={{ left: `${lightWave.xPct}%` }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(BottomNav);
