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
  { id: 'history', label: '聊天历史', icon: List },
  { id: 'models', label: '模型设置', icon: Cpu },
  { id: 'persona', label: '人设与记忆', icon: Fingerprint },
  { id: 'shortcuts', label: '快捷指令', icon: Zap },
  { id: 'tasks', label: '策略与任务', icon: ShieldCheck },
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
  return `${d.getMonth() + 1}月${d.getDate()}日`;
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
  avatarState = { state: 'idle', tone: 'online', statusText: '在线 · 盯盘中' },
  hasApiKey = false,
  scanningIntel = false,
  onClose,
  onNewChat,
  onOpenAISettings,
  onOpenStrategyLibrary,
  onRunIntelPatrol,
  onNotify,
}) {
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
      onNotify?.('请填写指令名称与执行内容');
      return;
    }
    addCustomShortcut({ label: lbl, prompt: prm });
    setShortcutLabel('');
    setShortcutPrompt('');
    setShowAddShortcut(false);
    onNotify?.(`已添加快捷指令「${lbl}」`);
  };

  const handleQuickSwitchProvider = (pid) => {
    settings.selectProvider(pid);
    const meta = getProviderById(pid);
    const savedModel = settings.providerConfigs?.[pid]?.model || meta.defaultModel;
    onNotify?.(`已切换模型：${meta.name} · ${savedModel}`);
  };

  const handleCreateTopic = (e) => {
    e.preventDefault();
    const created = addCustomTopic(newTopicInput);
    if (!created) {
      onNotify?.('请输入专题名称');
      return;
    }
    setSelectedTopicId(created.id);
    setNewTopicInput('');
    setShowTopicEditor(false);
    onNotify?.(`已新建专题「${created.label}」`);
  };

  const handleAddRule = (e) => {
    e.preventDefault();
    const parsed = addClassificationRule(newRuleInput);
    if (!parsed) {
      onNotify?.('请按类似“聊到美债、纳指的都归进海外配置”的句式告诉芝麻');
      return;
    }
    setNewRuleInput('');
    setShowRuleEditor(false);
    onNotify?.(`已记住规则：命中「${parsed.keywords.join(' / ')}」自动归入「${parsed.topicLabel}」`);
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
    onNotify?.(`已生成「${card.title}」复盘档案`);
  };

  const renderSessionRow = (s) => {
    const isCurrent = s.id === activeSessionId;
    const isRecorded = recordedSessionIds.has(s.id);
    const topicLabel = s.topicMeta?.topicLabel || '日常问答';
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
            <span className="sesame-hub-row-title">{s.displayTitle || s.title || '新对话'}</span>
            <span className="sesame-hub-row-sub">{s.displaySummary || '空白会话'}</span>
            <span className="sesame-hub-v56-meta num-tabular">
              <span className={`sesame-hub-v56-topic ${isCurrent ? 'is-accent' : ''}`}>
                {topicLabel}
              </span>
              <span>
                {formatTimeShort(s.updatedAt)} · {s.messages?.length || 0} 条
                {isCurrent ? ' · 当前' : ''}
              </span>
            </span>
          </span>
        </button>
        <div className="sesame-hub-v56-row-actions">
          <button
            type="button"
            className={`sesame-hub-v56-note-btn ${isRecorded ? 'is-done' : ''}`}
            aria-label={`将「${s.displayTitle || '对话'}」记入今日复盘`}
            title={isRecorded ? '已记入今日复盘' : '记入今日复盘'}
            onClick={() => {
              recordConclusionToTodayReview({
                sessionId: s.id,
                title: s.displayTitle || s.title || '对话结论',
                conclusion: s.displaySummary || s.displayTitle || '重要讨论结论',
                pnlAmount: portfolioSnapshot?.totalDayProfit || 0,
                pnlPct: portfolioSnapshot?.totalDayProfitPct || 0,
              });
              onNotify?.('已记入今日复盘档案');
            }}
          >
            {isRecorded ? <BookmarkCheck size={15} strokeWidth={2} /> : <BookmarkPlus size={15} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="sesame-hub-row-del"
            aria-label={`删除会话 ${s.displayTitle || s.title || '新对话'}`}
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
      aria-label="芝麻控制中心"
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
          aria-label="返回"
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
          aria-label="新建芝麻对话"
          title="新建对话"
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
          <h2 className="sesame-hub-name">芝麻</h2>
          <p className="sesame-hub-status">
            <span className={`sesame-live-dot tone-${avatarState.tone}`} aria-hidden="true" />
            <span>
              {hasApiKey
                ? `${avatarState.statusText} · ${providerMeta.name}`
                : '在线 · 本机量化查账引擎'}
            </span>
          </p>
        </div>

        {/* 5 图标液态玻璃分栏胶囊（对标参考图布局） */}
        <div className="sesame-hub-seg-bar" role="tablist" aria-label="芝麻功能分栏">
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
              <div className="sesame-hub-v56-seg" role="tablist" aria-label="会话与档案分流">
                <button
                  type="button"
                  role="tab"
                  aria-selected={historySection === 'chats'}
                  className={`sesame-hub-v56-seg-btn ${historySection === 'chats' ? 'is-active' : ''}`}
                  onClick={() => setHistorySection('chats')}
                >
                  <span>对话</span>
                  <span className="sesame-hub-v56-count num-tabular">{normalSessions.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={historySection === 'intel'}
                  className={`sesame-hub-v56-seg-btn ${historySection === 'intel' ? 'is-active' : ''}`}
                  onClick={() => setHistorySection('intel')}
                >
                  <span>情报</span>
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
                  <span>复盘</span>
                  <span className="sesame-hub-v56-count num-tabular">{(reviewArchives || []).length}</span>
                </button>
              </div>

              {/* ---------- 子视图 1：自由对话（混合专题 + 一句话规则 + 草稿折叠） ---------- */}
              {historySection === 'chats' && (
                <>
                  <div className="sesame-hub-v56-chips" role="group" aria-label="对话专题筛选">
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
                              aria-label={`删除自定义专题 ${chip.label}`}
                              title="删除专题"
                              onClick={() => {
                                removeCustomTopic(chip.id);
                                setSelectedTopicId('all');
                                onNotify?.(`已删除专题「${chip.label}」`);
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
                      <span>专题</span>
                    </button>
                  </div>

                  {showTopicEditor && (
                    <form className="sesame-hub-v56-inline-form" onSubmit={handleCreateTopic}>
                      <input
                        type="text"
                        className="sesame-hub-v56-input"
                        value={newTopicInput}
                        onChange={(e) => setNewTopicInput(e.target.value)}
                        placeholder="输入自定义专题名，如：红利低波"
                        maxLength={12}
                      />
                      <button type="submit" className="sesame-hub-v56-btn-primary">
                        创建
                      </button>
                    </form>
                  )}

                  {/* 一句话教芝麻归类规则轻提示条 */}
                  <div className="sesame-hub-v56-rule-strip">
                    <div className="sesame-hub-v56-rule-left">
                      <SlidersHorizontal size={14} strokeWidth={2} />
                      <span className="sesame-hub-v56-rule-text">
                        {classificationRules?.length > 0
                          ? `规则：“${classificationRules[0].rawText}”`
                          : 'AI 自动归类已开启 · 一句话教芝麻按习惯分专题'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="sesame-hub-v56-text-btn"
                      onClick={() => setShowRuleEditor((v) => !v)}
                    >
                      {showRuleEditor ? '收起' : '教芝麻'}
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
                          placeholder="例：聊到美债、纳指的都归进海外配置"
                        />
                        <button type="submit" className="sesame-hub-v56-btn-primary">
                          记住
                        </button>
                      </form>
                      {classificationRules?.length > 0 && (
                        <div className="sesame-hub-v56-rule-list">
                          {classificationRules.map((r) => (
                            <div key={r.id} className="sesame-hub-v56-rule-item">
                              <span>
                                命中「{r.keywords.join(' / ')}」→ {r.topicLabel}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-row-del"
                                aria-label="删除规则"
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
                      <div className="sesame-hub-group-label">今天</div>
                      <div className="sesame-hub-list">
                        {groupedSessions.today.map(renderSessionRow)}
                      </div>
                    </div>
                  )}

                  {groupedSessions.earlier.length > 0 && (
                    <div className="sesame-hub-group">
                      <div className="sesame-hub-group-label">更早</div>
                      <div className="sesame-hub-list">
                        {groupedSessions.earlier.map(renderSessionRow)}
                      </div>
                    </div>
                  )}

                  {groupedSessions.today.length === 0 && groupedSessions.earlier.length === 0 && (
                    <div className="sesame-hub-v56-empty">
                      <p>当前专题下暂无对话</p>
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={() => {
                          onNewChat?.();
                          onClose?.();
                        }}
                      >
                        <Plus size={13} strokeWidth={2} />
                        <span>开启新对话</span>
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
                            已自动折叠 {draftSessions.length} 条未完成草稿（≤2 条）
                          </span>
                        </button>
                        <button
                          type="button"
                          className="sesame-hub-v56-clean-btn"
                          onClick={() => {
                            const removed = cleanupIncompleteDrafts();
                            setDraftsExpanded(false);
                            onNotify?.(`已清理 ${removed} 条未完成短草稿`);
                          }}
                        >
                          一键清理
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
                        { id: 'all', label: '全部情报' },
                        { id: 'portfolio', label: '持仓相关' },
                        { id: 'linked', label: '已转对话' },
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
                          onNotify?.('已全部标为已读');
                        }}
                      >
                        全部已读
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
                                    <strong>一手原文摘录：</strong>
                                    <span>{item.rawSnippet}</span>
                                  </div>
                                )}
                                {item.pricedIn?.detail && (
                                  <div className="sesame-hub-v56-intel-extra-line num-tabular">
                                    <strong>盘面快照：</strong>
                                    <span>{item.pricedIn.detail}</span>
                                  </div>
                                )}
                              </div>
                            )}
                            <div className="sesame-hub-v56-intel-meta-row">
                              <span className="sesame-hub-v56-cat-tag">
                                {item.noticeCategory || '盘中快评'}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-v56-expand-btn"
                                onClick={toggleExpand}
                                aria-expanded={isExpanded}
                              >
                                <span>{isExpanded ? '收起全文' : '展开全文'}</span>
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
                                    title={domainLabel ? `前往${domainLabel}查看原文` : '查看原文'}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      if (!item.read) markIntelRead(item.id);
                                      openExternalUrl(sourceUrl);
                                    }}
                                  >
                                    <ExternalLink size={12} strokeWidth={2.2} />
                                    <span>查看原文</span>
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
                                <span>{isLinked ? '查看深聊' : '带上下文深聊'}</span>
                                <ArrowRight size={13} strokeWidth={2} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="sesame-hub-v56-empty">
                      <p>暂无情报推送记录，后续盯盘与快讯将同步推送至聊天窗口并收纳于此方便复盘</p>
                      {onRunIntelPatrol && (
                        <button
                          type="button"
                          className="sesame-hub-pill-action spring-press"
                          disabled={scanningIntel}
                          onClick={() => onRunIntelPatrol()}
                        >
                          <Radio size={13} strokeWidth={2} />
                          <span>{scanningIntel ? '巡检中…' : '立即巡检一次情报'}</span>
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
                    <div className="sesame-hub-v56-period-seg" role="tablist" aria-label="复盘周期">
                      {[
                        { id: 'daily', label: '日复盘' },
                        { id: 'weekly', label: '周复盘' },
                        { id: 'monthly', label: '月复盘' },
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
                      <span>生成本期</span>
                    </button>
                  </div>

                  {/* 当期汇总轻指标带 */}
                  <div className="sesame-hub-v56-metrics">
                    <div className="sesame-hub-v56-metric">
                      <span className="sesame-hub-v56-metric-label">今日估算</span>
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
                      <span className="sesame-hub-v56-metric-label">沉淀复盘</span>
                      <span className="sesame-hub-v56-metric-val num-tabular">
                        {filteredReviews.length} 篇
                      </span>
                    </div>
                    <div className="sesame-hub-v56-metric">
                      <span className="sesame-hub-v56-metric-label">收录结论</span>
                      <span className="sesame-hub-v56-metric-val num-tabular">
                        {filteredReviews.reduce((acc, r) => acc + (r.notes?.length || 0), 0)} 条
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
                              芝麻点评：{rev.aiComment}
                            </div>
                            <div className="sesame-hub-v56-intel-foot">
                              <span className="sesame-hub-v56-cat-tag num-tabular">
                                {rev.pnlScopeLabel ? `${rev.pnlScopeLabel} · ` : ''}
                                {rev.notes?.length > 0
                                  ? `含 ${rev.notes.length} 条对话摘录`
                                  : '结构化归档'}
                              </span>
                              <button
                                type="button"
                                className="sesame-hub-v56-text-btn"
                                onClick={() => {
                                  openReviewFollowUp(rev.id);
                                  onClose?.();
                                }}
                              >
                                {hasLinked ? '继续追问 →' : '点进追问 →'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="sesame-hub-v56-empty">
                      <p>还没有本期复盘档案，点击右上角「生成本期」或在对话列表一键「记入今日复盘」</p>
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={handleGenerateCurrentReview}
                      >
                        <Plus size={13} strokeWidth={2} />
                        <span>生成第一篇复盘</span>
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
                <span className="sesame-hub-sec-title">当前模型服务</span>
                <button
                  type="button"
                  className="sesame-hub-pill-action spring-press"
                  onClick={() => {
                    onClose?.();
                    onOpenAISettings?.('ai');
                  }}
                >
                  <Settings2 size={13} strokeWidth={2.2} />
                  <span>详细配置</span>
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
                      {hasApiKey ? `${providerMeta.name} · ${settings.model}` : '未配置大模型 API Key'}
                    </span>
                    <span className="sesame-hub-row-sub">
                      {hasApiKey
                        ? settings.visionModel
                          ? `识图模型：${settings.visionModel}`
                          : '点击管理 API Key、拉取最新模型与测速'
                        : '点击粘贴 DeepSeek / MiniMax / 通义 / Gemini Key'}
                    </span>
                  </div>
                </div>
                <ChevronRight size={16} className="sesame-hub-chevron" />
              </button>

              {configuredProviders.length > 0 && (
                <div className="sesame-hub-group">
                  <div className="sesame-hub-group-label">已配 Key 厂商 · 一键秒切</div>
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
                <div className="sesame-hub-group-label">芝麻默认查账账户视角</div>
                <div className="sesame-hub-account-pills">
                  <button
                    type="button"
                    className={`sesame-hub-acc-chip spring-press ${selectedAccountId === 'all' ? 'is-selected' : ''}`}
                    onClick={() => {
                      selectAccount('all');
                      onNotify?.('芝麻查账视角：全部账户');
                    }}
                  >
                    <Wallet size={13} />
                    <span>全部账户</span>
                  </button>
                  {accounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      className={`sesame-hub-acc-chip spring-press ${selectedAccountId === acc.id ? 'is-selected' : ''}`}
                      onClick={() => {
                        selectAccount(acc.id);
                        onNotify?.(`芝麻查账视角：${acc.name}`);
                      }}
                    >
                      <span>{acc.name}</span>
                      {acc.role === 'real' && <em className="sesame-role-tag is-real">实</em>}
                      {acc.role === 'sim' && <em className="sesame-role-tag is-sim">模</em>}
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
                <span className="sesame-hub-sec-title">芝麻人设风格</span>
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
                        onNotify?.(`芝麻人设已切换为「${p.name}」`);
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
                    个人长期记忆（{memories.length}）
                  </span>
                  <span className="sesame-hub-sec-meta">每轮自动注入 · 支持长文本</span>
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
                  已启用 {enabledShortcutCount} 项快捷指令
                </span>
                <div className="sesame-hub-head-btns">
                  <button
                    type="button"
                    className="sesame-hub-pill-action spring-press"
                    onClick={() => setShowAddShortcut((v) => !v)}
                  >
                    <Plus size={13} strokeWidth={2.3} />
                    <span>{showAddShortcut ? '收起' : '自定义'}</span>
                  </button>
                  <button
                    type="button"
                    className="sesame-hub-icon-ghost"
                    title="恢复默认指令"
                    aria-label="恢复默认指令"
                    onClick={() => {
                      resetShortcuts();
                      onNotify?.('已恢复默认快捷指令');
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              </div>

              <p className="sesame-hub-hint">
                开启的指令会收纳在聊天输入框右上角轻浮窗中，随手一点直达，不遮挡对话。
              </p>

              {showAddShortcut && (
                <form className="sesame-shortcut-form" onSubmit={handleAddShortcutSubmit}>
                  <input
                    type="text"
                    className="sesame-hub-input"
                    value={shortcutLabel}
                    onChange={(e) => setShortcutLabel(e.target.value)}
                    placeholder="指令名称（如：收盘复盘）"
                    maxLength={14}
                  />
                  <textarea
                    rows={2}
                    className="sesame-hub-textarea"
                    value={shortcutPrompt}
                    onChange={(e) => setShortcutPrompt(e.target.value)}
                    placeholder="点击后自动发给芝麻的提示词..."
                    maxLength={320}
                  />
                  <button type="submit" className="sesame-hub-save-btn is-full spring-press">
                    保存并加入快捷栏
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
                            aria-label={`删除自定义指令 ${sc.label}`}
                            onClick={() => removeShortcut(sc.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                        <Switch
                          aria-label={`开关快捷指令 ${sc.label}`}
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
                  {scheduledTaskTotal} 项预定任务与纪律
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
                  <span>策略库</span>
                </button>
              </div>

              <div className="sesame-hub-group">
                <ProactiveFrequencyControl onNotify={onNotify} />
              </div>

              {!isIosNative() && (
              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">纯端侧极致后台保活与 OPPO 流体云</div>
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
                        <span className="sesame-hub-row-title">盘中常驻盯盘保活（前台服务 + WorkManager）</span>
                        <span className="sesame-hub-row-sub">
                          纯端侧零云端：切后台保持实时流体云胶囊 + 15分钟 WorkManager 兜底巡检
                        </span>
                      </span>
                    </div>
                    <Switch
                      aria-label="盘中常驻盯盘保活"
                      checked={Boolean(proactive.backgroundWatchEnabled)}
                      onCheckedChange={async (checked) => {
                        proactive.updateProactiveSettings({ backgroundWatchEnabled: checked });
                        if (checked) {
                          await startPersistentMarketWatch();
                          await syncBackgroundWatchdog(
                            buildNativeWatchdogPolicySnapshot(useProactiveStore.getState())
                          );
                          onNotify?.('已开启盘中端侧保活与 15 分钟后台兜底巡检');
                        } else {
                          await stopPersistentMarketWatch();
                          onNotify?.('已关闭盘中常驻前台保活（保留普通定时兜底）');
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
                        <span className="sesame-hub-row-title">流体云实时胶囊（Android 16）</span>
                        <span className="sesame-hub-row-sub">
                          {!fluidCap?.isNative
                            ? '安卓客户端任务/盯盘期间自动挂流体云并后台保活，完成后提醒点开'
                            : fluidCap.supported && fluidCap.canPostPromoted
                              ? '已授权就绪 · 切后台自动进流体云胶囊，完成后点开直达结果'
                              : fluidCap.supported
                                ? '系统支持流体云，请点击右侧开启「实时活动/流体云」授权'
                                : `当前系统 API ${fluidCap.sdkInt || '-'} · 自动降级为高优后台进度通知`}
                        </span>
                      </span>
                    </div>
                    {fluidCap?.isNative && (
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={async () => {
                          const ok = await openFluidCloudSettings();
                          if (!ok) onNotify?.('请在系统「设置 → 通知 → 流体云/实时活动」中允许芝麻养基');
                        }}
                      >
                        <span>去授权</span>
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
                        <span className="sesame-hub-row-title">电池优化豁免与后台自启</span>
                        <span className="sesame-hub-row-sub">
                          {!fluidCap?.isNative
                            ? '在安卓真机上豁免省电限制，可大幅提升退后台熄屏送达率'
                            : fluidCap.ignoringBatteryOptimizations
                              ? '已加入系统电池优化白名单 · 退后台熄屏保活已就绪'
                              : '尚未豁免省电限制 · 建议允许「无限制」防止熄屏冻结'}
                        </span>
                      </span>
                    </div>
                    {fluidCap?.isNative && !fluidCap?.ignoringBatteryOptimizations && (
                      <button
                        type="button"
                        className="sesame-hub-pill-action spring-press"
                        onClick={async () => {
                          const ok = await openBatteryOptimizationSettings();
                          if (!ok) onNotify?.('请到「设置 → 电池 → 应用耗电管理」中设为允许完全后台行为');
                        }}
                      >
                        <span>去豁免</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              )}

              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">主动巡检与盘尾提醒</div>
                <div className="sesame-hub-list">
                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span className={`sesame-hub-row-icon ${proactive.intelEnabled ? 'is-active' : ''}`}>
                        <Radio size={15} className={scanningIntel ? 'apple-spin' : ''} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">5 路一手金融情报巡检</span>
                        <span className="sesame-hub-row-sub">
                          {proactive.intelEnabled
                            ? `已启用 · 今日 AI 润色 ${getTodayProactiveStats(proactive).aiBriefUsedToday}/${proactive.aiBriefDailyBudget ?? 2}`
                            : '当前已关闭（可在设置中开启）'}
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
                      <span>{scanningIntel ? '巡检中' : '立即巡检'}</span>
                    </button>
                  </div>

                  <div className="sesame-hub-row">
                    <div className="sesame-hub-row-main is-static">
                      <span className={`sesame-hub-row-icon ${proactive.quantWindowEnabled ? 'is-active' : ''}`}>
                        <CalendarClock size={15} />
                      </span>
                      <span className="sesame-hub-row-copy">
                        <span className="sesame-hub-row-title">交易日盘尾量化决策窗</span>
                        <span className="sesame-hub-row-sub">
                          {proactive.quantWindowEnabled
                            ? `周一至周五 ${proactive.quantWindowTime || '14:35'} 准点核对`
                            : '未开启定时通知'}
                          {pendingOrders?.length > 0 ? ` · ${pendingOrders.length} 笔待复核单` : ''}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="sesame-hub-group">
                <div className="sesame-hub-group-label">
                  已启用策略纪律（{activeStrategies.length}）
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
                            {st.category || '风控纪律'} · {st.summary}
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
                    定时加减仓计划（{dcaPlans.length}）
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
                              {plan.direction === 'sell' ? '定时减仓' : '定时加仓'} · ¥{plan.amount}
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
