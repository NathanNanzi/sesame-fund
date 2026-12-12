/**
 * SesameHubModal — 「芝麻控制中心」全屏液态玻璃管理面板（v5.0）
 * 点击顶部中央动态「芝麻」形象呼出，五宫格极简胶囊导航：
 *   1. 聊天历史（按今天/更早分组，切换/删除/一键新对话）
 *   2. 模型与视角（当前模型、已配置厂商 1 键切换、全量 AI 设置入口、查账账户视角切换）
 *   3. 人设与记忆（4 套说话风格人设 + 芝麻长期个人记忆库增删查）
 *   4. 快捷指令（管理聊天框右上角悬浮快捷栏的指令开关 + 新建自定义快捷指令）
 *   5. 策略与预定任务（已启用策略、定时加减仓计划、一手情报巡检状态）
 */

import { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Switch } from 'glisse';
import {
  ChevronLeft,
  Plus,
  List,
  Cpu,
  Fingerprint,
  Zap,
  ShieldCheck,
  Trash2,
  Check,
  Settings2,
  Wallet,
  Radio,
  BookOpen,
  CalendarClock,
  RotateCcw,
  Sparkles,
  Activity,
  PieChart,
  Layers,
  ShieldAlert,
  ChevronRight,
  Cloud,
  BatteryCharging,
  BookmarkPlus,
  BookmarkCheck,
  ChevronsUpDown,
  ArrowRight,
  SlidersHorizontal,
  X,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
} from 'lucide-react';
import SesameAvatar from './SesameAvatar';
import MemoryManagerPanel from './MemoryManagerPanel';
import ProactiveFrequencyControl from './ProactiveFrequencyControl';
import useSettingsStore from '../../store/useSettingsStore';
import useAccountStore from '../../store/useAccountStore';
import useTradeStore from '../../store/useTradeStore';
import useFundStore from '../../store/useFundStore';
import useStrategyStore from '../../store/useStrategyStore';
import useChatStore from '../../store/useChatStore';
import useProactiveStore, {
  buildNativeWatchdogPolicySnapshot,
  getTodayProactiveStats,
} from '../../store/useProactiveStore';
import useSesameStore from '../../store/useSesameStore';
import {
  PRESET_TOPICS,
  aggregatePeriodicReviewInput,
  classifySessionTopic,
  extractSessionSummary,
  formatSafeCurrencyPnl,
  formatSafePctPnl,
  isIncompleteDraftSession,
  synthesizeCleanSessionTitle,
} from '../../utils/sesameSessionEngine';
import { computePortfolioSummaryData } from '../../utils/fundAnalyticsCore';
import { t, useI18n } from '../../i18n';
import { ADVISOR_PERSONAS, getPersonaById } from '../../config/advisorPersonas';
import { AI_PROVIDERS, getProviderById } from '../../config/aiProviders';
import {
  getFluidCloudCapability,
  openFluidCloudSettings,
  openBatteryOptimizationSettings,
  startPersistentMarketWatch,
  stopPersistentMarketWatch,
  syncBackgroundWatchdog,
} from '../../utils/sesameLiveActivity';
import { isIosNative, pushBackHandler } from '../../utils/mobileInit';
import { resolveIntelOfficialLinks } from '../../utils/intelSourceLinks';
import { openExternalUrl } from '../../utils/externalLink';

const HUB_TABS = [
  { id: 'history', label: t('hub.tab.chat'), icon: List },
  { id: 'models', label: t('hub.tab.model'), icon: Cpu },
  { id: 'persona', label: t('hub.tab.persona'), icon: Fingerprint },
  { id: 'shortcuts', label: t('hub.tab.shortcuts'), icon: Zap },
  { id: 'tasks', label: t('hub.tab.strategy'), icon: ShieldCheck },
];

const SHORTCUT_ICONS = {
  activity: Activity,
  pie: PieChart,
  layers: Layers,
  radio: Radio,
  shield: ShieldAlert,
  book: BookOpen,
  sparkles: Sparkles,
};

function formatTimeShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return t('hub.date', { month: d.getMonth() + 1, day: d.getDate() });
}

