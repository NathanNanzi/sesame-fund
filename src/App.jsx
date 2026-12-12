/**
 * App.jsx — 养基助手 v2.4 (Glisse 液态玻璃 + 真·上下渐进模糊 + 7项流体微交互)
 * - 顶部/底部渐进模糊由 Glisse 原生 <ScrollArea bar={76} foot={88}> 像素级渐变滤镜提供
 * - 顶栏 Toolbar 胶囊与底栏 TabBar 悬浮液态玻璃胶囊与其完美共存
 * - 详情页支持共享原点无缝展开与反向收缩归位
 * - 设置 / 批量调仓使用 Glisse 原生阻尼弹性液态玻璃 Sheet
 */

import { useState, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import { Toaster, toast } from 'sonner';
import Header from './components/layout/Header';
import BottomNav from './components/layout/BottomNav';
import ProgressiveBlur from './components/ui/ProgressiveBlur';
import FpsHud from './components/ui/FpsHud';
import PortfolioHomeView from './components/portfolio/PortfolioHomeView';
// 首屏只装载「持有」首页：其余 4 个 tab、全部子页面与弹窗按需加载（路由级 lazy）。
// 千万级用户里大头是千元安卓机 + 弱网，首屏 JS 每少 100KB 都是真实体感收益。
const ProfitAnalysisPage = lazy(() => import('./components/portfolio/ProfitAnalysisPage'));
const WatchlistView = lazy(() => import('./components/watchlist/WatchlistView'));
const AdvisorView = lazy(() => import('./components/advisor/AdvisorView'));
const MarketView = lazy(() => import('./components/market/MarketView'));
const ProfitCalendarView = lazy(() => import('./components/calendar/ProfitCalendarView'));
const FundDetailPage = lazy(() => import('./components/detail/FundDetailPage'));
const IndexDetailPage = lazy(() => import('./components/market/IndexDetailPage'));
const SectorDetailPage = lazy(() => import('./components/market/SectorDetailPage'));
const ImportPositionModal = lazy(() => import('./components/portfolio/ImportPositionModal'));
const BatchTradeModal = lazy(() => import('./components/portfolio/BatchTradeModal'));
const HistoricalPnlModal = lazy(() => import('./components/portfolio/HistoricalPnlModal'));
const SettingsPage = lazy(() => import('./components/settings/SettingsPage'));
import useFundStore from './store/useFundStore';
import useTradeStore from './store/useTradeStore';
import useAccountStore from './store/useAccountStore';
import useSettingsStore from './store/useSettingsStore';
import useStrategyStore from './store/useStrategyStore';
import useProactiveStore, {
  buildNativeWatchdogPolicySnapshot,
} from './store/useProactiveStore';
import useChatStore from './store/useChatStore';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { hapticSuccess, hapticSelection } from './utils/haptics';
import { prefetchDeferredChunks } from './utils/prefetchTabs';
import { fetchFundInfo } from './services/fundService';
import { batchFetchFundBasic, fetchFundEstimation } from './services/fundProfileService';
import { fetchAllMarketIndices, fetchSectorRankList } from './services/marketDataService';
import {
  scanPortfolioQuantSignals,
  evaluateProactiveInsights,
  getChinaClock,
} from './services/proactiveAgentEngine';
import {
  withProactivePatrolLock,
  runPortfolioDecisionPatrol,
  runPrimaryIntelPatrol,
  runProactiveCompanionCheckIn,
  runIntradayWatchPatrol,
} from './services/proactiveIntelRunner';
import {
  registerSesameLiveTapHandler,
  setAppBackgroundState,
  syncBackgroundWatchdog,
  consumeNativeWatchdogQuotaDelta,
} from './utils/sesameLiveActivity';
import {
  captureTabScrollAnchor,
  resolveTabRestoreTarget,
  shouldRecordScrollEvent,
} from './utils/advisorScrollAnchor';
import {
  initMobileStatusBar,
  initIosKeyboardOffset,
  registerBackButtonHandler,
  registerIosEdgeSwipeBack,
  dispatchTopBackHandler,
  getBackStackIds,
  getBackStackSize,
  resolveEdgeSwipeBackAction,
} from './utils/mobileInit';
import { requestNativeMaxRefreshRate } from './utils/displayRefresh';
import {
  notifyPendingScheduledOrders,
  syncQuantWindowNotification,
  notifyProactiveSignal,
  registerNotificationTapHandler,
} from './utils/notificationHelper';

const DEFAULT_FUNDS = ['000001', '161725', '005827'];

export default function App() {
  const { funds, addFund, batchUpdateFunds, updateFundData, batchSetEstimations } = useFundStore();
  const transactions = useTradeStore((s) => s.transactions);
  const getHeldFundCodes = useTradeStore((s) => s.getHeldFundCodes);
  const effectiveTheme = useSettingsStore((s) => s.effectiveTheme);
  const motionFps = useSettingsStore((s) => s.motionFps);
  const showFpsHud = useSettingsStore((s) => s.showFpsHud);
  const syncSystemTheme = useSettingsStore((s) => s.syncSystemTheme);

  const [activeTab, setActiveTab] = useState('portfolio');
  const [visitedTabs, setVisitedTabs] = useState(() => new Set(['portfolio']));

  const [detailFund, setDetailFund] = useState(null);
  const [detailIndex, setDetailIndex] = useState(null);
  const [detailSector, setDetailSector] = useState(null);
  const [profitAnalysisOpen, setProfitAnalysisOpen] = useState(false);
  const [importModal, setImportModal] = useState(null);
  const [batchTradeCtx, setBatchTradeCtx] = useState(null);
  const [historicalPnlCtx, setHistoricalPnlCtx] = useState(null);
  const [pendingAdvisorLaunch, setPendingAdvisorLaunch] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSubPage, setSettingsSubPage] = useState('root');
  const [strategyRefreshKey, setStrategyRefreshKey] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const settingsOpenRef = useRef(settingsOpen);
  const settingsSubPageRef = useRef(settingsSubPage);
  const importModalRef = useRef(importModal);
  const batchTradeRef = useRef(batchTradeCtx);
  const historicalPnlRef = useRef(historicalPnlCtx);
  const detailFundRef = useRef(detailFund);
  const detailSectorRef = useRef(detailSector);
  const detailIndexRef = useRef(detailIndex);
  const profitAnalysisOpenRef = useRef(profitAnalysisOpen);
  const activeTabRef = useRef(activeTab);
  const committedTabRef = useRef(activeTab);
  const isRestoringScrollRef = useRef(false);
  const forceAdvisorBottomRef = useRef(false);
  const lastBackPressRef = useRef(0);
  const mainScrollRef = useRef(null);
  const tabScrollTopRef = useRef({});
  const advisorScrollAnchorRef = useRef(null);

  settingsOpenRef.current = settingsOpen;
  settingsSubPageRef.current = settingsSubPage;
  importModalRef.current = importModal;
  batchTradeRef.current = batchTradeCtx;
  historicalPnlRef.current = historicalPnlCtx;
  detailFundRef.current = detailFund;
  detailSectorRef.current = detailSector;
  detailIndexRef.current = detailIndex;
  profitAnalysisOpenRef.current = profitAnalysisOpen;
  activeTabRef.current = activeTab;

  const handleChangeTab = useCallback((nextTab, opts = {}) => {
    const scroller = mainScrollRef.current;
    const prevTab = activeTabRef.current;
    if (nextTab === prevTab) {
      if (nextTab === 'advisor' && opts?.forceBottom && scroller) {
        scroller.scrollTop = scroller.scrollHeight;
        tabScrollTopRef.current.advisor = scroller.scrollTop;
        const activeSession = useChatStore.getState().getActiveSession();
        advisorScrollAnchorRef.current = captureTabScrollAnchor({
          tab: 'advisor',
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          sessionId: activeSession?.id || '',
          messageCount: activeSession?.messages?.length || 0,
        });
      }
      return;
    }

    if (
      scroller &&
      prevTab &&
      shouldRecordScrollEvent({
        isRestoring: isRestoringScrollRef.current,
        committedTab: committedTabRef.current,
        activeTab: prevTab,
      })
    ) {
      tabScrollTopRef.current[prevTab] = scroller.scrollTop;
      if (prevTab === 'advisor') {
        const activeSession = useChatStore.getState().getActiveSession();
        advisorScrollAnchorRef.current = captureTabScrollAnchor({
          tab: 'advisor',
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          sessionId: activeSession?.id || '',
          messageCount: activeSession?.messages?.length || 0,
        });
      }
    }

    // 切换期间立即冻结 onScroll 写入，杜绝旧 Tab 惯性滚动或 WebView display:none 布局重置覆写锚点为 0
    isRestoringScrollRef.current = true;
    if (nextTab === 'advisor' && opts?.forceBottom) {
      forceAdvisorBottomRef.current = true;
    }
    setActiveTab(nextTab);
    setVisitedTabs((prev) => {
      if (prev.has(nextTab)) return prev;
      const copy = new Set(prev);
      copy.add(nextTab);
      return copy;
    });
  }, []);

  // 跨 Tab 滚动锚点精确恢复（兼顾 Android WebView 布局延迟与芝麻聊天页默认贴底/离开位记忆）
  useLayoutEffect(() => {
    const scroller = mainScrollRef.current;
    committedTabRef.current = activeTab;
    if (!scroller) {
      isRestoringScrollRef.current = false;
      forceAdvisorBottomRef.current = false;
      return undefined;
    }

    isRestoringScrollRef.current = true;
    let userInterrupted = false;
    let raf1 = 0;
    let raf2 = 0;
    let timer1 = 0;
    let timer2 = 0;

    const releaseGuard = () => {
      isRestoringScrollRef.current = false;
      forceAdvisorBottomRef.current = false;
    };

    const onUserTouch = () => {
      userInterrupted = true;
      releaseGuard();
    };

    const applyTarget = () => {
      if (userInterrupted || !mainScrollRef.current || activeTabRef.current !== activeTab) {
        return false;
      }
      const el = mainScrollRef.current;
      const advisorSession = activeTab === 'advisor' ? useChatStore.getState().getActiveSession() : null;
      const plan = resolveTabRestoreTarget({
        tab: activeTab,
        savedTop: tabScrollTopRef.current[activeTab] || 0,
        advisorAnchor: advisorScrollAnchorRef.current,
        advisorSessionId: advisorSession?.id || '',
        advisorMessageCount: advisorSession?.messages?.length || 0,
        forceAdvisorBottom: forceAdvisorBottomRef.current,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      });

      const desiredTop = plan.mode === 'bottom' ? el.scrollHeight : plan.targetTop;
      if (Math.abs(el.scrollTop - desiredTop) > 1 || (plan.mode === 'bottom' && el.scrollHeight > el.clientHeight)) {
        el.scrollTop = desiredTop;
      }
      if (activeTab === 'advisor' && el.scrollHeight > el.clientHeight) {
        tabScrollTopRef.current.advisor = el.scrollTop;
        advisorScrollAnchorRef.current = captureTabScrollAnchor({
          tab: 'advisor',
          scrollTop: el.scrollTop,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          sessionId: advisorSession?.id || '',
          messageCount: advisorSession?.messages?.length || 0,
        });
      }
      return plan.needsLayoutSettle || plan.mode === 'bottom';
    };

    scroller.addEventListener('touchstart', onUserTouch, { passive: true, once: true });
    scroller.addEventListener('pointerdown', onUserTouch, { passive: true, once: true });
    scroller.addEventListener('wheel', onUserTouch, { passive: true, once: true });

    applyTarget();
    raf1 = window.requestAnimationFrame(() => {
      applyTarget();
      raf2 = window.requestAnimationFrame(() => {
        const keepSettling = applyTarget();
        if (!keepSettling && activeTab !== 'advisor') {
          releaseGuard();
        }
      });
    });

    timer1 = window.setTimeout(() => {
      applyTarget();
      if (activeTab !== 'advisor') {
        releaseGuard();
      }
    }, 80);

    timer2 = window.setTimeout(() => {
      applyTarget();
      releaseGuard();
    }, 180);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      scroller.removeEventListener('touchstart', onUserTouch);
      scroller.removeEventListener('pointerdown', onUserTouch);
      scroller.removeEventListener('wheel', onUserTouch);
      releaseGuard();
    };
  }, [activeTab]);

  const showToast = useCallback((msg) => {
    if (!msg) return;
    toast(msg, { duration: 2200 });
  }, []);

  // 全局被动滚动守卫：滚动长列表期间临时挂起顶/底栏昂贵的 SVG feDisplacementMap 像素扭曲，停滚 140ms 后无缝恢复；
  // 零 React 状态重渲染，确保开启 SVG 边缘扭曲时滑动列表照样稳锁 120FPS
  useEffect(() => {
    let scrollTimer = 0;
    const root = document.documentElement;

    const markScrolling = () => {
      if (root.getAttribute('data-scrolling') !== '1') {
        root.setAttribute('data-scrolling', '1');
      }
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        root.removeAttribute('data-scrolling');
      }, 140);
    };

    document.addEventListener('scroll', markScrolling, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', markScrolling, { capture: true });
      if (scrollTimer) clearTimeout(scrollTimer);
      root.removeAttribute('data-scrolling');
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => syncSystemTheme();
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, [syncSystemTheme]);

  const refreshAllMarketData = useCallback(
    async (force = false, silent = false) => {
      setIsRefreshing(true);
      try {
        const currentFunds = useFundStore.getState().funds;
        const heldCodes = useTradeStore.getState().getHeldFundCodes('all');
        const allCodes = Array.from(
          new Set([...currentFunds.map((f) => f.code), ...heldCodes])
        );

        if (allCodes.length === 0) {
          setIsRefreshing(false);
          return;
        }

        const basicMap = await batchFetchFundBasic(allCodes);
        if (Object.keys(basicMap).length > 0) {
          batchUpdateFunds(basicMap);
        }

        const latestFunds = useFundStore.getState().funds;
        const latestMap = new Map(latestFunds.map((f) => [f.code, f]));

        const missingCodes = allCodes.filter(
          (code) => !basicMap[code] && (!latestMap.get(code) || !latestMap.get(code).nav)
        );
        if (missingCodes.length > 0) {
          await Promise.all(
            missingCodes.map(async (code) => {
              const info = await fetchFundInfo(code);
              if (info) {
                if (latestMap.has(code)) updateFundData(code, info);
                else addFund(info);
              }
            })
          );
        } else if (!Object.keys(basicMap).length) {
          await Promise.all(
            allCodes.map(async (code) => {
              const info = await fetchFundInfo(code);
              if (info) updateFundData(code, info);
            })
          );
        }

        const updatedFundsMap = new Map(
          useFundStore.getState().funds.map((f) => [f.code, f])
        );
        const estMap = {};
        const batchSize = 6;
        for (let i = 0; i < allCodes.length; i += batchSize) {
          const slice = allCodes.slice(i, i + batchSize);
          await Promise.all(
            slice.map(async (code) => {
              const f = updatedFundsMap.get(code) || basicMap[code];
              const est = await fetchFundEstimation(
                code,
                f?.nav || 0,
                f?.navDate || '',
                force
              ).catch(() => null);
              if (est) estMap[code] = est;
            })
          );
        }
        if (Object.keys(estMap).length > 0) {
          batchSetEstimations(estMap);
        }

        // 到点检查定时加减仓计划：自动生成待确认模拟账单并推送本地通知提醒复核
        const latestFundsObj = Object.fromEntries(
          useFundStore.getState().funds.map((f) => [f.code, f])
        );
        const createdPending = useTradeStore
          .getState()
          .materializeDueScheduledOrders(latestFundsObj);
        if (createdPending.length > 0) {
          notifyPendingScheduledOrders(createdPending);
          showToast(t('app.pendingCreated', { count: createdPending.length }));
        }

        // 零 Token 静默扫描持仓量化策略实时信号，并在打扰预算内推送高优本地通知
        const proactiveState = useProactiveStore.getState();
        if (proactiveState.enabled) {
          const quantSignals = await scanPortfolioQuantSignals({
            funds: useFundStore.getState().funds,
            estimations: useFundStore.getState().estimations,
            transactions: useTradeStore.getState().transactions,
            activeStrategies: useStrategyStore.getState().getActiveStrategies(),
            selectedAccountId: 'all',
          }).catch(() => ({}));
          proactiveState.setQuantSignalsByFund(quantSignals);

          const insights = evaluateProactiveInsights({
            funds: useFundStore.getState().funds,
            estimations: useFundStore.getState().estimations,
            transactions: useTradeStore.getState().transactions,
            dcaPlans: useTradeStore.getState().dcaPlans,
            pendingOrders: useTradeStore.getState().pendingOrders,
            historicalPnl: useTradeStore.getState().historicalPnl,
            accounts: useAccountStore.getState().accounts,
            selectedAccountId: 'all',
            settings: useSettingsStore.getState(),
            quantSignalsByFund: quantSignals,
            proactivePrefs: proactiveState,
          });
          const clock = getChinaClock();
          const isOffHours = !clock.isWeekday || clock.hour >= 21 || clock.hour < 8;
          const latestProactive = useProactiveStore.getState();
          const pushCandidate = insights.find(
            (it) =>
              it.notifiable &&
              latestProactive.canPushNotification(it.key, {
                isCriticalStatutory: false,
                isOffHours,
              })
          );
          if (pushCandidate) {
            const nowMs = Date.now();
            const quota = useProactiveStore.getState().tryConsumeProactiveQuota({
              channel: 'insight_notif',
              slotKey: pushCandidate.key,
              nowMs,
            });
            if (quota.allowed) {
              const pushed = await notifyProactiveSignal(pushCandidate);
              if (pushed) {
                useProactiveStore.getState().markNotified(pushCandidate.key, nowMs);
              } else {
                useProactiveStore.getState().rollbackConsumedQuota(quota.rollbackToken);
              }
            }
          }

          // 优先级串行主动巡检（全局互斥锁）：账本决策（7天费率/尾盘行动单/晚间净值日结/定投护航/结构排雷）> 技术看盘 > 异动陪伴 > 一手快讯（≤25%子配额）
          withProactivePatrolLock(async () => {
            const visible = activeTabRef.current === 'advisor';
            await runPortfolioDecisionPatrol({ isAdvisorVisible: visible }).catch(() => {});
            await runIntradayWatchPatrol({ isAdvisorVisible: visible }).catch(() => {});
            await runProactiveCompanionCheckIn({ isAdvisorVisible: visible }).catch(() => {});
            await runPrimaryIntelPatrol({ force: false, isAdvisorVisible: visible }).catch(() => {});
          });
        }

        if (!silent) {
          showToast(t('app.navUpdated'));
        }
      } catch (err) {
        console.warn('[App] refresh estimates failed:', err);
      }
      setIsRefreshing(false);
    },
    [addFund, batchSetEstimations, batchUpdateFunds, showToast, updateFundData]
  );

  useEffect(() => initIosKeyboardOffset(), []);

  // 首屏渲染完成后，浏览器空闲时低优先级预取其余 tab 与子页面：
  // 首屏 JS 变小（更快），切 tab 时 chunk 已在缓存（零等待），两者同时成立。
  useEffect(() => prefetchDeferredChunks({ includeSubpages: true }), []);

  // iOS 原生左侧边缘交互式跟手滑动返回（覆盖全部子页与模态返回栈，零影响 Android）
  useEffect(() => {
    return registerIosEdgeSwipeBack({
      canGoBack: () =>
        getBackStackSize() > 0 ||
        Boolean(
          settingsOpenRef.current ||
            historicalPnlRef.current ||
            batchTradeRef.current ||
            importModalRef.current ||
            detailFundRef.current ||
            profitAnalysisOpenRef.current ||
            detailSectorRef.current ||
            detailIndexRef.current
        ),
      onTriggerHaptic: () => hapticSelection(),
      onBack: (mode) => {
        if (mode === 'check') {
          return resolveEdgeSwipeBackAction({
            backStackIds: getBackStackIds(),
            hasHistoricalPnl: Boolean(historicalPnlRef.current),
            hasBatchTrade: Boolean(batchTradeRef.current),
            hasImportModal: Boolean(importModalRef.current),
            settingsOpen: Boolean(settingsOpenRef.current),
            settingsSubPage: settingsSubPageRef.current || 'root',
            hasDetailFund: Boolean(detailFundRef.current),
            hasProfitAnalysis: Boolean(profitAnalysisOpenRef.current),
            hasDetailSector: Boolean(detailSectorRef.current),
            hasDetailIndex: Boolean(detailIndexRef.current),
          });
        }
        if (dispatchTopBackHandler()) return;
        if (historicalPnlRef.current) {
          setHistoricalPnlCtx(null);
          return;
        }
        if (batchTradeRef.current) {
          setBatchTradeCtx(null);
          return;
        }
        if (importModalRef.current) {
          setImportModal(null);
          return;
        }
        if (settingsOpenRef.current) {
          if (settingsSubPageRef.current && settingsSubPageRef.current !== 'root') {
            settingsSubPageRef.current = 'root';
            setSettingsSubPage('root');
          } else {
            settingsOpenRef.current = false;
            settingsSubPageRef.current = 'root';
            setSettingsOpen(false);
            setSettingsSubPage('root');
          }
          return;
        }
        if (detailFundRef.current) {
          setDetailFund(null);
          return;
        }
        if (profitAnalysisOpenRef.current) {
          setProfitAnalysisOpen(false);
          return;
        }
        if (detailSectorRef.current) {
          setDetailSector(null);
          return;
        }
        if (detailIndexRef.current) {
          setDetailIndex(null);
        }
      },
    });
  }, []);

  useEffect(() => {
    initMobileStatusBar(useSettingsStore.getState().effectiveTheme);
    requestNativeMaxRefreshRate();

    const unregister = registerBackButtonHandler(() => {
      if (historicalPnlRef.current) {
        setHistoricalPnlCtx(null);
        return 'handled';
      }
      if (batchTradeRef.current) {
        setBatchTradeCtx(null);
        return 'handled';
      }
      if (importModalRef.current) {
        setImportModal(null);
        return 'handled';
      }
      if (settingsOpenRef.current) {
        if (settingsSubPageRef.current && settingsSubPageRef.current !== 'root') {
          settingsSubPageRef.current = 'root';
          setSettingsSubPage('root');
        } else {
          settingsOpenRef.current = false;
          settingsSubPageRef.current = 'root';
          setSettingsOpen(false);
          setSettingsSubPage('root');
        }
        return 'handled';
      }
      if (detailFundRef.current) {
        setDetailFund(null);
        return 'handled';
      }
      if (profitAnalysisOpenRef.current) {
        setProfitAnalysisOpen(false);
        return 'handled';
      }
      if (detailSectorRef.current) {
        setDetailSector(null);
        return 'handled';
      }
      if (detailIndexRef.current) {
        setDetailIndex(null);
        return 'handled';
      }
      if (activeTabRef.current !== 'portfolio') {
        handleChangeTab('portfolio');
        return 'handled';
      }
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        return 'exit';
      }
      lastBackPressRef.current = now;
      showToast(t('app.exitConfirm'));
      return 'handled';
    });

    // 监听 OPPO 流体云 / 后台任务完成提醒点击，直达对应「芝麻」会话；同步前后台状态
    let removeLiveTap = () => {};
    registerSesameLiveTapHandler(({ sessionId }) => {
      if (sessionId) {
        useChatStore.getState().selectSession(sessionId);
      }
      setSettingsOpen(false);
      setDetailFund(null);
      setDetailIndex(null);
      setDetailSector(null);
      setProfitAnalysisOpen(false);
      handleChangeTab('advisor', { forceBottom: true });
    }).then((fn) => {
      removeLiveTap = fn;
    });

    let appStateHandle = null;
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        setAppBackgroundState(!isActive);
        if (isActive) {
          withProactivePatrolLock(async () => {
            // 回前台第一时间合并 Android 原生后台 Watchdog 已消耗额度，严防双端额度叠加超限
            const delta = await consumeNativeWatchdogQuotaDelta().catch(() => null);
            if (delta) {
              useProactiveStore.getState().reconcileNativeQuotaUsage(delta);
            }
            const visible = activeTabRef.current === 'advisor';
            await runPortfolioDecisionPatrol({ isAdvisorVisible: visible }).catch(() => {});
            await runProactiveCompanionCheckIn({ isAdvisorVisible: visible }).catch(() => {});
          });
        }
      })
        .then((h) => {
          appStateHandle = h;
        })
        .catch(() => {});
    }

    return () => {
      unregister();
      removeLiveTap();
      appStateHandle?.remove?.();
    };
  }, [handleChangeTab, showToast]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      if (useFundStore.getState().funds.length === 0) {
        const results = await Promise.all(
          DEFAULT_FUNDS.map((code) => fetchFundInfo(code).catch(() => null))
        );
        if (!cancelled) {
          results.filter(Boolean).forEach((f) => addFund(f));
        }
      }
      if (!cancelled) {
        await refreshAllMarketData(false, true);
      }
    }
    init();

    const warmTimer = setTimeout(async () => {
      if (cancelled) return;
      fetchAllMarketIndices().catch(() => {});
      fetchSectorRankList('hy2', 'down', 30).catch(() => {});
      // 启动时先合并原生 Watchdog 后台已消耗额度，再同步最新策略与计数镜像回原生层
      const delta = await consumeNativeWatchdogQuotaDelta().catch(() => null);
      if (delta && !cancelled) {
        useProactiveStore.getState().reconcileNativeQuotaUsage(delta);
      }
      if (cancelled) return;
      const p = useProactiveStore.getState();
      const hasQuota = Boolean(p.enabled && Number(p.dailyChatLimit ?? 6) > 0);
      syncQuantWindowNotification(
        Boolean(hasQuota && p.quantWindowEnabled),
        p.quantWindowTime || '14:35'
      ).catch(() => {});
      syncBackgroundWatchdog(buildNativeWatchdogPolicySnapshot(p)).catch(() => {});
    }, 600);

    // 实时镜像同步：当用户修改每日上限/免打扰/开关或发出新主动消息时，立即同步至 Android 原生 Watchdog 与本地定时通知
    let lastPolicyFingerprint = '';
    let lastQuantFingerprint = '';
    const unsubscribeProactiveSync = useProactiveStore.subscribe((state) => {
      const snap = buildNativeWatchdogPolicySnapshot(state);
      const fp = JSON.stringify(snap);
      if (fp !== lastPolicyFingerprint) {
        lastPolicyFingerprint = fp;
        syncBackgroundWatchdog(snap).catch(() => {});
      }
      const quantOn = Boolean(state.enabled && snap.dailyChatLimit > 0 && state.quantWindowEnabled);
      const quantFp = `${quantOn}|${state.quantWindowTime || '14:35'}`;
      if (quantFp !== lastQuantFingerprint) {
        lastQuantFingerprint = quantFp;
        syncQuantWindowNotification(quantOn, state.quantWindowTime || '14:35').catch(() => {});
      }
    });

    const unregisterNotifTap = registerNotificationTapHandler((extra) => {
      if (!extra) return;
      if (extra.action === 'open_advisor_inbox') {
        setDetailFund(null);
        setProfitAnalysisOpen(false);
        handleChangeTab('advisor', { forceBottom: true });
        useProactiveStore.getState().clearUnreadProactive();
      } else if (extra.action === 'open_fund' && extra.fundCode) {
        const hit = useFundStore.getState().funds.find((f) => f.code === extra.fundCode);
        if (hit) setDetailFund(hit);
      } else if (extra.action === 'ask_advisor' && extra.prompt) {
        handleChangeTab('advisor', { forceBottom: true });
        setPendingAdvisorLaunch({ prompt: extra.prompt, ts: Date.now() });
      } else {
        handleChangeTab('portfolio');
      }
    });

    const timer = setInterval(() => {
      refreshAllMarketData(false, true);
    }, 60 * 1000);

    return () => {
      cancelled = true;
      clearTimeout(warmTimer);
      clearInterval(timer);
      unsubscribeProactiveSync?.();
      unregisterNotifTap?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const heldCodes = getHeldFundCodes('all');
    const existingSet = new Set(funds.map((f) => f.code));
    const missing = heldCodes.filter((code) => !existingSet.has(code));
    if (missing.length === 0) return;

    Promise.all(missing.map((code) => fetchFundInfo(code).catch(() => null))).then((list) => {
      list.filter(Boolean).forEach((info) => addFund(info));
      refreshAllMarketData(false, true);
    });
  }, [transactions]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOpenImport = useCallback((tab = 'manual', fund = null) => {
    setImportModal({ tab, fund });
  }, []);

  const handleCloseImport = useCallback(() => {
    setImportModal(null);
  }, []);

  const handleOpenSettings = useCallback((initialSub = 'root') => {
    const nextSub = typeof initialSub === 'string' ? initialSub : 'root';
    setSettingsSubPage(nextSub);
    setSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    setSettingsSubPage('root');
  }, []);

  const handleRefreshManual = useCallback(() => {
    refreshAllMarketData(true, false);
  }, [refreshAllMarketData]);

  const handleImported = useCallback(
    (msg) => {
      hapticSuccess();
      showToast(msg || t('app.positionSaved'));
      refreshAllMarketData(true, true);
    },
    [refreshAllMarketData, showToast]
  );

  const handleLedgerChanged = useCallback(
    (msg, undoSnapshot = null) => {
      if (msg) {
        if (undoSnapshot) {
          toast(msg, {
            duration: 4200,
            action: {
              label: t('app.undo'),
              onClick: () => {
                hapticSuccess();
                useTradeStore.getState().restoreUndoSnapshot(undoSnapshot);
                toast(t('app.undone'), { duration: 2200 });
              },
            },
          });
        } else {
          showToast(msg);
        }
      }
      refreshAllMarketData(true, true);
    },
    [refreshAllMarketData, showToast]
  );

  const handleOpenBatchTrade = useCallback((holdings = [], accountId = 'alipay', initialTab = 'manual') => {
    setBatchTradeCtx({ holdings, accountId, initialTab });
  }, []);

  const handleCloseBatchTrade = useCallback(() => {
    setBatchTradeCtx(null);
  }, []);

  const handleOpenHistoricalPnl = useCallback((accountId = 'alipay') => {
    setHistoricalPnlCtx({ accountId });
  }, []);

  const handleAskAdvisor = useCallback(
    (payload) => {
      setDetailFund(null);
      setProfitAnalysisOpen(false);
      setHistoricalPnlCtx(null);
      handleChangeTab('advisor', { forceBottom: true });
      setPendingAdvisorLaunch({ ...payload, ts: Date.now() });
    },
    [handleChangeTab]
  );

  const handleConsumeAdvisorLaunch = useCallback(() => {
    setPendingAdvisorLaunch(null);
  }, []);

  const handleBatchCompleted = useCallback(
    (msg, undoSnapshot = null) => {
      handleLedgerChanged(msg, undoSnapshot);
    },
    [handleLedgerChanged]
  );

  const handleAgentNavigate = useCallback(
    (cmd) => {
      if (!cmd || !cmd.target) return;
      if (cmd.target === 'switch_account' && cmd.accountId) {
        useAccountStore.getState().selectAccount(cmd.accountId);
        showToast(t('app.accountSwitched', { name: cmd.accountName || cmd.accountId }));
      } else if (cmd.target === 'switch_tab' && cmd.tab) {
        handleChangeTab(cmd.tab);
      } else if (cmd.target === 'open_profit_analysis') {
        setProfitAnalysisOpen(true);
      } else if (cmd.target === 'open_import_position') {
        setImportModal({ tab: cmd.importTab || 'manual', fund: null });
      } else if (cmd.target === 'open_screenshot_sync') {
        const accId = useAccountStore.getState().selectedAccountId || 'alipay';
        setBatchTradeCtx({ holdings: [], accountId: accId, initialTab: 'ocr' });
      } else if (cmd.target === 'open_settings') {
        setSettingsSubPage(cmd.settingsSubPage || 'root');
        setSettingsOpen(true);
      } else if (cmd.target === 'refresh_all_data') {
        refreshAllMarketData(true, false);
      } else if (cmd.target === 'open_fund' && cmd.fund) {
        setDetailFund(cmd.fund);
      }
    },
    [handleChangeTab, refreshAllMarketData, showToast]
  );

  const handleGoWatchlist = useCallback(() => {
    handleChangeTab('watchlist');
  }, [handleChangeTab]);

  const handleSelectFund = useCallback((fund) => {
    if (!fund) return;
    setDetailFund(fund);
  }, []);

  const handleOpenIndex = useCallback((idx) => {
    setDetailIndex(idx);
  }, []);

  const handleOpenSector = useCallback((sec) => {
    setDetailSector(sec);
  }, []);

  const handleOpenProfitAnalysis = useCallback(() => {
    setProfitAnalysisOpen(true);
  }, []);

  const handleCloseProfitAnalysis = useCallback(() => {
    setProfitAnalysisOpen(false);
  }, []);

  const handleCloseIndex = useCallback(() => setDetailIndex(null), []);
  const handleCloseSector = useCallback(() => setDetailSector(null), []);
  const handleCloseFund = useCallback(() => setDetailFund(null), []);
  const handleSettingsSaved = useCallback(() => setStrategyRefreshKey((k) => k + 1), []);
  const handleImportGoSettings = useCallback(() => {
    setImportModal(null);
    setSettingsSubPage('ai');
    setSettingsOpen(true);
  }, []);

  const hasSubpage = Boolean(
    detailFund || detailSector || detailIndex || profitAnalysisOpen || settingsOpen
  );
  const hasModalOpen = Boolean(importModal || batchTradeCtx || historicalPnlCtx);
  const subpageTransition =
    motionFps === 'off'
      ? { duration: 0 }
      : {
          type: 'tween',
          duration: motionFps === '120' ? 0.24 : 0.28,
          ease: [0.32, 0.72, 0, 1],
        };

  // iOS 原生侧滑推进合成转场（纯 GPU translate3d + opacity，完全脱离主线程重排）
  const sharedExpandMotion =
    motionFps === 'off'
      ? { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
      : {
          initial: { opacity: 0.01, x: '22%' },
          animate: { opacity: 1, x: '0%' },
          exit: { opacity: 0, x: '18%' },
        };

  return (
    <MotionConfig reducedMotion={motionFps === 'off' ? 'always' : 'user'}>
      <div className="app-shell-v2">
        <Toaster
          position="top-center"
          theme={effectiveTheme}
          offset="calc(12px + env(safe-area-inset-top))"
          mobileOffset="calc(12px + env(safe-area-inset-top))"
          toastOptions={{ className: 'apple-sonner-toast' }}
        />

        {/* 主视图层：120Hz 轻量渐进模糊 + Glisse 悬浮顶/底液态玻璃胶囊共存；弹窗覆盖时暂停背后模糊省电稳帧 */}
        <div
          className={`app-main-stage ${hasModalOpen ? 'is-modal-covered' : ''}`}
          data-active-tab={activeTab}
          aria-hidden={hasSubpage}
        >
          <ProgressiveBlur position="top" />
          <Header
            activeTab={activeTab}
            onOpenSettings={handleOpenSettings}
            onRefreshAll={handleRefreshManual}
            isRefreshing={isRefreshing}
          />

          <main
            ref={mainScrollRef}
            className="app-scroll-v2"
            onScroll={(e) => {
              const curTab = activeTabRef.current;
              if (
                !shouldRecordScrollEvent({
                  isRestoring: isRestoringScrollRef.current,
                  committedTab: committedTabRef.current,
                  activeTab: curTab,
                })
              ) {
                return;
              }
              const el = e.currentTarget;
              tabScrollTopRef.current[curTab] = el.scrollTop;
              if (curTab === 'advisor') {
                const activeSession = useChatStore.getState().getActiveSession();
                advisorScrollAnchorRef.current = captureTabScrollAnchor({
                  tab: 'advisor',
                  scrollTop: el.scrollTop,
                  scrollHeight: el.scrollHeight,
                  clientHeight: el.clientHeight,
                  sessionId: activeSession?.id || '',
                  messageCount: activeSession?.messages?.length || 0,
                });
              }
            }}
          >
            <div className="app-scroll-content">
            <Suspense fallback={<div className="app-lazy-skeleton" aria-hidden="true" />}>
              <div className={`keepalive-pane ${activeTab === 'portfolio' ? 'is-active' : 'is-hidden'}`}>
                <PortfolioHomeView
                  onSelectFund={handleSelectFund}
                  onOpenImport={handleOpenImport}
                  onOpenBatchTrade={handleOpenBatchTrade}
                  onOpenProfitAnalysis={handleOpenProfitAnalysis}
                  onOpenHistoricalPnl={handleOpenHistoricalPnl}
                  onAskAdvisor={handleAskAdvisor}
                  onGoWatchlist={handleGoWatchlist}
                  onNotify={showToast}
                  onLedgerChanged={handleLedgerChanged}
                />
              </div>

              {visitedTabs.has('watchlist') && (
                <div className={`keepalive-pane ${activeTab === 'watchlist' ? 'is-active' : 'is-hidden'}`}>
                  <WatchlistView
                    onSelectFund={handleSelectFund}
                    onRefreshAll={handleRefreshManual}
                    isRefreshing={isRefreshing}
                    onNotify={showToast}
                  />
                </div>
              )}

              {visitedTabs.has('advisor') && (
                <div className={`keepalive-pane ${activeTab === 'advisor' ? 'is-active' : 'is-hidden'}`}>
                  <AdvisorView
                    isActive={activeTab === 'advisor' && !hasSubpage && !hasModalOpen}
                    pendingLaunch={pendingAdvisorLaunch}
                    onConsumePendingLaunch={handleConsumeAdvisorLaunch}
                    onOpenAISettings={handleOpenSettings}
                    onNavigateAction={handleAgentNavigate}
                    onLedgerChanged={handleLedgerChanged}
                    onNotify={showToast}
                  />
                </div>
              )}

              {visitedTabs.has('market') && (
                <div className={`keepalive-pane ${activeTab === 'market' ? 'is-active' : 'is-hidden'}`}>
                  <MarketView
                    onOpenIndex={handleOpenIndex}
                    onOpenSector={handleOpenSector}
                    onNotify={showToast}
                  />
                </div>
              )}

              {visitedTabs.has('calendar') && (
                <div className={`keepalive-pane ${activeTab === 'calendar' ? 'is-active' : 'is-hidden'}`}>
                  <ProfitCalendarView
                    onSelectFund={handleSelectFund}
                    onOpenHistoricalPnl={handleOpenHistoricalPnl}
                  />
                </div>
              )}
              </Suspense>
            </div>
          </main>

          <ProgressiveBlur position="bottom" />
          <BottomNav activeTab={activeTab} onChangeTab={handleChangeTab} />
        </div>

        {/* 共享元素原点无缝展开子页层（抖音微交互 #3） */}
        <Suspense fallback={null}>
        <AnimatePresence>
          {detailIndex && (
            <motion.div
              key="subpage-index"
              className="apple-subpage-layer"
              {...sharedExpandMotion}
              transition={subpageTransition}
            >
              <IndexDetailPage
                index={detailIndex}
                onBack={handleCloseIndex}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {detailSector && (
            <motion.div
              key="subpage-sector"
              className="apple-subpage-layer"
              {...sharedExpandMotion}
              transition={subpageTransition}
            >
              <SectorDetailPage
                sector={detailSector}
                onBack={handleCloseSector}
                onSelectFund={handleSelectFund}
                onNotify={showToast}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {profitAnalysisOpen && (
            <motion.div
              key="subpage-profit-analysis"
              className="apple-subpage-layer"
              {...sharedExpandMotion}
              transition={subpageTransition}
            >
              <ProfitAnalysisPage
                onBack={handleCloseProfitAnalysis}
                onSelectFund={handleSelectFund}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {detailFund && (
            <motion.div
              key="subpage-fund"
              className="apple-subpage-layer"
              {...sharedExpandMotion}
              transition={subpageTransition}
            >
              <FundDetailPage
                fund={detailFund}
                onBack={handleCloseFund}
                onOpenImport={handleOpenImport}
                onOpenBatchTrade={handleOpenBatchTrade}
                onOpenSettings={handleOpenSettings}
                onAskAdvisor={handleAskAdvisor}
                strategyRefreshKey={strategyRefreshKey}
                onNotify={showToast}
                onLedgerChanged={handleLedgerChanged}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {settingsOpen && (
            <motion.div
              key="subpage-settings"
              className="apple-subpage-layer"
              {...sharedExpandMotion}
              transition={subpageTransition}
            >
              <SettingsPage
                initialSubPage={settingsSubPage}
                onSubPageChange={setSettingsSubPage}
                onBack={handleCloseSettings}
                onSettingsSaved={handleSettingsSaved}
                onNotify={showToast}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* 全站统一 Glisse 液态玻璃阻尼弹性抽屉（top-layer 自管理层级与手势） */}
        <ImportPositionModal
          open={Boolean(importModal)}
          initialTab={importModal?.tab || 'manual'}
          defaultFund={importModal?.fund || null}
          onClose={handleCloseImport}
          onOpenSettings={handleImportGoSettings}
          onImported={handleImported}
          onNotify={showToast}
        />

        <BatchTradeModal
          open={Boolean(batchTradeCtx)}
          initialTab={batchTradeCtx?.initialTab || 'manual'}
          holdings={batchTradeCtx?.holdings || []}
          accountId={batchTradeCtx?.accountId || 'alipay'}
          onClose={handleCloseBatchTrade}
          onOpenSettings={() => {
            setBatchTradeCtx(null);
            setSettingsSubPage('ai');
            setSettingsOpen(true);
          }}
          onCompleted={handleBatchCompleted}
        />

        <HistoricalPnlModal
          open={Boolean(historicalPnlCtx)}
          initialAccountId={historicalPnlCtx?.accountId || 'alipay'}
          onClose={() => setHistoricalPnlCtx(null)}
          onAskAdvisorImage={(prefillPrompt) =>
            handleAskAdvisor({ openImagePicker: true, prefillPrompt })
          }
          onNotify={showToast}
        />

        </Suspense>

        <FpsHud enabled={showFpsHud} />
      </div>
    </MotionConfig>
  );
}
