/**
 * useChatStore — 「芝麻养基」v5.6.0 AI 会话、情报收件箱与复盘档案三类分流持久化存储
 * - 自由对话（sessions）：支持混合专题分类、AI 静默起标题、短草稿折叠与一键清理
 * - 主动情报（intelInbox）：专属收件箱，不再插入普通聊天流，点一条可带上下文拉起专属深聊
 * - 复盘档案（reviewArchives）：独立日/周/月结构化卡片，支持把好结论一键「记入今日复盘」与点进追问
 */

import { create } from 'zustand';
import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
import useProactiveStore, {
  deriveProactivityPolicyFromLimit,
  getProactivityTierById,
  getTodayProactiveStats,
} from './useProactiveStore.js';
import {
  PRESET_TOPICS,
  buildStructuredReview,
  formatPeriodKey,
  formatSafeCurrencyPnl,
  formatSafePctPnl,
  isIncompleteDraftSession,
  parseNaturalRule,
  synthesizeCleanSessionTitle,
} from '../utils/sesameSessionEngine.js';

const STORAGE_KEY = 'yangji-advisor-chats-v1';
const META_STORAGE_KEY = 'yangji-sesame-hub-v560';
const MAX_SESSIONS = 30;
const MAX_MSGS_PER_SESSION = 60;
const MAX_INTEL_ITEMS = 60;
const MAX_REVIEW_ITEMS = 90;

function createEmptySession(title = '新对话', extra = {}) {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    topicId: extra.topicId || '',
    manualTopicId: extra.manualTopicId || '',
    sourceType: extra.sourceType || 'chat', // chat | intel_followup | review_followup
    sourceRefId: extra.sourceRefId || '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: Array.isArray(extra.messages) ? extra.messages : [],
  };
}

function loadChatState() {
  try {
    const parsed = loadWithMigration(STORAGE_KEY);
    if (!parsed) {
      const s = createEmptySession();
      return { sessions: [s], activeSessionId: s.id };
    }
    const sessions =
      Array.isArray(parsed.sessions) && parsed.sessions.length > 0
        ? parsed.sessions.slice(0, MAX_SESSIONS)
        : [createEmptySession()];
    const activeSessionId = sessions.some((s) => s.id === parsed.activeSessionId)
      ? parsed.activeSessionId
      : sessions[0].id;
    return { sessions, activeSessionId };
  } catch {
    const s = createEmptySession();
    return { sessions: [s], activeSessionId: s.id };
  }
}

function loadMetaState() {
  try {
    const parsed = loadWithMigration(META_STORAGE_KEY);
    if (!parsed) {
      return {
        intelInbox: [],
        reviewArchives: [],
        customTopics: [],
        classificationRules: [],
      };
    }
    return {
      intelInbox: Array.isArray(parsed.intelInbox) ? parsed.intelInbox.slice(0, MAX_INTEL_ITEMS) : [],
      reviewArchives: Array.isArray(parsed.reviewArchives)
        ? parsed.reviewArchives.slice(0, MAX_REVIEW_ITEMS)
        : [],
      customTopics: Array.isArray(parsed.customTopics) ? parsed.customTopics : [],
      classificationRules: Array.isArray(parsed.classificationRules)
        ? parsed.classificationRules
        : [],
    };
  } catch {
    return {
      intelInbox: [],
      reviewArchives: [],
      customTopics: [],
      classificationRules: [],
    };
  }
}

function saveChatState(sessions, activeSessionId) {
  const trimmed = sessions.slice(0, MAX_SESSIONS).map((s) => ({
    ...s,
    messages: (s.messages || []).slice(-MAX_MSGS_PER_SESSION),
  }));
  try {
    localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(withSchemaVersion({ sessions: trimmed, activeSessionId }))
      );
  } catch (err) {
    try {
      const stripped = trimmed.map((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          Array.isArray(m.images) && m.images.length > 0
            ? { ...m, images: [], hadImagesCount: m.images.length }
            : m
        ),
      }));
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(withSchemaVersion({ sessions: stripped, activeSessionId }))
      );
    } catch {
      console.warn('[useChatStore] 保存会话失败:', err);
    }
  }
}