function isSameCalendarDay(ts, refDate) {
  if (!ts) return false;
  const d = new Date(ts);
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

export default function SesameHubModal({
  open = false,
  initialTab = 'history',
  avatarState = { state: 'idle', tone: 'online', statusText: t('hub.online') },
  hasApiKey = false,
  scanningIntel = false,
  onClose,
  onNewChat,
  onOpenAISettings,
  onOpenStrategyLibrary,
  onRunIntelPatrol,
  onNotify,
}) {
  // 订阅语言变化：切换语言时控制中心文案即时刷新
  useI18n();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [historySection, setHistorySection] = useState('chats'); // chats | intel | reviews
  const [selectedTopicId, setSelectedTopicId] = useState('all');
  const [showTopicEditor, setShowTopicEditor] = useState(false);
  const [newTopicInput, setNewTopicInput] = useState('');
  const [showRuleEditor, setShowRuleEditor] = useState(false);
  const [newRuleInput, setNewRuleInput] = useState('');
  const [draftsExpanded, setDraftsExpanded] = useState(false);
  const [intelFilter, setIntelFilter] = useState('all'); // all | portfolio | linked
  const [expandedIntelIds, setExpandedIntelIds] = useState(() => ({}));
  const [reviewPeriod, setReviewPeriod] = useState('daily'); // daily | weekly | monthly
  const [shortcutLabel, setShortcutLabel] = useState('');
  const [shortcutPrompt, setShortcutPrompt] = useState('');
  const [showAddShortcut, setShowAddShortcut] = useState(false);
  const [fluidCap, setFluidCap] = useState(null);
  const edgeSwipeRef = useRef({ active: false, startX: 0, startY: 0 });

  const settings = useSettingsStore();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccountId = useAccountStore((s) => s.selectedAccountId);
  const selectAccount = useAccountStore((s) => s.selectAccount);
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const getPosition = useTradeStore((s) => s.getPosition);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const enabledMap = useStrategyStore((s) => s.enabledMap);
  const customStrategies = useStrategyStore((s) => s.customStrategies);
  const getActiveStrategies = useStrategyStore((s) => s.getActiveStrategies);

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const intelInbox = useChatStore((s) => s.intelInbox);
  const reviewArchives = useChatStore((s) => s.reviewArchives);
  const customTopics = useChatStore((s) => s.customTopics);
  const classificationRules = useChatStore((s) => s.classificationRules);
  const selectSession = useChatStore((s) => s.selectSession);
  const deleteSession = useChatStore((s) => s.deleteSession);
  const cleanupIncompleteDrafts = useChatStore((s) => s.cleanupIncompleteDrafts);
  const addCustomTopic = useChatStore((s) => s.addCustomTopic);
  const removeCustomTopic = useChatStore((s) => s.removeCustomTopic);
  const addClassificationRule = useChatStore((s) => s.addClassificationRule);
  const removeClassificationRule = useChatStore((s) => s.removeClassificationRule);
  const markIntelRead = useChatStore((s) => s.markIntelRead);
  const markAllIntelRead = useChatStore((s) => s.markAllIntelRead);
  const openIntelInChat = useChatStore((s) => s.openIntelInChat);
  const generatePeriodicReview = useChatStore((s) => s.generatePeriodicReview);
  const recordConclusionToTodayReview = useChatStore((s) => s.recordConclusionToTodayReview);
  const openReviewFollowUp = useChatStore((s) => s.openReviewFollowUp);

  const proactive = useProactiveStore();
  const memories = useSesameStore((s) => s.memories);
  const shortcuts = useSesameStore((s) => s.shortcuts);
  const toggleShortcut = useSesameStore((s) => s.toggleShortcut);
  const addCustomShortcut = useSesameStore((s) => s.addCustomShortcut);
  const removeShortcut = useSesameStore((s) => s.removeShortcut);
  const resetShortcuts = useSesameStore((s) => s.resetShortcuts);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab || 'history');
      getFluidCloudCapability().then(setFluidCap).catch(() => {});
    }
  }, [open, initialTab]);

  // 接入全局 LIFO 返回栈（响应 Android 16 预测性侧滑返回与物理返回键）
  useEffect(() => {
    if (!open) return undefined;
    const unregisterBack = pushBackHandler('sesame-hub-modal', () => {
      onClose?.();
      return true;
    });
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unregisterBack();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const activeStrategies = useMemo(
    () => getActiveStrategies(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabledMap, customStrategies, getActiveStrategies]
  );

  const activePersona = useMemo(
    () => getPersonaById(proactive.personaId),
    [proactive.personaId]
  );

  const providerMeta = getProviderById(settings.providerId);

  const configuredProviders = useMemo(
    () =>
      AI_PROVIDERS.filter((p) => {
        const cfg = settings.providerConfigs?.[p.id];
        return Boolean(cfg?.apiKey?.trim());
      }),
    [settings.providerConfigs]
  );

  const allTopicChips = useMemo(
    () => [
      ...PRESET_TOPICS.filter((t) => t.id !== 'review'),
      ...(customTopics || []).map((t) => ({ id: t.id, label: t.label, preset: false })),
    ],
    [customTopics]
  );

  const { normalSessions, draftSessions } = useMemo(() => {
    const normal = [];
    const drafts = [];
    for (const s of sessions || []) {
      const meta = classifySessionTopic(s, customTopics, classificationRules);
      const enriched = {
        ...s,
        displayTitle: synthesizeCleanSessionTitle(s),
        displaySummary: extractSessionSummary(s),
        topicMeta: meta,
      };
      if (isIncompleteDraftSession(s, activeSessionId)) {
        drafts.push(enriched);
      } else {
        normal.push(enriched);
      }
    }
    return { normalSessions: normal, draftSessions: drafts };
  }, [sessions, customTopics, classificationRules, activeSessionId]);

  const filteredNormalSessions = useMemo(() => {
    if (selectedTopicId === 'all') return normalSessions;
    return normalSessions.filter((s) => {
      if (s.topicMeta?.topicId === selectedTopicId) return true;
      const matchedTopic = allTopicChips.find((t) => t.id === selectedTopicId);
      return Boolean(matchedTopic && s.topicMeta?.topicLabel === matchedTopic.label);
    });
  }, [normalSessions, selectedTopicId, allTopicChips]);

  const groupedSessions = useMemo(() => {
    const now = new Date();
    const today = [];
    const earlier = [];
    for (const s of filteredNormalSessions) {
      if (isSameCalendarDay(s.updatedAt, now)) today.push(s);
      else earlier.push(s);
    }
    return { today, earlier };
  }, [filteredNormalSessions]);

  const unreadIntelCount = useMemo(
    () => (intelInbox || []).filter((it) => !it.read).length,
    [intelInbox]
  );

  const filteredIntel = useMemo(() => {
    const list = intelInbox || [];
    if (intelFilter === 'portfolio') {
      return list.filter((it) => (it.matchedFunds || []).length > 0);
    }
    if (intelFilter === 'linked') {
      return list.filter((it) => Boolean(it.linkedSessionId));
    }
    return list;
  }, [intelInbox, intelFilter]);

  const filteredReviews = useMemo(
    () => (reviewArchives || []).filter((r) => r.period === reviewPeriod),
    [reviewArchives, reviewPeriod]
  );

  const recordedSessionIds = useMemo(() => {
    const setIds = new Set();
    for (const r of reviewArchives || []) {
      for (const n of r.notes || []) {
        if (n.sessionId) setIds.add(n.sessionId);
      }
    }
    return setIds;
  }, [reviewArchives]);

  const portfolioSnapshot = useMemo(() => {
    try {
      return computePortfolioSummaryData({
        funds: funds || [],
        estimations: estimations || {},
        transactions: transactions || [],
        dcaPlans: dcaPlans || [],
        accounts: accounts || [],
        getPosition,
        accountId: selectedAccountId || 'all',
      });
    } catch {
      return { totalDayProfit: 0, totalDayProfitPct: 0, holdings: [] };
    }
  }, [funds, estimations, transactions, dcaPlans, accounts, getPosition, selectedAccountId]);

  const enabledShortcutCount = useMemo(
    () => (shortcuts || []).filter((s) => s.enabled).length,
    [shortcuts]
  );

  const scheduledTaskTotal =
    activeStrategies.length +
    (dcaPlans || []).filter((p) => p.enabled !== false).length +
    (proactive.intelEnabled ? 1 : 0);

  if (!open || typeof document === 'undefined') return null;

  const handleAddShortcutSubmit = (e) => {
    e.preventDefault();
    const lbl = shortcutLabel.trim();
    const prm = shortcutPrompt.trim();
    if (!lbl || !prm) {
      onNotify?.(t('hub.shortcutMissing'));
      return;
    }
    addCustomShortcut({ label: lbl, prompt: prm });
    setShortcutLabel('');
    setShortcutPrompt('');
    setShowAddShortcut(false);
    onNotify?.(t('hub.shortcutAdded', { label: lbl }));
  };

  const handleQuickSwitchProvider = (pid) => {
    settings.selectProvider(pid);
    const meta = getProviderById(pid);
    const savedModel = settings.providerConfigs?.[pid]?.model || meta.defaultModel;
    onNotify?.(t('hub.modelSwitched', { provider: meta.name, model: savedModel }));
  };

  const handleCreateTopic = (e) => {
    e.preventDefault();
    const created = addCustomTopic(newTopicInput);
    if (!created) {
      onNotify?.(t('hub.topicNeedName'));
      return;
    }
    setSelectedTopicId(created.id);
    setNewTopicInput('');
    setShowTopicEditor(false);
    onNotify?.(t('hub.topicCreated', { label: created.label }));
  };

  const handleAddRule = (e) => {
    e.preventDefault();
    const parsed = addClassificationRule(newRuleInput);
    if (!parsed) {
      onNotify?.(t('hub.ruleExample'));
      return;
    }
    setNewRuleInput('');
    setShowRuleEditor(false);
    onNotify?.(
      t('hub.ruleSaved', {
        keywords: parsed.keywords.join(' / '),
        topic: parsed.topicLabel,
      })
    );
  };

  const handleGenerateCurrentReview = () => {
    const aggregated = aggregatePeriodicReviewInput({
      period: reviewPeriod,
      nowMs: Date.now(),
      transactions,
      dailyReviews: reviewArchives,
      todaySnapshot: portfolioSnapshot,
    });
    const card = generatePeriodicReview({
      period: reviewPeriod,
      pnlAmount: aggregated.pnlAmount,
      pnlPct: aggregated.pnlPct,
      pnlScopeLabel: aggregated.pnlScopeLabel,
      operations: aggregated.operations,
    });
    onNotify?.(t('hub.reviewGenerated', { title: card.title }));
  };

  const renderSessionRow = (s) => {
    const isCurrent = s.id === activeSessionId;
    const isRecorded = recordedSessionIds.has(s.id);
    const topicLabel = s.topicMeta?.topicLabel || t('hub.qa');
    return (
      <div
        key={s.id}
        className={`sesame-hub-row sesame-hub-v56-card ${isCurrent ? 'is-current' : ''}`}
      >
        <button
          type="button"
          className="sesame-hub-row-main"
          onClick={() => {
            selectSession(s.id);
            onClose?.();
          }}
        >
          <span className="sesame-hub-row-copy">
            <span className="sesame-hub-row-title">{s.displayTitle || s.title || t('hub.newChat')}</span>
            <span className="sesame-hub-row-sub">{s.displaySummary || t('hub.blankChat')}</span>
            <span className="sesame-hub-v56-meta num-tabular">
              <span className={`sesame-hub-v56-topic ${isCurrent ? 'is-accent' : ''}`}>
                {topicLabel}
              </span>
              <span>
                {t('hub.rowMeta', { time: formatTimeShort(s.updatedAt), count: s.messages?.length || 0 })}
                {isCurrent ? t('hub.current') : ''}
              </span>
            </span>
          </span>
        </button>
        <div className="sesame-hub-v56-row-actions">
          <button
            type="button"
            className={`sesame-hub-v56-note-btn ${isRecorded ? 'is-done' : ''}`}
            {...{ 'aria-label': t('hub.saveToReviewAria', { name: s.displayTitle || t('hub.chat') }) }}
            {...{ title: isRecorded ? t('hub.savedToReview') : t('hub.saveToReview') }}
            onClick={() => {
              recordConclusionToTodayReview({
                sessionId: s.id,
                title: s.displayTitle || s.title || t('hub.conclusion'),
                conclusion: s.displaySummary || s.displayTitle || t('hub.importantConclusion'),
                pnlAmount: portfolioSnapshot?.totalDayProfit || 0,
                pnlPct: portfolioSnapshot?.totalDayProfitPct || 0,
              });
              onNotify?.(t('hub.savedToReviewArchive'));
            }}
          >
            {isRecorded ? <BookmarkCheck size={15} strokeWidth={2} /> : <BookmarkPlus size={15} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="sesame-hub-row-del"
            {...{ 'aria-label': t('hub.deleteChatAria', { name: s.displayTitle || s.title || t('hub.newChat') }) }}
            onClick={() => deleteSession(s.id)}
          >
            <Trash2 size={14} strokeWidth={2} />
          </button>
        </div>
      </div>
    );
  };

  return createPortal(
    <div
      className="sesame-hub-overlay"
      role="dialog"
      aria-modal="true"
      {...{ 'aria-label': t('hub.title') }}
      onTouchStart={(e) => {
        if (e.target?.closest?.('input[type="range"], .proactive-range-slider')) {
          edgeSwipeRef.current.active = false;
          return;
        }
        const t = e.touches?.[0];
        if (t && t.clientX <= 22) {
          edgeSwipeRef.current = { active: true, startX: t.clientX, startY: t.clientY };
        } else {
          edgeSwipeRef.current.active = false;
        }
      }}
      onTouchEnd={(e) => {
        if (!edgeSwipeRef.current.active) return;
        edgeSwipeRef.current.active = false;
        const t = e.changedTouches?.[0];
        if (!t) return;
        const dx = t.clientX - edgeSwipeRef.current.startX;
        const dy = Math.abs(t.clientY - edgeSwipeRef.current.startY);
        if (dx >= 64 && dy <= 56) {
          onClose?.();
        }
      }}
    >
      {/* 顶部栏：左返回箭头 + 右新建对话 */}
      <div className="sesame-hub-topbar">
        <button
          type="button"
          className="sesame-hub-circle-btn spring-press"
          onClick={onClose}
          {...{ 'aria-label': t('hub.back') }}
        >
          <ChevronLeft size={22} strokeWidth={2.2} />
        </button>

        <button
          type="button"
          className="sesame-hub-circle-btn spring-press"
          onClick={() => {
            onNewChat?.();
            onClose?.();
          }}
          {...{ 'aria-label': t('hub.newSesameChat') }}
          {...{ title: t('hub.newChat') }}
        >
          <Plus size={20} strokeWidth={2.2} />
        </button>
      </div>

      {/* 主滚动容器 */}
      <div className="sesame-hub-scroll">
        {/* 居中动态大头像 + 芝麻名称 + 在线状态 */}
        <div className="sesame-hub-hero">
          <SesameAvatar
            variant="hero"
            state={avatarState.state}
            tone={avatarState.tone}
            statusText={avatarState.statusText}
            active={open}
            onEditClick={() => setActiveTab('persona')}
          />
          <h2 className="sesame-hub-name">{t('sa.name')}</h2>
          <p className="sesame-hub-status">
            <span className={`sesame-live-dot tone-${avatarState.tone}`} aria-hidden="true" />
            <span>
              {hasApiKey
                ? `${avatarState.statusText} · ${providerMeta.name}`
                : t('hub.engine')}
            </span>
          </p>
        </div>

        {/* 5 图标液态玻璃分栏胶囊（对标参考图布局） */}
        <div className="sesame-hub-seg-bar" role="tablist" {...{ 'aria-label': t('hub.tabsAria') }}>
          {HUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={tab.label}
                className={`sesame-hub-seg-btn spring-press ${selected ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={19} strokeWidth={selected ? 2.2 : 1.9} />
              </button>
            );
          })}
        </div>

        {/* 当前分栏正文 */}
        <div className="sesame-hub-body">
          {/* ===== Tab 1: 三类分流（对话 / 情报 / 复盘） ===== */}
          {activeTab === 'history' && (
            <div className="sesame-hub-panel">
              {/* 三段式分流控制器 */}
              <div className="sesame-hub-v56-seg" role="tablist" {...{ 'aria-label': t('hub.tabSwitchAria') }}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={historySection === 'chats'}
                  className={`sesame-hub-v56-seg-btn ${historySection === 'chats' ? 'is-active' : ''}`}
                  onClick={() => setHistorySection('chats')}
                >
                  <span>{t('hub.chat')}</span>
                  <span className="sesame-hub-v56-count num-tabular">{normalSessions.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={historySection === 'intel'}
                  className={`sesame-hub-v56-seg-btn ${historySection === 'intel' ? 'is-active' : ''}`}
                  onClick={() => setHistorySection('intel')}
                >
                  <span>{t('hub.intel.all')}</span>
                  {unreadIntelCount > 0 ? (
                    <span className="sesame-hub-v56-unread num-tabular">{unreadIntelCount}</span>
                  ) : (
                    <span className="sesame-hub-v56-count num-tabular">{(intelInbox || []).length}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={historySection === 'reviews'}
                  className={`sesame-hub-v56-seg-btn ${historySection === 'reviews' ? 'is-active' : ''}`}
                  onClick={() => setHistorySection('reviews')}
                >
                  <span>{t('hub.tab.review')}</span>
                  <span className="sesame-hub-v56-count num-tabular">{(reviewArchives || []).length}</span>
                </button>
              </div>

              {/* ---------- 子视图 1：自由对话（混合专题 + 一句话规则 + 草稿折叠） ---------- */}
              {historySection === 'chats' && (
                <>
                  <div className="sesame-hub-v56-chips" role="group" {...{ 'aria-label': t('hub.topicFilterAria') }}>
                    {allTopicChips.map((chip) => {
                      const isActive = selectedTopicId === chip.id;
                      return (
                        <div key={chip.id} className="sesame-hub-v56-chip-wrap">
                          <button
                            type="button"
                            className={`sesame-hub-v56-chip ${isActive ? 'is-active' : ''}`}
                            onClick={() => setSelectedTopicId(chip.id)}
                          >
                            <span>{chip.label}</span>
                          </button>
                          {!chip.preset && isActive && (
                            <button
                              type="button"
                              className="sesame-hub-v56-chip-del"
                              {...{ 'aria-label': t('hub.deleteTopicAria', { label: chip.label }) }}
                              {...{ title: t('hub.deleteTopic') }}
                              onClick={() => {
                                removeCustomTopic(chip.id);
                                setSelectedTopicId('all');
                                onNotify?.(t('hub.topicDeleted', { label: chip.label }));
                              }}
                            >
                              <X size={11} strokeWidth={2.2} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      className="sesame-hub-v56-chip is-dashed"
                      onClick={() => setShowTopicEditor((v) => !v)}
                    >
                      <Plus size={12} strokeWidth={2} />
                      <span>{t('hub.topic')}</span>
                    </button>
                  </div>

                  {showTopicEditor && (
                    <form className="sesame-hub-v56-inline-form" onSubmit={handleCreateTopic}>
                      <input
                        type="text"
                        className="sesame-hub-v56-input"
                        value={newTopicInput}
                        onChange={(e) => setNewTopicInput(e.target.value)}
                        {...{ placeholder: t('hub.topicPlaceholder') }}
                        maxLength={12}
                      />
                      <button type="submit" className="sesame-hub-v56-btn-primary">
                        {t('hub.create')}
                      </button>
                    </form>
                  )}

                  {/* 一句话教芝麻归类规则轻提示条 */}
                  <div className="sesame-hub-v56-rule-strip">
                    <div className="sesame-hub-v56-rule-left">
                      <SlidersHorizontal size={14} strokeWidth={2} />
                      <span className="sesame-hub-v56-rule-text">
                        {classificationRules?.length > 0
                          ? t('hub.ruleLine', { text: classificationRules[0].rawText })
                          : t('hub.autoClassify')}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="sesame-hub-v56-text-btn"
                      onClick={() => setShowRuleEditor((v) => !v)}
                    >
                      {showRuleEditor ? t('hub.collapse') : t('hub.teach')}
                    </button>
                  </div>

                  {showRuleEditor && (
                    <div className="sesame-hub-v56-rule-box">
                      <form className="sesame-hub-v56-inline-form" onSubmit={handleAddRule}>
                        <input
                          type="text"
                          className="sesame-hub-v56-input"
                          value={newRuleInput}
                          onChange={(e) => setNewRuleInput(e.target.value)}
                          {...{ placeholder: t('hub.rulePlaceholder') }}
                        />
                        <button type="submit" className="sesame-hub-v56-btn-primary">
                          {t('hub.rememberRule')}
                        </button>
                      </form>
                      {classificationRules?.length > 0 && (
                        <div className="sesame-hub-v56-rule-list">
                          {classificationRules.map((r) => (
                            <div key={r.id} className="sesame-hub-v56-rule-item">
                              <span>
                                {t('hub.ruleMatch', { keywords: r.keywords.join(' / '), topic: r.topicLabel })}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-row-del"
                                {...{ 'aria-label': t('hub.deleteRule') }}
                                onClick={() => removeClassificationRule(r.id)}
                              >
                                <X size={13} strokeWidth={2} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {groupedSessions.today.length > 0 && (
                    <div className="sesame-hub-group">
                      <div className="sesame-hub-group-label">{t('hub.group.today')}</div>
                      <div className="sesame-hub-list">
                        {groupedSessions.today.map(renderSessionRow)}
                      </div>
                    </div>
                  )}

                  {groupedSessions.earlier.length > 0 && (
                    <div className="sesame-hub-group">
                      <div className="sesame-hub-group-label">{t('hub.group.earlier')}</div>
                      <div className="sesame-hub-list">
                        {groupedSessions.earlier.map(renderSessionRow)}
                      </div>
                    </div>
                  )}

                  {groupedSessions.today.length === 0 && groupedSessions.earlier.length === 0 && (
                    <div className="sesame-hub-v56-empty">
                      <p>{t('hub.emptyTopic')}</p>
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={() => {
                          onNewChat?.();
                          onClose?.();
                        }}
                      >
                        <Plus size={13} strokeWidth={2} />
                        <span>{t('hub.startNewChat')}</span>
                      </button>
                    </div>
                  )}

                  {/* 底部自动折叠未完成短草稿栏 */}
                  {draftSessions.length > 0 && (
                    <div className="sesame-hub-v56-draft-wrap">
                      <div className="sesame-hub-v56-draft-bar">
                        <button
                          type="button"
                          className="sesame-hub-v56-draft-toggle"
                          onClick={() => setDraftsExpanded((v) => !v)}
                        >
                          <ChevronsUpDown size={14} strokeWidth={2} />
                          <span className="num-tabular">
                            {t('hub.draftsFolded', { count: draftSessions.length })}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="sesame-hub-v56-clean-btn"
                          onClick={() => {
                            const removed = cleanupIncompleteDrafts();
                            setDraftsExpanded(false);
                            onNotify?.(t('hub.draftsCleaned', { count: removed }));
                          }}
                        >
                          {t('hub.cleanup')}
                        </button>
                      </div>
                      {draftsExpanded && (
                        <div className="sesame-hub-list">
                          {draftSessions.map(renderSessionRow)}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* ---------- 子视图 2：独立「情报推送」专属收件箱 ---------- */}
              {historySection === 'intel' && (
                <>
                  <div className="sesame-hub-v56-subbar">
                    <div className="sesame-hub-v56-chips">
                      {[
                        { id: 'all', label: t('hub.intel.all') },
                        { id: 'portfolio', label: t('hub.intel.holding') },
                        { id: 'linked', label: t('hub.intel.converted') },
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`sesame-hub-v56-chip ${intelFilter === f.id ? 'is-active' : ''}`}
                          onClick={() => setIntelFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    {unreadIntelCount > 0 && (
                      <button
                        type="button"
                        className="sesame-hub-v56-text-btn"
                        onClick={() => {
                          markAllIntelRead();
                          onNotify?.(t('hub.intel.allRead'));
                        }}
                      >
                        {t('hub.markAllRead')}
                      </button>
                    )}
                  </div>

                  {filteredIntel.length > 0 ? (
                    <div className="sesame-hub-list">
                      {filteredIntel.map((item) => {
                        const topFund = (item.matchedFunds || [])[0];
                        const isLinked = Boolean(item.linkedSessionId);
                        const isExpanded = Boolean(expandedIntelIds[item.id]);
                        const { sourceUrl, pdfUrl, domainLabel } = resolveIntelOfficialLinks({
                          ...item,
                          id: item.dedupKey || item.id,
                        });
                        const toggleExpand = () => {
                          setExpandedIntelIds((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }));
                          if (!item.read) markIntelRead(item.id);
                        };
                        return (
                          <div
                            key={item.id}
                            className={`sesame-hub-v56-intel-card ${!item.read ? 'is-unread' : ''} ${isExpanded ? 'is-expanded' : ''}`}
                          >
                            <div className="sesame-hub-v56-intel-head">
                              <div className="sesame-hub-v56-intel-source">
                                {!item.read && <span className="sesame-hub-v56-dot" aria-hidden="true" />}
                                <span>{item.sourceLabel}</span>
                                {topFund?.name && (
                                  <span className="sesame-hub-v56-fund-tag">{topFund.name}</span>
                                )}
                              </div>
                              <span className="num-tabular">{formatTimeShort(item.createdAt)}</span>
                            </div>
                            <button
                              type="button"
                              className="sesame-hub-v56-intel-body-btn"
                              onClick={toggleExpand}
                              aria-expanded={isExpanded}
                            >
                              <div className="sesame-hub-row-title">{item.title}</div>
                              <div
                                className={`sesame-hub-v56-intel-summary ${isExpanded ? 'is-expanded' : ''}`}
                              >
                                {item.summary}
                              </div>
                            </button>
                            {isExpanded && (item.rawSnippet || item.pricedIn?.detail) && (
                              <div className="sesame-hub-v56-intel-extra">
                                {item.rawSnippet && (
                                  <div className="sesame-hub-v56-intel-extra-line">
                                    <strong>{t('hub.excerpt')}</strong>
                                    <span>{item.rawSnippet}</span>
                                  </div>
                                )}
                                {item.pricedIn?.detail && (
                                  <div className="sesame-hub-v56-intel-extra-line num-tabular">
                                    <strong>{t('hub.snapshot')}</strong>
                                    <span>{item.pricedIn.detail}</span>
                                  </div>
                                )}
                              </div>
                            )}
                            <div className="sesame-hub-v56-intel-meta-row">
                              <span className="sesame-hub-v56-cat-tag">
                                {item.noticeCategory || t('hub.intel.intraday')}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-v56-expand-btn"
                                onClick={toggleExpand}
                                aria-expanded={isExpanded}
                              >
                                <span>{isExpanded ? t('hub.collapseFull') : t('hub.expandFull')}</span>
                                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </button>
                            </div>
                            <div className="sesame-hub-v56-intel-foot">
                              <div className="sesame-hub-v56-intel-links">
                                {sourceUrl && (
                                  <a
                                    href={sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="sesame-hub-v56-source-btn"
                                    {...{ title: domainLabel ? t('hub.viewSourceAt', { domain: domainLabel }) : t('hub.viewSource') }}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      if (!item.read) markIntelRead(item.id);
                                      openExternalUrl(sourceUrl);
                                    }}
                                  >
                                    <ExternalLink size={12} strokeWidth={2.2} />
                                    <span>{t('hub.viewSource')}</span>
                                  </a>
                                )}
                                {pdfUrl && (
                                  <a
                                    href={pdfUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="sesame-hub-v56-source-btn"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      if (!item.read) markIntelRead(item.id);
                                      openExternalUrl(pdfUrl);
                                    }}
                                  >
                                    <FileText size={12} strokeWidth={2.1} />
                                    <span>PDF</span>
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                className={`sesame-hub-v56-cta ${isLinked ? 'is-secondary' : ''}`}
                                onClick={() => {
                                  openIntelInChat(item.id);
                                  onClose?.();
                                }}
                              >
                                <span>{isLinked ? t('hub.deepDiveContext') : t('hub.deepDive')}</span>
                                <ArrowRight size={13} strokeWidth={2} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="sesame-hub-v56-empty">
                      <p>{t('hub.emptyIntel')}</p>
                      {onRunIntelPatrol && (
                        <button
                          type="button"
                          className="sesame-hub-pill-action spring-press"
                          disabled={scanningIntel}
                          onClick={() => onRunIntelPatrol()}
                        >
                          <Radio size={13} strokeWidth={2} />
                          <span>{scanningIntel ? t('hub.patrolling') : t('hub.patrolNowAria')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* ---------- 子视图 3：「复盘档案」日 / 周 / 月结构化卡片 ---------- */}
              {historySection === 'reviews' && (
                <>
                  <div className="sesame-hub-v56-subbar">
                    <div className="sesame-hub-v56-period-seg" role="tablist" {...{ 'aria-label': t('hub.reviewCycle') }}>
                      {[
                        { id: 'daily', label: t('hub.cycle.day') },
                        { id: 'weekly', label: t('hub.cycle.week') },
                        { id: 'monthly', label: t('hub.cycle.month') },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          role="tab"
                          aria-selected={reviewPeriod === p.id}
                          className={`sesame-hub-v56-period-btn ${reviewPeriod === p.id ? 'is-active' : ''}`}
                          onClick={() => setReviewPeriod(p.id)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="sesame-hub-v56-gen-btn"
                      onClick={handleGenerateCurrentReview}
                    >
                      <Plus size={13} strokeWidth={2} />
                      <span>{t('hub.generateCycle')}</span>
                    </button>
                  </div>

                  {/* 当期汇总轻指标带 */}
                  <div className="sesame-hub-v56-metrics">
                    <div className="sesame-hub-v56-metric">
                      <span className="sesame-hub-v56-metric-label">{t('hub.metric.estimate')}</span>
                      <span
                        className={`sesame-hub-v56-metric-val num-tabular ${
                          (portfolioSnapshot?.totalDayProfitPct || 0) >= 0 ? 'is-rise' : 'is-fall'
                        }`}
                      >
                        {(portfolioSnapshot?.totalDayProfitPct || 0) >= 0 ? (
                          formatSafePctPnl(portfolioSnapshot?.totalDayProfitPct || 0)
                        ) : (
                          formatSafePctPnl(portfolioSnapshot?.totalDayProfitPct || 0)
                        )}
                      </span>
                    </div>
                    <div className="sesame-hub-v56-metric">
                      <span className="sesame-hub-v56-metric-label">{t('hub.metric.reviews')}</span>
                      <span className="sesame-hub-v56-metric-val num-tabular">
                        {filteredReviews.length} {t('hub.metric.count')}
                      </span>
                    </div>
                    <div className="sesame-hub-v56-metric">
                      <span className="sesame-hub-v56-metric-label">{t('hub.metric.conclusions')}</span>
                      <span className="sesame-hub-v56-metric-val num-tabular">
                        {filteredReviews.reduce((acc, r) => acc + (r.notes?.length || 0), 0)} {t('hub.metric.rows')}
                      </span>
                    </div>
                  </div>

                  {filteredReviews.length > 0 ? (
                    <div className="sesame-hub-list">
                      {filteredReviews.map((rev) => {
                        const rawPct = Number(rev.pnlPct);
                        const safePct = Number.isFinite(rawPct) ? rawPct : 0;
                        const isRise = safePct >= 0;
                        const hasLinked = Boolean(
                          rev.linkedSessionId &&
                            (sessions || []).some((s) => s.id === rev.linkedSessionId)
                        );
                        return (
                          <div key={rev.id} className="sesame-hub-v56-intel-card">
                            <div className="sesame-hub-v56-intel-head">
                              <span className="sesame-hub-row-title num-tabular">{rev.title}</span>
                              <span
                                className={`sesame-hub-v56-pnl num-tabular ${isRise ? 'is-rise' : 'is-fall'}`}
                              >
                                {formatSafeCurrencyPnl(rev.pnlAmount)} ({formatSafePctPnl(rev.pnlPct)})
                              </span>
                            </div>
                            <div className="sesame-hub-v56-ops">
                              {(rev.operations || []).map((op, idx) => (
                                <span key={idx} className="sesame-hub-v56-fund-tag">
                                  {op}
                                </span>
                              ))}
                            </div>
                            <div className="sesame-hub-v56-intel-summary">
                              {t('hub.aiComment', { comment: rev.aiComment })}
                            </div>
                            <div className="sesame-hub-v56-intel-foot">
                              <span className="sesame-hub-v56-cat-tag num-tabular">
                                {rev.pnlScopeLabel ? `${rev.pnlScopeLabel} · ` : ''}
                                {rev.notes?.length > 0
                                  ? t('hub.reviewNotes', { count: rev.notes.length })
                                  : t('hub.archive')}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-v56-text-btn"
                                onClick={() => {
                                  openReviewFollowUp(rev.id);
                                  onClose?.();
                                }}
                              >
                                {hasLinked ? t('hub.followUp') : t('hub.openFollowUp')}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="sesame-hub-v56-empty">
                      <p>{t('hub.emptyReviews')}</p>
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={handleGenerateCurrentReview}
                      >
                        <Plus size={13} strokeWidth={2} />
                        <span>{t('hub.generateFirst')}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ===== Tab 2: 模型设置 & 查账视角 ===== */}
          {activeTab === 'models' && (
            <div className="sesame-hub-panel">
              <div className="sesame-hub-sec-head">
                <span className="sesame-hub-sec-title">{t('hub.currentModel')}</span>
                <button
                  type="button"
                  className="sesame-hub-pill-action spring-press"
                  onClick={() => {
                    onClose?.();
                    onOpenAISettings?.('ai');
                  }}
                >
                  <Settings2 size={13} strokeWidth={2.2} />
                  <span>{t('hub.detailConfig')}</span>
                </button>
              </div>

              <button
                type="button"
                className="sesame-hub-model-card spring-press"
                onClick={() => {
                  onClose?.();
                  onOpenAISettings?.('ai');
                }}
              >
                <div className="sesame-hub-model-card-left">
                  <span className={`sesame-hub-row-icon ${hasApiKey ? 'is-active' : ''}`}>
                    <Cpu size={16} strokeWidth={2.1} />
                  </span>
                  <div className="sesame-hub-row-copy">
                    <span className="sesame-hub-row-title">
                      {hasApiKey
                ? t('hub.providerLine', { provider: providerMeta.name, model: settings.model })
                : t('hub.noKey')}
                    </span>
                    <span className="sesame-hub-row-sub">
                      {hasApiKey
                        ? settings.visionModel
                          ? t('hub.visionModel', { model: settings.visionModel })
                          : t('hub.manageKey')
                        : t('hub.pasteKey')}
                    </span>
                  </div>
                </div>
                <ChevronRight size={16} className="sesame-hub-chevron" />
              </button>

              {configuredProviders.length > 0 && (
                <div className="sesame-hub-group">
                  <div className="sesame-hub-group-label">{t('hub.keyedProviders')}</div>
                  <div className="sesame-hub-chip-grid">
                    {configuredProviders.map((p) => {
                      const active = p.id === settings.providerId;
                      const mdl = settings.providerConfigs?.[p.id]?.model || p.defaultModel;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`sesame-hub-option-card spring-press ${active ? 'is-selected' : ''}`}
                          onClick={() => handleQuickSwitchProvider(p.id)}
                        >
                          <div className="sesame-hub-option-top">
                            <span>{p.name}</span>
                            {active && <Check size={14} strokeWidth={2.5} />}
                          </div>
                          <span className="sesame-hub-option-sub">{mdl}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">{t('hub.accountPerspective')}</div>
                <div className="sesame-hub-account-pills">
                  <button
                    type="button"
                    className={`sesame-hub-acc-chip spring-press ${selectedAccountId === 'all' ? 'is-selected' : ''}`}
                    onClick={() => {
                      selectAccount('all');
                      onNotify?.(t('hub.accountAll'));
                    }}
                  >
                    <Wallet size={13} />
                    <span>{t('portfolio.account.all')}</span>
                  </button>
                  {accounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      className={`sesame-hub-acc-chip spring-press ${selectedAccountId === acc.id ? 'is-selected' : ''}`}
                      onClick={() => {
                        selectAccount(acc.id);
                        onNotify?.(t('hub.accountOne', { name: acc.name }));
                      }}
                    >
                      <span>{acc.name}</span>
                      {acc.role === 'real' && <em className="sesame-role-tag is-real">{t('portfolio.account.roleReal')}</em>}
                      {acc.role === 'sim' && <em className="sesame-role-tag is-sim">{t('portfolio.account.roleSim')}</em>}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ===== Tab 3: 人设与长期记忆 ===== */}
          {activeTab === 'persona' && (
            <div className="sesame-hub-panel">
              <div className="sesame-hub-sec-head">
                <span className="sesame-hub-sec-title">{t('hub.personaStyle')}</span>
                <span className="sesame-hub-sec-meta">{activePersona.name}</span>
              </div>

              <div className="sesame-hub-chip-grid">
                {ADVISOR_PERSONAS.map((p) => {
                  const selected = p.id === activePersona.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`sesame-hub-option-card spring-press ${selected ? 'is-selected' : ''}`}
                      onClick={() => {
                        proactive.setPersonaId(p.id);
                        onNotify?.(t('hub.personaSwitched', { name: p.name }));
                      }}
                    >
                      <div className="sesame-hub-option-top">
                        <span>{p.name}</span>
                        {selected && <Check size={14} strokeWidth={2.5} />}
                      </div>
                      <span className="sesame-hub-option-sub">{p.tagline}</span>
                    </button>
                  );
                })}
              </div>

              <div className="sesame-hub-group">
                <div className="sesame-hub-sec-head">
                  <span className="sesame-hub-sec-title">
                    {t('hub.memoryTitle', { count: memories.length })}
                  </span>
                  <span className="sesame-hub-sec-meta">{t('hub.memoryMeta')}</span>
                </div>
                <MemoryManagerPanel onNotify={onNotify} compact />
              </div>
            </div>
          )}

          {/* ===== Tab 4: 快捷指令管理 ===== */}
          {activeTab === 'shortcuts' && (
            <div className="sesame-hub-panel">
              <div className="sesame-hub-sec-head">
                <span className="sesame-hub-sec-title">
                  {t('hub.shortcutsEnabled', { count: enabledShortcutCount })}
                </span>
                <div className="sesame-hub-head-btns">
                  <button
                    type="button"
                    className="sesame-hub-pill-action spring-press"
                    onClick={() => setShowAddShortcut((v) => !v)}
                  >
                    <Plus size={13} strokeWidth={2.3} />
                    <span>{showAddShortcut ? t('hub.collapse') : t('hub.custom')}</span>
                  </button>
                  <button
                    type="button"
                    className="sesame-hub-icon-ghost"
                    {...{ title: t('hub.restoreDefaults') }}
                    {...{ 'aria-label': t('hub.restoreDefaults') }}
                    onClick={() => {
                      resetShortcuts();
                      onNotify?.(t('hub.defaultsRestored'));
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              </div>

              <p className="sesame-hub-hint">
                {t('hub.shortcutsHint')}
              </p>

              {showAddShortcut && (
                <form className="sesame-shortcut-form" onSubmit={handleAddShortcutSubmit}>
                  <input
                    type="text"
                    className="sesame-hub-input"
                    value={shortcutLabel}
                    onChange={(e) => setShortcutLabel(e.target.value)}
                    {...{ placeholder: t('hub.shortcutNamePlaceholder') }}
                    maxLength={14}
                  />
                  <textarea
                    rows={2}
                    className="sesame-hub-textarea"
                    value={shortcutPrompt}
                    onChange={(e) => setShortcutPrompt(e.target.value)}
                    {...{ placeholder: t('hub.shortcutPromptPlaceholder') }}
                    maxLength={320}
                  />
                  <button type="submit" className="sesame-hub-save-btn is-full spring-press">
                    {t('hub.saveToBar')}
                  </button>
                </form>
              )}

              <div className="sesame-hub-list">
                {(shortcuts || []).map((sc) => {
                  const Icon = SHORTCUT_ICONS[sc.iconKey] || Sparkles;
                  return (
                    <div key={sc.id} className="sesame-hub-row">
                      <div className="sesame-hub-row-main is-static">
                        <span className={`sesame-hub-row-icon ${sc.enabled ? 'is-active' : ''}`}>
                          <Icon size={15} strokeWidth={2.1} />
                        </span>
                        <span className="sesame-hub-row-copy">
                          <span className="sesame-hub-row-title">{sc.label}</span>
                          <span className="sesame-hub-row-sub">{sc.desc}</span>
                        </span>
                      </div>
                      <div className="sesame-hub-row-right">
                        {!sc.builtIn && (
                          <button
                            type="button"
                            className="sesame-hub-row-del"
                            {...{ 'aria-label': t('hub.deleteShortcutAria', { label: sc.label }) }}
                            onClick={() => removeShortcut(sc.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                        <Switch
                          {...{ 'aria-label': t('hub.toggleShortcutAria', { label: sc.label }) }}
                          checked={Boolean(sc.enabled)}
                          onCheckedChange={() => toggleShortcut(sc.id)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ===== Tab 5: 策略与预定任务 ===== */}
          {activeTab === 'tasks' && (
            <div className="sesame-hub-panel">
              <div className="sesame-hub-sec-head">
                <span className="sesame-hub-sec-title">
                  {t('hub.scheduledTasks', { count: scheduledTaskTotal })}
                </span>
                <button
                  type="button"
                  className="sesame-hub-pill-action spring-press"
                  onClick={() => {
                    onClose?.();
                    onOpenStrategyLibrary?.();
                  }}
                >
                  <BookOpen size={13} strokeWidth={2.2} />
                  <span>{t('hub.strategyLibrary')}</span>
                </button>
              </div>

              <div className="sesame-hub-group">
                <ProactiveFrequencyControl onNotify={onNotify} />
              </div>

              {!isIosNative() && (
              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">{t('hub.keepAliveGroup')}</div>
                <div className="sesame-hub-list">
                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span
                        className={`sesame-hub-row-icon ${
                          proactive.backgroundWatchEnabled ? 'is-active' : ''
                        }`}
                      >
                        <Activity size={15} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">{t('hub.keepAliveTitleFull')}</span>
                        <span className="sesame-hub-row-sub">
                          {t('hub.fluidDesc')}
                        </span>
                      </span>
                    </div>
                    <Switch
                      {...{ 'aria-label': t('hub.keepAliveTitle') }}
                      checked={Boolean(proactive.backgroundWatchEnabled)}
                      onCheckedChange={async (checked) => {
                        proactive.updateProactiveSettings({ backgroundWatchEnabled: checked });
                        if (checked) {
                          await startPersistentMarketWatch();
                          await syncBackgroundWatchdog(
                            buildNativeWatchdogPolicySnapshot(useProactiveStore.getState())
                          );
                          onNotify?.(t('hub.keepAliveOn'));
                        } else {
                          await stopPersistentMarketWatch();
                          onNotify?.(t('hub.keepAliveOff'));
                        }
                      }}
                    />
                  </div>

                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span
                        className={`sesame-hub-row-icon ${
                          fluidCap?.canPostPromoted || !fluidCap?.isNative ? 'is-active' : ''
                        }`}
                      >
                        <Cloud size={15} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">{t('hub.fluidTitle')}</span>
                        <span className="sesame-hub-row-sub">
                          {!fluidCap?.isNative
                            ? t('hub.fluidDesc')
                            : fluidCap.supported && fluidCap.canPostPromoted
                              ? t('hub.fluidReady')
                              : fluidCap.supported
                                ? t('hub.fluidNeedAuth')
                                : t('hub.fluidFallback', { sdk: fluidCap.sdkInt || '-' })}
                        </span>
                      </span>
                    </div>
                    {fluidCap?.isNative && (
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={async () => {
                          const ok = await openFluidCloudSettings();
                          if (!ok) onNotify?.(t('hub.fluidAllow'));
                        }}
                      >
                        <span>{t('hub.goAuth')}</span>
                      </button>
                    )}
                  </div>

                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span
                        className={`sesame-hub-row-icon ${
                          fluidCap?.ignoringBatteryOptimizations ? 'is-active' : ''
                        }`}
                      >
                        <BatteryCharging size={15} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">{t('hub.batteryTitle')}</span>
                        <span className="sesame-hub-row-sub">
                          {!fluidCap?.isNative
                            ? t('hub.batteryDesc')
                            : fluidCap.ignoringBatteryOptimizations
                              ? t('hub.batteryReady')
                              : t('hub.batteryNeed')}
                        </span>
                      </span>
                    </div>
                    {fluidCap?.isNative && !fluidCap?.ignoringBatteryOptimizations && (
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={async () => {
                          const ok = await openBatteryOptimizationSettings();
                          if (!ok) onNotify?.(t('hub.batteryAllow'));
                        }}
                      >
                        <span>{t('hub.goExempt')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              )}

              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">{t('hub.patrolGroup')}</div>
                <div className="sesame-hub-list">
                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span className={`sesame-hub-row-icon ${proactive.intelEnabled ? 'is-active' : ''}`}>
                        <Radio size={15} className={scanningIntel ? 'apple-spin' : ''} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">{t('hub.intelPatrolTitle')}</span>
                        <span className="sesame-hub-row-sub">
                          {proactive.intelEnabled
                            ? t('hub.patrolEnabled', {
                  count: `${getTodayProactiveStats(proactive).aiBriefUsedToday}/${proactive.aiBriefDailyBudget ?? 2}`,
                })
                            : t('hub.patrolOff')}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="sesame-hub-pill-action spring-press"
                      disabled={scanningIntel}
                      onClick={() => {
                        onClose?.();
                        onRunIntelPatrol?.();
                      }}
                    >
                      <span>{scanningIntel ? t('hub.patrolling2') : t('hub.patrolNow')}</span>
                    </button>
                  </div>

                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span className={`sesame-hub-row-icon ${proactive.quantWindowEnabled ? 'is-active' : ''}`}>
                        <CalendarClock size={15} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">{t('hub.quantWindowTitle')}</span>
                        <span className="sesame-hub-row-sub">
                          {proactive.quantWindowEnabled
                            ? t('hub.quantWindow', { time: proactive.quantWindowTime || '14:35' })
                            : t('hub.noSchedule')}
                          {pendingOrders?.length > 0 ? t('hub.pendingOrders', { count: pendingOrders.length }) : ''}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">
                  {t('hub.enabledStrategies', { count: activeStrategies.length })}
                </div>
                <div className="sesame-hub-list">
                  {activeStrategies.map((st) => (
                    <div key={st.id} className="sesame-hub-row">
                      <div className="sesame-hub-row-main is-static">
                        <span className="sesame-hub-row-icon is-active">
                          <ShieldCheck size={15} />
                        </span>
                        <span className="sesame-hub-row-copy">
                          <span className="sesame-hub-row-title">{st.name}</span>
                          <span className="sesame-hub-row-sub">
                            {t('hub.categoryLine', { category: st.category || t('hub.riskDiscipline'), summary: st.summary })}
                          </span>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {dcaPlans.length > 0 && (
                <div className="sesame-hub-group">
                  <div className="sesame-hub-group-label">
                    {t('hub.dcaPlans', { count: dcaPlans.length })}
                  </div>
                  <div className="sesame-hub-list">
                    {dcaPlans.map((plan) => (
                      <div key={plan.id} className="sesame-hub-row">
                        <div className="sesame-hub-row-main is-static">
                          <span className="sesame-hub-row-icon">
                            <CalendarClock size={15} />
                          </span>
                          <span className="sesame-hub-row-copy">
                            <span className="sesame-hub-row-title">
                              {plan.fundName || plan.fundCode}
                            </span>
                            <span className="sesame-hub-row-sub num-tabular">
                              {t('hub.planAmount', { side: plan.direction === 'sell' ? t('hub.trim') : t('hub.add'), amount: plan.amount })}
                            </span>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