function saveMetaState(meta) {
  try {
    localStorage.setItem(
      META_STORAGE_KEY,
      JSON.stringify(
        withSchemaVersion({
          intelInbox: (meta.intelInbox || []).slice(0, MAX_INTEL_ITEMS),
          reviewArchives: (meta.reviewArchives || []).slice(0, MAX_REVIEW_ITEMS),
          customTopics: meta.customTopics || [],
          classificationRules: meta.classificationRules || [],
        })
      )
    );
  } catch (err) {
    console.warn('[useChatStore] 保存情报/复盘/专题配置失败:', err);
  }
}

let persistTimer = null;
let pendingPersistSnapshot = null;

function cancelScheduledPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingPersistSnapshot = null;
}

function flushScheduledPersist() {
  if (!pendingPersistSnapshot) return;
  const snap = pendingPersistSnapshot;
  cancelScheduledPersist();
  saveChatState(snap.sessions, snap.activeSessionId);
}

function schedulePersist(sessions, activeSessionId, delayMs = 750) {
  pendingPersistSnapshot = { sessions, activeSessionId };
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    flushScheduledPersist();
  }, delayMs);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', flushScheduledPersist);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushScheduledPersist();
  });
}

const useChatStore = create((set, get) => {
  const initialChat = loadChatState();
  const initialMeta = loadMetaState();

  return {
    sessions: initialChat.sessions,
    activeSessionId: initialChat.activeSessionId,
    intelInbox: initialMeta.intelInbox,
    reviewArchives: initialMeta.reviewArchives,
    customTopics: initialMeta.customTopics,
    classificationRules: initialMeta.classificationRules,

    getActiveSession: () => {
      const { sessions, activeSessionId } = get();
      return sessions.find((s) => s.id === activeSessionId) || sessions[0];
    },

    createSession: (title = '新对话', extra = {}) => {
      const next = createEmptySession(title, extra);
      set((state) => {
        const cur = state.sessions.find((s) => s.id === state.activeSessionId);
        if (
          cur &&
          cur.messages.length === 0 &&
          (!extra.messages || extra.messages.length === 0) &&
          !extra.forceNew
        ) {
          return state;
        }
        const sessions = [next, ...state.sessions].slice(0, MAX_SESSIONS);
        cancelScheduledPersist();
        saveChatState(sessions, next.id);
        return { sessions, activeSessionId: next.id };
      });
      return get().activeSessionId;
    },

    selectSession: (id) => {
      set((state) => {
        if (!state.sessions.some((s) => s.id === id)) return state;
        cancelScheduledPersist();
        saveChatState(state.sessions, id);
        return { activeSessionId: id };
      });
    },

    deleteSession: (id) => {
      set((state) => {
        let sessions = state.sessions.filter((s) => s.id !== id);
        if (sessions.length === 0) {
          sessions = [createEmptySession()];
        }
        const activeSessionId =
          state.activeSessionId === id ? sessions[0].id : state.activeSessionId;
        cancelScheduledPersist();
        saveChatState(sessions, activeSessionId);
        return { sessions, activeSessionId };
      });
    },

    /**
     * 一键清理所有未完成的短草稿（如 ≤2 条消息的「已停止生成」）
     */
    cleanupIncompleteDrafts: () => {
      let removedCount = 0;
      set((state) => {
        const kept = state.sessions.filter((s) => {
          const isDraft = isIncompleteDraftSession(s, state.activeSessionId);
          if (isDraft) removedCount += 1;
          return !isDraft;
        });
        const nextSessions = kept.length > 0 ? kept : [createEmptySession()];
        const nextActiveId = nextSessions.some((s) => s.id === state.activeSessionId)
          ? state.activeSessionId
          : nextSessions[0].id;
        cancelScheduledPersist();
        saveChatState(nextSessions, nextActiveId);
        return { sessions: nextSessions, activeSessionId: nextActiveId };
      });
      return removedCount;
    },

    appendMessage: (sessionId, message) => {
      const msg = {
        id: message.id || `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
        ...message,
      };
      set((state) => {
        const sessions = state.sessions.map((s) => {
          if (s.id !== sessionId) return s;
          const nextMessages = [...s.messages, msg].slice(-MAX_MSGS_PER_SESSION);
          const draftSession = { ...s, messages: nextMessages };
          const isFirstUser = s.messages.length === 0 && msg.role === 'user';
          const autoTitle = isFirstUser ? synthesizeCleanSessionTitle(draftSession) : s.title;
          return {
            ...s,
            title: autoTitle,
            updatedAt: Date.now(),
            messages: nextMessages,
          };
        });
        cancelScheduledPersist();
        saveChatState(sessions, state.activeSessionId);
        return { sessions };
      });
      return msg.id;
    },

    updateMessage: (sessionId, messageId, updater, options = {}) => {
      const mode = options?.persist || 'debounced';
      set((state) => {
        const sessions = state.sessions.map((s) => {
          if (s.id !== sessionId) return s;
          return {
            ...s,
            updatedAt: Date.now(),
            messages: s.messages.map((m) => {
              if (m.id !== messageId) return m;
              return typeof updater === 'function' ? updater(m) : { ...m, ...updater };
            }),
          };
        });
        if (mode === 'immediate') {
          cancelScheduledPersist();
          saveChatState(sessions, state.activeSessionId);
        } else if (mode === 'debounced') {
          schedulePersist(sessions, state.activeSessionId, 750);
        }
        return { sessions };
      });
    },

    flushPersistence: () => {
      flushScheduledPersist();
    },

    /**
     * v5.6.1 双轨并存：主动情报推送同时投递到：
     * 1) 专属 `intelInbox` 情报分类收件箱（方便集中复盘、展开全文、跳原文与深聊）；
     * 2) 当前正常聊天窗口（让用户在日常聊天界面一眼看到并直接追问）。
     * 两条链路同源幂等去重，绝不重复刷屏；并在底层写入口加装硬上限底线门禁，防止任何绕过路径突破每日上限。
     */
    appendProactiveMessage: (message, options = {}) => {
      const state = get();
      const intel = message?.proactiveIntel || null;
      const dedupKey = intel?.id || message?.dedupKey || '';

      // 底层硬上限底线门禁：非手动 force 且非已原子占坑的写入，若已关闭或今日配额已满直接拦截
      if (!options?.manualForce && !options?.quotaAlreadyConsumed) {
        const p = useProactiveStore.getState();
        const limit =
          typeof p.dailyChatLimit === 'number'
            ? p.dailyChatLimit
            : getProactivityTierById(p.proactivityTier).maxDailyChatMessages;
        const policy = deriveProactivityPolicyFromLimit(limit);
        const todayStats = getTodayProactiveStats(p, Date.now());
        if (
          !p.enabled ||
          policy.maxDailyChatMessages <= 0 ||
          todayStats.proactiveChatCountToday >= policy.maxDailyChatMessages
        ) {
          return null;
        }
      }

      if (dedupKey) {
        const existsInInbox = (state.intelInbox || []).some((it) => it.dedupKey === dedupKey);
        if (existsInInbox) return null;
      }

      const now = Date.now();
      const itemId = message.id || `intel-${now}-${Math.random().toString(36).slice(2, 6)}`;
      const rawContent = String(message.content || '').trim();
      const title =
        intel?.title ||
        rawContent
          .replace(/^【[^】]+】\s*/, '')
          .split(/[。\n]/)[0]
          .slice(0, 42) ||
        '芝麻主动情报快评';

      const newItem = {
        id: itemId,
        dedupKey: dedupKey || itemId,
        sourceLabel: intel?.sourceLabel || (message.model?.includes('陪伴') ? '芝麻主动盯盘' : '一手快讯'),
        primaryLevel: intel?.primaryLevel || '',
        noticeCategory: intel?.noticeCategory || '盘中快评',
        publishedAt: intel?.publishedAt || '',
        title,
        summary: rawContent,
        rawSnippet: intel?.rawSnippet || '',
        matchedFunds: Array.isArray(intel?.matchedFunds) ? intel.matchedFunds : [],
        matchedStocks: Array.isArray(intel?.matchedStocks) ? intel.matchedStocks : [],
        pricedIn: intel?.pricedIn || null,
        actionHint: intel?.actionHint || '',
        impactScore: Number(intel?.impactScore || 0),
        isCriticalStatutory: Boolean(intel?.isCriticalStatutory),
        sourceUrl: intel?.sourceUrl || intel?.url || intel?.link || '',
        pdfUrl: intel?.pdfUrl || '',
        personaName: intel?.personaName || '',
        usedLlm: Boolean(intel?.usedLlm),
        model: message.model || '芝麻主动简报',
        createdAt: now,
        read: false,
        linkedSessionId: '',
      };

      const chatMsg = {
        id: `m-pro-${now}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        isProactive: true,
        proactiveDedupKey: dedupKey || itemId,
        intelId: itemId,
        content: rawContent,
        model: message.model || '芝麻主动简报',
        ...(intel ? { proactiveIntel: { ...intel, sourceUrl: newItem.sourceUrl, pdfUrl: newItem.pdfUrl } } : {}),
        createdAt: now,
      };

      set((prev) => {
        const intelInbox = [newItem, ...(prev.intelInbox || [])].slice(0, MAX_INTEL_ITEMS);

        // 同步投递到当前活跃聊天窗口（若无活跃会话则自动建一条默认会话），并按 dedupKey 幂等防重
        let sessions = prev.sessions || [];
        let targetId = prev.activeSessionId;
        if (!targetId || !sessions.some((s) => s.id === targetId)) {
          if (sessions.length > 0) {
            targetId = sessions[0].id;
          } else {
            const fallback = createEmptySession();
            sessions = [fallback];
            targetId = fallback.id;
          }
        }

        const nextSessions = sessions.map((s) => {
          if (s.id !== targetId) return s;
          const alreadyInChat = (s.messages || []).some(
            (m) => m.proactiveDedupKey && m.proactiveDedupKey === chatMsg.proactiveDedupKey
          );
          if (alreadyInChat) return s;
          return {
            ...s,
            updatedAt: now,
            messages: [...(s.messages || []), chatMsg].slice(-MAX_MSGS_PER_SESSION),
          };
        });

        cancelScheduledPersist();
        saveChatState(nextSessions, targetId);
        saveMetaState({ ...prev, intelInbox });
        return { sessions: nextSessions, activeSessionId: targetId, intelInbox };
      });

      return itemId;
    },

    markIntelRead: (intelId) => {
      set((prev) => {
        const intelInbox = (prev.intelInbox || []).map((it) =>
          it.id === intelId ? { ...it, read: true } : it
        );
        saveMetaState({ ...prev, intelInbox });
        return { intelInbox };
      });
    },

    markAllIntelRead: () => {
      set((prev) => {
        const intelInbox = (prev.intelInbox || []).map((it) => ({ ...it, read: true }));
        saveMetaState({ ...prev, intelInbox });
        return { intelInbox };
      });
    },

    deleteIntelItem: (intelId) => {
      set((prev) => {
        const intelInbox = (prev.intelInbox || []).filter((it) => it.id !== intelId);
        saveMetaState({ ...prev, intelInbox });
        return { intelInbox };
      });
    },

    /**
     * 点击情报收件箱中的「带上下文深聊」：
     * 若该情报已关联对话则直接切换过去；否则新建一条专属深聊会话，带入情报全文作为上下文，不污染既有对话。
     */
    openIntelInChat: (intelId) => {
      const state = get();
      const target = (state.intelInbox || []).find((it) => it.id === intelId);
      if (!target) return null;

      if (target.linkedSessionId && state.sessions.some((s) => s.id === target.linkedSessionId)) {
        state.markIntelRead(intelId);
        state.selectSession(target.linkedSessionId);
        return target.linkedSessionId;
      }

      const fundNames = (target.matchedFunds || []).map((f) => f.name).filter(Boolean);
      const contextLines = [
        `【情报上下文 · ${target.sourceLabel}】`,
        target.title,
        fundNames.length > 0 ? `关联持仓：${fundNames.join('、')}` : '',
        '',
        target.summary,
      ]
        .filter(Boolean)
        .join('\n');

      const newSession = createEmptySession(`情报深聊：${target.title.slice(0, 14)}`, {
        topicId: fundNames.length > 0 ? 'diagnosis' : 'daily',
        sourceType: 'intel_followup',
        sourceRefId: target.id,
        messages: [
          {
            id: `m-ctx-${Date.now()}`,
            role: 'assistant',
            isIntelContext: true,
            content: contextLines,
            model: target.model || '芝麻情报上下文',
            createdAt: Date.now(),
          },
        ],
      });

      set((prev) => {
        const sessions = [newSession, ...prev.sessions].slice(0, MAX_SESSIONS);
        const intelInbox = (prev.intelInbox || []).map((it) =>
          it.id === intelId ? { ...it, read: true, linkedSessionId: newSession.id } : it
        );
        cancelScheduledPersist();
        saveChatState(sessions, newSession.id);
        saveMetaState({ ...prev, intelInbox });
        return { sessions, activeSessionId: newSession.id, intelInbox };
      });

      return newSession.id;
    },

    // ==================== 混合专题与一句话归类规则 ====================

    addCustomTopic: (label) => {
      const clean = String(label || '').trim().slice(0, 12);
      if (!clean) return null;
      const preset = PRESET_TOPICS.find((t) => t.id !== 'all' && t.label === clean);
      if (preset) return preset;
      const exists = (get().customTopics || []).find((t) => t.label === clean);
      if (exists) return exists;
      const topic = {
        id: `topic-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        label: clean,
        createdAt: Date.now(),
      };
      set((prev) => {
        const customTopics = [...(prev.customTopics || []), topic];
        saveMetaState({ ...prev, customTopics });
        return { customTopics };
      });
      return topic;
    },

    removeCustomTopic: (topicId) => {
      set((prev) => {
        const customTopics = (prev.customTopics || []).filter((t) => t.id !== topicId);
        const sessions = prev.sessions.map((s) =>
          s.topicId === topicId || s.manualTopicId === topicId
            ? { ...s, topicId: s.topicId === topicId ? '' : s.topicId, manualTopicId: s.manualTopicId === topicId ? '' : s.manualTopicId }
            : s
        );
        cancelScheduledPersist();
        saveChatState(sessions, prev.activeSessionId);
        saveMetaState({ ...prev, customTopics });
        return { customTopics, sessions };
      });
    },

    addClassificationRule: (rawSentence) => {
      const parsed = parseNaturalRule(rawSentence);
      if (!parsed) return null;

      set((prev) => {
        const isPreset = PRESET_TOPICS.some(
          (t) => t.id !== 'all' && t.label === parsed.topicLabel
        );
        const hasTopic =
          isPreset || (prev.customTopics || []).some((t) => t.label === parsed.topicLabel);
        const customTopics = hasTopic
          ? prev.customTopics
          : [
              ...(prev.customTopics || []),
              {
                id: `topic-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                label: parsed.topicLabel,
                createdAt: Date.now(),
              },
            ];
        const classificationRules = [parsed, ...(prev.classificationRules || [])].slice(0, 20);
        saveMetaState({ ...prev, customTopics, classificationRules });
        return { customTopics, classificationRules };
      });
      return parsed;
    },

    removeClassificationRule: (ruleId) => {
      set((prev) => {
        const classificationRules = (prev.classificationRules || []).filter((r) => r.id !== ruleId);
        saveMetaState({ ...prev, classificationRules });
        return { classificationRules };
      });
    },

    // ==================== 复盘档案（日 / 周 / 月结构化卡片） ====================

    generatePeriodicReview: ({
      period = 'daily',
      pnlAmount = 0,
      pnlPct = 0,
      pnlScopeLabel = '',
      operations = [],
      aiComment = '',
      nowMs = Date.now(),
    } = {}) => {
      const periodKey = formatPeriodKey(period, nowMs);
      const existing = (get().reviewArchives || []).find(
        (r) => r.period === period && r.periodKey === periodKey
      );
      const card = buildStructuredReview({
        period,
        nowMs,
        pnlAmount,
        pnlPct,
        pnlScopeLabel,
        operations,
        notes: existing?.notes || [],
        aiComment,
        linkedSessionId: existing?.linkedSessionId || '',
      });

      set((prev) => {
        const filtered = (prev.reviewArchives || []).filter((r) => r.id !== card.id);
        const reviewArchives = [card, ...filtered].slice(0, MAX_REVIEW_ITEMS);
        saveMetaState({ ...prev, reviewArchives });
        return { reviewArchives };
      });

      return card;
    },

    /**
     * 把任意对话的好结论一键「记入今日复盘」
     */
    recordConclusionToTodayReview: ({
      sessionId = '',
      title = '',
      conclusion = '',
      pnlAmount = 0,
      pnlPct = 0,
      nowMs = Date.now(),
    }) => {
      const cleanConclusion = String(conclusion || '').trim().slice(0, 140);
      if (!cleanConclusion) return null;

      const todayKey = formatPeriodKey('daily', nowMs);
      const noteItem = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        sessionId,
        title: String(title || '对话结论').slice(0, 24),
        text: cleanConclusion,
        createdAt: nowMs,
      };

      let targetCard = null;
      set((prev) => {
        const list = prev.reviewArchives || [];
        const existing = list.find((r) => r.period === 'daily' && r.periodKey === todayKey);
        if (existing) {
          const already = (existing.notes || []).some(
            (n) => (sessionId && n.sessionId === sessionId) || n.text === cleanConclusion
          );
          const nextNotes = already ? existing.notes : [noteItem, ...(existing.notes || [])].slice(0, 8);
          targetCard = { ...existing, notes: nextNotes, updatedAt: nowMs };
          const reviewArchives = list.map((r) => (r.id === existing.id ? targetCard : r));
          saveMetaState({ ...prev, reviewArchives });
          return { reviewArchives };
        }

        targetCard = buildStructuredReview({
          period: 'daily',
          nowMs,
          pnlAmount,
          pnlPct,
          operations: [],
          notes: [noteItem],
        });
        const reviewArchives = [targetCard, ...list].slice(0, MAX_REVIEW_ITEMS);
        saveMetaState({ ...prev, reviewArchives });
        return { reviewArchives };
      });

      return targetCard;
    },

    /**
     * 点击复盘卡片「点进追问」：带入该期复盘结构化上下文拉起追问对话；
     * 若已有关联追问会话则幂等复用，防止双击或重复点击产生重复会话。
     */
    openReviewFollowUp: (reviewId) => {
      const state = get();
      const target = (state.reviewArchives || []).find((r) => r.id === reviewId);
      if (!target) return null;

      if (target.linkedSessionId && state.sessions.some((s) => s.id === target.linkedSessionId)) {
        state.selectSession(target.linkedSessionId);
        return target.linkedSessionId;
      }

      const scopeSuffix = target.pnlScopeLabel ? `（${target.pnlScopeLabel}）` : '';
      const lines = [
        `【复盘追问上下文 · ${target.title}】`,
        `当期盈亏${scopeSuffix}：${formatSafeCurrencyPnl(target.pnlAmount)}（${formatSafePctPnl(target.pnlPct)}）`,
        `关键操作：${(target.operations || []).join('；')}`,
        `芝麻点评：${target.aiComment}`,
        target.notes?.length
          ? `收录结论：\n${target.notes.map((n) => `- ${n.title}：${n.text}`).join('\n')}`
          : '',
        '',
        '你可以直接基于这份复盘向我追问仓位调整或下一步计划。',
      ]
        .filter(Boolean)
        .join('\n');

      const newSession = createEmptySession(`追问：${target.title}`, {
        topicId: 'review',
        sourceType: 'review_followup',
        sourceRefId: target.id,
        messages: [
          {
            id: `m-rev-${Date.now()}`,
            role: 'assistant',
            isReviewContext: true,
            content: lines,
            model: '芝麻复盘档案',
            createdAt: Date.now(),
          },
        ],
      });

      set((prev) => {
        const sessions = [newSession, ...prev.sessions].slice(0, MAX_SESSIONS);
        const reviewArchives = (prev.reviewArchives || []).map((r) =>
          r.id === reviewId ? { ...r, linkedSessionId: newSession.id } : r
        );
        cancelScheduledPersist();
        saveChatState(sessions, newSession.id);
        saveMetaState({ ...prev, reviewArchives });
        return { sessions, activeSessionId: newSession.id, reviewArchives };
      });

      return newSession.id;
    },
  };
});

export default useChatStore;
