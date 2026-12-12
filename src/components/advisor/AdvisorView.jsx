/**
 * AdvisorView — 底栏中心「芝麻」基金专属 Agent 与 AI 量化工作台（v5.0）
 * - 顶部中央 3 态动态视频「芝麻」形象（待机 / 思考查账 / 执行操作）+ 实时状态胶囊，点击进入「芝麻控制中心」
 * - 聊天输入框右上角轻量化悬浮快捷指令窗（支持自定义指令与开关，清爽不遮挡对话流）
 * - 长期个人记忆库注入系统提示词 + 16 个全应用直控工具（含 1 键撤销）
 * - 完整 GFM 窄屏富排版引擎 + 多模态截图识别 + 语音听写 + T+1 真实复权量化回测
 */

import { useState, useRef, useEffect, useMemo, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import { Sheet } from 'glisse';
import {
  BookOpen,
  PieChart,
  Layers,
  ShieldAlert,
  Activity,
  Send,
  Square,
  Plus,
  Settings2,
  Copy,
  Database,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Wallet,
  ImagePlus,
  Paperclip,
  FileCode2,
  X,
  Radio,
  UserRound,
  Fingerprint,
  RefreshCw,
  Cloud,
} from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import StrategyLibraryPanel from './StrategyLibraryPanel';
import ActionProposalCard from './ActionProposalCard';
import QuantBacktestCard from './QuantBacktestCard';
import ProactiveIntelBubble from './ProactiveIntelBubble';
import SkillProposalCard from './SkillProposalCard';
import SesameAvatar from './SesameAvatar';
import SesameHubModal from './SesameHubModal';
import useSettingsStore from '../../store/useSettingsStore';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useStrategyStore from '../../store/useStrategyStore';
import useChatStore from '../../store/useChatStore';
import useProactiveStore, { isWithinQuietHours } from '../../store/useProactiveStore';
import useSesameStore, {
  ACTING_TOOL_NAMES,
  deriveSesameAvatarState,
} from '../../store/useSesameStore';
import { getPersonaById } from '../../config/advisorPersonas';
import { buildAdvisorSystemPrompt } from '../../services/sesamePromptBuilder';
import { getLocale, t, useI18n } from '../../i18n';
import { RISK_TAG_HIGH } from '../../utils/fundAnalyticsCore';
import { getProviderById } from '../../config/aiProviders';
import { isLLMConfigured, streamAdvisorChat } from '../../services/aiService';
import { evaluateProactiveInsights, getChinaClock } from '../../services/proactiveAgentEngine';
import { runPrimaryIntelPatrol } from '../../services/proactiveIntelRunner';
import { parseRichMarkdown, parseInlineTokens } from '../../utils/richMarkdownParser';
import { fetchQuantAdjustedHistory } from '../../services/quantHistoryService';
import { runQuantBacktest } from '../../utils/quantBacktestEngine';
import {
  buildDynamicSesameSuggestions,
  getLastMessageTimestamp,
  shouldShowIdleSuggestions,
} from '../../utils/sesameSuggestionsEngine';
import { analyzeSkillFile } from '../../services/skillIngestEngine';
import { isIosNative, pushBackHandler } from '../../utils/mobileInit';
import { isScrollerNearBottom } from '../../utils/advisorScrollAnchor';
import { hapticLight } from '../../utils/haptics';
import {
  startSesameLiveTask,
  updateSesameLiveTask,
  completeSesameLiveTask,
  cancelSesameLiveTask,
  sendSesameToFluidCloudBackground,
  isAppCurrentlyBackgrounded,
} from '../../utils/sesameLiveActivity';
import {
  AGENT_TOOL_DEFINITIONS,
  TOOL_DISPLAY_LABELS,
  buildInstantSceneCard,
  computePortfolioSummaryData,
  executeFundTool,
} from '../../services/fundAnalyticsEngine';

const SHORTCUT_ICON_MAP = {
  activity: Activity,
  pie: PieChart,
  layers: Layers,
  radio: Radio,
  shield: ShieldAlert,
  book: BookOpen,
  sparkles: Sparkles,
};

const QUICK_TONE_MAP = {
  quant: 'teal',
  xray: 'blue',
  overlap: 'amber',
  review: 'red',
  strategies: 'indigo',
  intel: 'indigo',
};



function formatCnDateDivider(ts, nowMs = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  const nowCn = new Date(nowMs + 8 * 3600000);
  const y = cn.getUTCFullYear();
  const m = cn.getUTCMonth() + 1;
  const d = cn.getUTCDate();
  const isToday =
    y === nowCn.getUTCFullYear() &&
    m === nowCn.getUTCMonth() + 1 &&
    d === nowCn.getUTCDate();
  const date = new Intl.DateTimeFormat(getLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(cn.getUTCFullYear(), cn.getUTCMonth(), cn.getUTCDate())));
  const weekday = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + cn.getUTCDay())));
  return isToday ? t('adv.date.today', { date, weekday }) : t('adv.date.plain', { date, weekday });
}

function formatCnMsgTime(ts, nowMs = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  const nowCn = new Date(nowMs + 8 * 3600000);
  const hh = String(cn.getUTCHours()).padStart(2, '0');
  const mm = String(cn.getUTCMinutes()).padStart(2, '0');
  const sameDay =
    cn.getUTCFullYear() === nowCn.getUTCFullYear() &&
    cn.getUTCMonth() === nowCn.getUTCMonth() &&
    cn.getUTCDate() === nowCn.getUTCDate();
  if (sameDay) return `${hh}:${mm}`;
  const date = new Intl.DateTimeFormat(getLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(cn.getUTCFullYear(), cn.getUTCMonth(), cn.getUTCDate())));
  return t('adv.date.time', { date, time: `${hh}:${mm}` });
}

function getCnDayKey(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  return `${cn.getUTCFullYear()}-${cn.getUTCMonth() + 1}-${cn.getUTCDate()}`;
}

/** 客户端轻量压缩用户上传的聊天图片（长边 <= 1280px, JPEG 0.82），兼顾识字清晰度与上传速度 */
function compressChatImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t('adv.err.readImage')));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve({ dataUrl: rawUrl, name: file.name || t('adv.file.screenshot') });
      img.onload = () => {
        try {
          const maxEdge = 1280;
          let { width, height } = img;
          if (width > maxEdge || height > maxEdge) {
            const scale = maxEdge / Math.max(width, height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.82);
          resolve({ dataUrl: compressed, name: file.name || t('adv.file.screenshot') });
        } catch {
          resolve({ dataUrl: rawUrl, name: file.name || t('adv.file.screenshot') });
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function renderInlineTokens(text) {
  const tokens = parseInlineTokens(text);
  return tokens.map((tok, i) => {
    if (tok.type === 'strong') return <strong key={i}>{tok.value}</strong>;
    if (tok.type === 'code') {
      return (
        <code key={i} className="md-inline-code">
          {tok.value}
        </code>
      );
    }
    if (tok.type === 'del') return <del key={i}>{tok.value}</del>;
    if (tok.type === 'em') return <em key={i}>{tok.value}</em>;
    return tok.value;
  });
}

function RichMarkdown({ content }) {
  const blocks = useMemo(() => parseRichMarkdown(content), [content]);

  return (
    <div className="advisor-md">
      {blocks.map((blk, idx) => {
        if (blk.type === 'heading') {
          const cls = blk.level <= 2 ? 'md-h3' : 'md-h4';
          return blk.level <= 2 ? (
            <h3 key={idx} className={cls}>
              {renderInlineTokens(blk.text)}
            </h3>
          ) : (
            <h4 key={idx} className={cls}>
              {renderInlineTokens(blk.text)}
            </h4>
          );
        }

        if (blk.type === 'table') {
          return (
            <div key={idx} className="md-table-scroll">
              <table className="md-table num-tabular">
                <thead>
                  <tr>
                    {blk.headers.map((h, ci) => (
                      <th key={ci} style={{ textAlign: blk.alignments[ci] || 'left' }}>
                        {renderInlineTokens(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} style={{ textAlign: blk.alignments[ci] || 'left' }}>
                          {renderInlineTokens(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (blk.type === 'ol') {
          return (
            <ol key={idx} className="md-ol">
              {blk.items.map((item, li) => (
                <li key={li} className="md-ol-item">
                  <span className="md-ol-num num-tabular">{item.num}</span>
                  <div className="md-ol-body">
                    <div className="md-ol-main">{renderInlineTokens(item.text)}</div>
                    {item.subItems?.length > 0 && (
                      <div className="md-sub-list">
                        {item.subItems.map((sub, si) => (
                          <div key={si} className="md-sub-line">
                            {renderInlineTokens(sub)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          );
        }

        if (blk.type === 'ul') {
          return (
            <ul key={idx} className="md-list">
              {blk.items.map((item, li) => (
                <li key={li}>
                  <div>{renderInlineTokens(item.text)}</div>
                  {item.subItems?.length > 0 && (
                    <div className="md-sub-list">
                      {item.subItems.map((sub, si) => (
                        <div key={si} className="md-sub-line">
                          {renderInlineTokens(sub)}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          );
        }

        if (blk.type === 'quote') {
          return (
            <blockquote key={idx} className={`md-quote tone-${blk.tone || 'neutral'}`}>
              {blk.lines.map((line, li) => (
                <div key={li}>{renderInlineTokens(line)}</div>
              ))}
            </blockquote>
          );
        }

        if (blk.type === 'callout') {
          return (
            <div key={idx} className={`md-callout tone-${blk.tone || 'accent'}`}>
              {renderInlineTokens(blk.text)}
            </div>
          );
        }

        if (blk.type === 'code') {
          return (
            <pre key={idx} className="md-code-block">
              <code>{blk.value}</code>
            </pre>
          );
        }

        if (blk.type === 'hr') {
          return <div key={idx} className="md-divider" />;
        }

        return (
          <p key={idx} className="md-p">
            {renderInlineTokens(blk.text)}
          </p>
        );
      })}
    </div>
  );
}

/** 富数据本地体检报告卡（由 fundAnalyticsEngine 精确计算，零幻觉） */
function InstantReportCard({ card }) {
  if (!card) return null;

  if (card.kind === 'xray' && card.summary) {
    const s = card.summary;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span className={`advisor-risk-badge ${s.concentration.riskTag === RISK_TAG_HIGH ? 'is-warn' : ''}`}>
            {s.concentration.riskTag}
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        {s.holdingCount === 0 ? (
          <div className="advisor-report-empty">{t('adv.empty.noHoldings')}</div>
        ) : (
          <>
            <div className="advisor-kpi-grid num-tabular">
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">{t('adv.kpi.totalAsset')}</span>
                <strong className="advisor-kpi-v">
                  ¥{Math.round(s.totalAsset).toLocaleString('zh-CN')}
                </strong>
              </div>
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">{t('adv.kpi.holdingProfit')}</span>
                <strong
                  className={`advisor-kpi-v ${s.totalHoldingProfit >= 0 ? 'text-rise' : 'text-fall'}`}
                >
                  {s.totalHoldingProfit >= 0 ? '+' : '-'}¥
                  {Math.round(Math.abs(s.totalHoldingProfit)).toLocaleString('zh-CN')}
                </strong>
                <span
                  className={`advisor-kpi-sub ${s.totalHoldingProfit >= 0 ? 'text-rise' : 'text-fall'}`}
                >
                  {s.totalHoldingProfitRate >= 0 ? '+' : ''}
                  {s.totalHoldingProfitRate}%
                </span>
              </div>
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">{t('adv.kpi.top3')}</span>
                <strong className="advisor-kpi-v">{s.concentration.top3WeightPct}%</strong>
              </div>
            </div>

            {s.assetAllocation.length > 0 && (
              <div className="advisor-alloc-list">
                {s.assetAllocation.map((b) => (
                  <div key={b.bucket} className="advisor-alloc-row">
                    <span className="advisor-alloc-name">{b.bucket}</span>
                    <div className="advisor-alloc-track">
                      <div
                        className="advisor-alloc-fill"
                        style={{ width: `${Math.min(100, Math.max(4, b.weightPct))}%` }}
                      />
                    </div>
                    <span className="advisor-alloc-pct num-tabular">{b.weightPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  if (card.kind === 'overlap' && card.xray) {
    const x = card.xray;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span className="advisor-risk-badge num-tabular">
            {t('adv.lookthrough', { covered: x.coveredFunds, total: x.analyzedFunds })}
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        {x.overlappingStocks.length > 0 ? (
          <div className="advisor-overlap-list">
            <div className="advisor-sub-caption">{t('adv.overlapTitle')}</div>
            {x.overlappingStocks.slice(0, 6).map((st) => (
              <div key={st.code || st.name} className="advisor-overlap-row num-tabular">
                <div className="advisor-overlap-left">
                  <span className="advisor-overlap-stock">{st.name}</span>
                  <span className="advisor-overlap-funds">{t('adv.overlapFunds', { count: st.fundCount })}</span>
                </div>
                <span className="advisor-overlap-pct">{t('adv.overlapPct', { pct: st.effectivePct })}</span>
              </div>
            ))}
          </div>
        ) : x.topEffectiveStocks.length > 0 ? (
          <div className="advisor-overlap-list">
            <div className="advisor-sub-caption">{t('adv.overlapNone')}</div>
            {x.topEffectiveStocks.slice(0, 5).map((st) => (
              <div key={st.code || st.name} className="advisor-overlap-row num-tabular">
                <span className="advisor-overlap-stock">{st.name}</span>
                <span className="advisor-overlap-pct">{t('adv.overlapApprox', { pct: st.effectivePct })}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="advisor-report-empty">{x.note || t('adv.noLookthrough')}</div>
        )}
      </div>
    );
  }

  if (card.kind === 'review' && card.txData) {
    const { summary, sevenDayWarnings } = card.txData;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span
            className={`advisor-risk-badge num-tabular ${sevenDayWarnings.length > 0 ? 'is-warn' : ''}`}
          >
            {sevenDayWarnings.length > 0 ? t('adv.sevenDayWarn', { count: sevenDayWarnings.length }) : t('adv.sevenDaySafe')}
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        <div className="advisor-kpi-grid num-tabular">
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">{t('adv.kpi.trades')}</span>
            <strong className="advisor-kpi-v">
              {summary.buyCount} / {summary.sellCount}
            </strong>
          </div>
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">{t('adv.kpi.avgHolding')}</span>
            <strong className="advisor-kpi-v">{t('adv.kpi.avgHoldingValue', { days: summary.avgHoldingDays })}</strong>
          </div>
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">{t('adv.kpi.totalFees')}</span>
            <strong className="advisor-kpi-v">¥{summary.totalFees}</strong>
          </div>
        </div>

        {sevenDayWarnings.length > 0 && (
          <div className="advisor-warn-list">
            {sevenDayWarnings.slice(0, 4).map((w, i) => (
              <div key={`${w.fundCode}-${i}`} className="advisor-warn-item num-tabular">
                <AlertTriangle size={13} />
                <span>
                  {t('adv.sevenDayLine', { name: w.fundName, days: w.holdingDays, date: w.unlockDate })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return null;
}

function AdvisorView({
  isActive = true,
  pendingLaunch = null,
  onConsumePendingLaunch,
  onOpenAISettings,
  onNavigateAction,
  onNotify,
}) {
  // 订阅语言变化：切换语言时对话界面文案即时刷新
  useI18n();
  const settings = useSettingsStore();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccountId = useAccountStore((s) => s.selectedAccountId);
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const getPosition = useTradeStore((s) => s.getPosition);
  const proactivePrefs = useProactiveStore();
  const sesameMemories = useSesameStore((s) => s.memories);
  const sesameShortcuts = useSesameStore((s) => s.shortcuts);

  const enabledMap = useStrategyStore((s) => s.enabledMap);
  const customStrategies = useStrategyStore((s) => s.customStrategies);
  const getActiveStrategies = useStrategyStore((s) => s.getActiveStrategies);

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const createSession = useChatStore((s) => s.createSession);
  const appendMessage = useChatStore((s) => s.appendMessage);
  const updateMessage = useChatStore((s) => s.updateMessage);
  const flushPersistence = useChatStore((s) => s.flushPersistence);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = activeSession?.messages || [];

  const activeStrategies = useMemo(
    () => getActiveStrategies(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabledMap, customStrategies, getActiveStrategies]
  );

  const enabledShortcuts = useMemo(
    () => (sesameShortcuts || []).filter((s) => s.enabled),
    [sesameShortcuts]
  );

  const providerMeta = getProviderById(settings.providerId);
  const hasApiKey = Boolean(settings.apiKey?.trim()) && isLLMConfigured();

  const currentAccountName = useMemo(() => {
    if (selectedAccountId === 'all') return t('adv.accountAll');
    return accounts.find((a) => a.id === selectedAccountId)?.name || t('adv.accountAlipay');
  }, [accounts, selectedAccountId]);

  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState([]); // [{ id, dataUrl, name }]
  const [pendingFiles, setPendingFiles] = useState([]); // [{ id, name, size, content, ext }]
  const [lightboxImage, setLightboxImage] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [strategySheetOpen, setStrategySheetOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hubInitialTab, setHubInitialTab] = useState('history');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scanningIntel, setScanningIntel] = useState(false);
  const [activeToolName, setActiveToolName] = useState('');
  const [liveReasoningChars, setLiveReasoningChars] = useState(0);
  const [actingUntilTs, setActingUntilTs] = useState(0);
  const [clockTick, setClockTick] = useState(0);
  const [idleNowMs, setIdleNowMs] = useState(() => Date.now());
  const [dismissedIdleTs, setDismissedIdleTs] = useState(0);
  const [suggestionRotation, setSuggestionRotation] = useState(0);
  const [recentSuggestionIds, setRecentSuggestionIds] = useState([]);

  const activePersona = useMemo(
    () => getPersonaById(proactivePrefs.personaId),
    [proactivePrefs.personaId]
  );

  const openSesameHub = useCallback((tab = 'history') => {
    setHubInitialTab(tab);
    setShortcutsOpen(false);
    setHubOpen(true);
  }, []);

  // 执行动作态（acting）结束后自动回落待机态
  useEffect(() => {
    if (!actingUntilTs) return undefined;
    const remain = actingUntilTs - Date.now();
    if (remain <= 0) return undefined;
    const t = window.setTimeout(() => {
      setClockTick((n) => n + 1);
    }, remain + 60);
    return () => clearTimeout(t);
  }, [actingUntilTs]);

  const sesameAvatarState = useMemo(() => {
    const nowTs = idleNowMs || Date.now();
    const clock = getChinaClock(nowTs);
    const inQuiet = isWithinQuietHours({
      nowMs: nowTs,
      enabled: proactivePrefs.quietHoursEnabled,
      start: proactivePrefs.quietHoursStart,
      end: proactivePrefs.quietHoursEnd,
    });
    return deriveSesameAvatarState({
      streaming,
      scanningIntel,
      activeToolName,
      reasoningChars: liveReasoningChars,
      actingUntilTs,
      nowTs,
      hasApiKey,
      isQuietHours: inQuiet,
      isTradingSession: clock.isTradingSession,
      isWeekday: clock.isWeekday,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    streaming,
    scanningIntel,
    activeToolName,
    liveReasoningChars,
    actingUntilTs,
    clockTick,
    idleNowMs,
    hasApiKey,
    proactivePrefs.quietHoursEnabled,
    proactivePrefs.quietHoursStart,
    proactivePrefs.quietHoursEnd,
  ]);

  // 同步芝麻思考/回复中状态到底栏光感指示（思考/巡检期间亮起，回复结束自动淡出）
  useEffect(() => {
    useSesameStore.getState().setThinking(streaming || scanningIntel);
  }, [streaming, scanningIntel]);

  useEffect(
    () => () => {
      useSesameStore.getState().setThinking(false);
    },
    []
  );

  // 进入芝麻页立即熄灭底栏呼吸光晕（标记主动消息已读）
  useEffect(() => {
    if (isActive && (proactivePrefs.unreadProactiveIds?.length || 0) > 0) {
      proactivePrefs.clearUnreadProactive();
    }
  }, [isActive, proactivePrefs]);

  const handleManualIntelScan = useCallback(async () => {
    if (scanningIntel) return;
    setScanningIntel(true);
    try {
      const res = await runPrimaryIntelPatrol({ force: true, isAdvisorVisible: true });
      if (res?.skipped === 'empty_portfolio') {
        onNotify?.(t('adv.notify.needHoldings'));
      } else if (res?.delivered > 0) {
        onNotify?.(t('adv.notify.intelDelivered', { raw: res.totalRaw || 0, count: res.delivered }));
      } else {
        onNotify?.(t('adv.notify.intelNone', { raw: res?.totalRaw || 0 }));
      }
    } catch {
      onNotify?.(t('adv.notify.intelTimeout'));
    } finally {
      setScanningIntel(false);
    }
  }, [onNotify, scanningIntel]);

  const abortRef = useRef(null);
  const bottomAnchorRef = useRef(null);
  const messagesListRef = useRef(null);
  const inputRef = useRef(null);
  const imageInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const lastBacktestRef = useRef(null);
  const shortcutsAnchorRef = useRef(null);
  const prevMsgCountRef = useRef(messages.length);
  const prevSessionIdRef = useRef(activeSession?.id || '');
  const wasActiveRef = useRef(false);
  const pinnedToBottomRef = useRef(true);
  const pendingBottomOnActivateRef = useRef(messages.length > 0);
  const shouldForceScrollBottomRef = useRef(false);

  const isZeroState = messages.length === 0;
  const lastMsgTs = useMemo(
    () => getLastMessageTimestamp(messages, activeSession?.updatedAt || 0),
    [messages, activeSession?.updatedAt]
  );
  const showIdleSuggestions = useMemo(
    () =>
      shouldShowIdleSuggestions({
        messages,
        sessionUpdatedAt: activeSession?.updatedAt || 0,
        nowMs: idleNowMs,
        streaming,
        dismissedForLastTs: dismissedIdleTs,
      }),
    [messages, activeSession?.updatedAt, idleNowMs, streaming, dismissedIdleTs]
  );

  // 切回芝麻页或每分钟刷新一次静默计时，隔一段时间未聊时自动复现「猜你想问」
  useEffect(() => {
    if (!isActive) return undefined;
    setIdleNowMs(Date.now());
    const timer = window.setInterval(() => {
      setIdleNowMs(Date.now());
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [isActive, activeSession?.id]);

  // 动态情境建议池（零 Token）：随交易时段、持仓异动、账户/记忆缺口自动刷新，并支持「换一批」冷却轮换
  const dynamicSuggestions = useMemo(() => {
    const insights = evaluateProactiveInsights({
      funds,
      estimations,
      transactions,
      dcaPlans,
      pendingOrders,
      historicalPnl,
      accounts,
      selectedAccountId,
      settings,
      quantSignalsByFund: proactivePrefs.quantSignalsByFund,
      proactivePrefs,
    });
    const allSummary = computePortfolioSummaryData({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      getPosition,
      accountId: 'all',
    });
    return buildDynamicSesameSuggestions({
      insights,
      holdings: allSummary.holdings,
      accounts,
      historicalPnl,
      memories: sesameMemories,
      dcaPlans,
      rotationStep: suggestionRotation,
      excludeIds: recentSuggestionIds,
      count: 4,
    });
  }, [
    accounts,
    dcaPlans,
    estimations,
    funds,
    getPosition,
    historicalPnl,
    pendingOrders,
    proactivePrefs,
    recentSuggestionIds,
    selectedAccountId,
    sesameMemories,
    settings,
    suggestionRotation,
    transactions,
  ]);

  const handleRefreshSuggestions = () => {
    const currentIds = (dynamicSuggestions.items || []).map((it) => it.id);
    setRecentSuggestionIds((prev) => [...currentIds, ...prev].slice(0, 8));
    setSuggestionRotation((n) => n + 1);
  };

  const handleSelectImages = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      const compressed = await Promise.all(files.map((f) => compressChatImageFile(f)));
      setPendingImages((prev) => {
        const merged = [
          ...prev,
          ...compressed.map((item) => ({
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ...item,
          })),
        ].slice(0, 3);
        return merged;
      });
      onNotify?.(t('adv.notify.imagesLoaded', { count: compressed.length }));
    } catch {
      onNotify?.(t('adv.notify.imageFailed'));
    }
  };

  const handleRemovePendingImage = (id) => {
    setPendingImages((prev) => prev.filter((item) => item.id !== id));
  };

  // 支持通用文本/技能文件上传（.md / .txt / .json / .yaml / .csv）与图片混选
  const handleSelectAnyFiles = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (files.length === 0) return;

    const imgFiles = [];
    const textFiles = [];
    for (const f of files) {
      if (f.type?.startsWith('image/')) {
        imgFiles.push(f);
      } else {
        textFiles.push(f);
      }
    }

    if (imgFiles.length > 0) {
      try {
        const compressed = await Promise.all(imgFiles.slice(0, 3).map((f) => compressChatImageFile(f)));
        setPendingImages((prev) =>
          [
            ...prev,
            ...compressed.map((item) => ({
              id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              ...item,
            })),
          ].slice(0, 3)
        );
      } catch {
        onNotify?.(t('adv.notify.imageFailed'));
      }
    }

    if (textFiles.length > 0) {
      // 512KB hard cap: prevents WebView OOM / freeze on mobile
const MAX_SKILL_FILE_BYTES = 512 * 1024;
      const validTextFiles = [];
      for (const f of textFiles.slice(0, 2)) {
        if (f.size > MAX_SKILL_FILE_BYTES) {
          onNotify?.(t('adv.notify.fileTooBig', { name: f.name }));
          continue;
        }
        validTextFiles.push(f);
      }
      if (validTextFiles.length > 0) {
        try {
          const loaded = await Promise.all(
            validTextFiles.map(async (f) => {
              const content = await f.text();
              const ext = (f.name.split('.').pop() || 'txt').toLowerCase();
              return {
                id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: f.name,
                size: f.size,
                ext,
                content: content.slice(0, 60000),
              };
            })
          );
          setPendingFiles((prev) => [...prev, ...loaded].slice(0, 2));
          onNotify?.(t('adv.notify.filesLoaded', { list: loaded.map((x) => x.name).join(', ') }));
        } catch {
          onNotify?.(t('adv.notify.fileFailed'));
        }
      }
    }
  };

  const handleRemovePendingFile = (id) => {
    setPendingFiles((prev) => prev.filter((item) => item.id !== id));
  };

  // 策略库抽屉接入全局 LIFO 返回栈
  useEffect(() => {
    if (!strategySheetOpen) return undefined;
    return pushBackHandler('advisor-strategy-sheet', () => {
      setStrategySheetOpen(false);
      return true;
    });
  }, [strategySheetOpen]);

  // 点击外部自动收起输入框右上角快捷指令浮窗
  useEffect(() => {
    if (!shortcutsOpen) return undefined;
    const handlePointerDown = (e) => {
      if (shortcutsAnchorRef.current && !shortcutsAnchorRef.current.contains(e.target)) {
        setShortcutsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [shortcutsOpen]);

  useEffect(() => {
    if (!isActive) {
      setShortcutsOpen(false);
    }
  }, [isActive]);

  // 追踪用户在芝麻聊天页的实时贴底状态（供后台来新消息、子页返回与图片/卡片异步撑高时判断是否保持贴底）
  useEffect(() => {
    if (!isActive) return undefined;
    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    if (!scroller) return undefined;
    const syncPinned = () => {
      pinnedToBottomRef.current = isScrollerNearBottom({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    };
    scroller.addEventListener('scroll', syncPinned, { passive: true });
    return () => scroller.removeEventListener('scroll', syncPinned);
  }, [isActive, activeSession?.id]);

  // Android WebView 切回后卡片/图片异步排版撑高时，若用户原本贴底则自动保持贴底不飘走
  useEffect(() => {
    if (!isActive || isZeroState || typeof ResizeObserver === 'undefined') return undefined;
    const listEl = messagesListRef.current;
    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    if (!listEl || !scroller) return undefined;

    let userTouching = false;
    const onTouchStart = () => {
      userTouching = true;
    };
    const onTouchEnd = () => {
      userTouching = false;
      pinnedToBottomRef.current = isScrollerNearBottom({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    };
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const ro = new ResizeObserver(() => {
      if (userTouching || !pinnedToBottomRef.current) return;
      const dist = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (dist > 2) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    ro.observe(listEl);

    return () => {
      ro.disconnect();
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isActive, isZeroState, activeSession?.id]);

  // 智能滚动锚点：
  // 1) 切回芝麻页绝不强制归零或重置已读位置；离开前停中间就保持原位，离开前在底部/首次进入/切会话/有新消息就稳定贴底；
  // 2) 离开期间收到新消息不再偷跑丢弃，切回瞬间立即定位到最新底部；
  // 3) 兼顾 Android WebView 首帧布局延迟，采用瞬时 scrollTop + 双帧兜底避免 smooth 动画被中断滚回顶部。
  useEffect(() => {
    const curSessionId = activeSession?.id || '';
    const sessionChanged = curSessionId !== prevSessionIdRef.current;
    const prevCount = prevMsgCountRef.current;
    const hasNewMessage = messages.length > prevCount;
    const becameActive = isActive && !wasActiveRef.current;

    if (sessionChanged) {
      prevSessionIdRef.current = curSessionId;
      prevMsgCountRef.current = messages.length;
      pinnedToBottomRef.current = true;
      if (messages.length > 0) {
        pendingBottomOnActivateRef.current = true;
      }
    } else if (!isActive) {
      // 离开芝麻页期间如果来了新主动消息且离开前在底部，记住待切回后贴底，不要提前丢弃
      if (hasNewMessage && pinnedToBottomRef.current) {
        pendingBottomOnActivateRef.current = true;
      }
      prevMsgCountRef.current = messages.length;
      wasActiveRef.current = false;
      return undefined;
    } else {
      prevMsgCountRef.current = messages.length;
    }

    wasActiveRef.current = isActive;
    if (!isActive || messages.length === 0) return undefined;

    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    const isNearBottom = scroller
      ? isScrollerNearBottom({
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
        })
      : true;

    const needInstantBottom =
      sessionChanged ||
      (becameActive && (pendingBottomOnActivateRef.current || pinnedToBottomRef.current));

    if (needInstantBottom) {
      pendingBottomOnActivateRef.current = false;
      shouldForceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      let interrupted = false;
      const onUserTouch = () => {
        interrupted = true;
      };
      if (scroller) {
        scroller.addEventListener('touchstart', onUserTouch, { passive: true, once: true });
        scroller.addEventListener('pointerdown', onUserTouch, { passive: true, once: true });
        scroller.addEventListener('wheel', onUserTouch, { passive: true, once: true });
      }
      const snapBottom = () => {
        if (interrupted) return;
        const el = bottomAnchorRef.current?.closest('.app-scroll-v2');
        if (el) {
          el.scrollTop = el.scrollHeight;
        } else {
          bottomAnchorRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        }
      };
      snapBottom();
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        snapBottom();
        raf2 = window.requestAnimationFrame(snapBottom);
      });
      const t = window.setTimeout(snapBottom, 90);
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
        window.clearTimeout(t);
        if (scroller) {
          scroller.removeEventListener('touchstart', onUserTouch);
          scroller.removeEventListener('pointerdown', onUserTouch);
          scroller.removeEventListener('wheel', onUserTouch);
        }
      };
    }

    if (shouldForceScrollBottomRef.current || (hasNewMessage && isNearBottom)) {
      shouldForceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    return undefined;
  }, [messages.length, streaming, isActive, activeSession?.id]);

  const buildAnalyticsCtx = useCallback(
    () => ({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      selectedAccountId,
      getPosition,
      activeStrategies,
      settings,
      onNavigateAction,
      lastBacktestResult: lastBacktestRef.current,
    }),
    [
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      selectedAccountId,
      getPosition,
      activeStrategies,
      settings,
      onNavigateAction,
    ]
  );

  const sendMessage = useCallback(
    async (text, sceneId = null, explicitImages = null) => {
      const imgsToSend = Array.isArray(explicitImages) ? explicitImages : pendingImages;
      const filesToSend = explicitImages ? [] : pendingFiles;
      const hasImages = imgsToSend.length > 0;
      const hasFiles = filesToSend.length > 0;
      const rawClean = String(text || '').trim();
      const clean =
        rawClean ||
        (hasFiles
          ? t('adv.prompt.parseSkill', { files: filesToSend.map((f) => f.name).join(', ') })
          : hasImages
            ? t('adv.prompt.recognizeShot')
            : '');
      if ((!clean && !hasImages && !hasFiles) || streaming) return;

      hapticLight();
      setShortcutsOpen(false);
      setDismissedIdleTs(Date.now());
      shouldForceScrollBottomRef.current = true;
      const sid = activeSession?.id || createSession();
      const prevMessages = activeSession?.messages || [];
      setInput('');
      setPendingImages([]);
      setPendingFiles([]);

      // 喂 Skill 闭环：若上传了 .md/.txt/.json/.yaml 文件，先做确定性深度解析并弹出确认卡片，严禁未经确认直接落库！
      if (hasFiles) {
        appendMessage(sid, {
          role: 'user',
          content: clean,
          attachedFiles: filesToSend.map((f) => ({ id: f.id, name: f.name, size: f.size, ext: f.ext })),
          ...(hasImages ? { images: imgsToSend } : {}),
        });

        const existingStrategies = useStrategyStore.getState().getAllStrategies();
        const existingMemories = useSesameStore.getState().memories || [];
        const proposals = [];
        for (const file of filesToSend) {
          const parsed = analyzeSkillFile({
            fileName: file.name,
            content: file.content,
            existingStrategies,
            existingMemories,
          });
          if (parsed.ok && parsed.proposal) {
            proposals.push(parsed.proposal);
          }
        }

        const summaryLines = proposals.map((p) => {
          const worthCnt = p.worthItems?.length || 0;
          const warnCnt = p.conflictOrRedundantItems?.length || 0;
          return `${t('adv.skillParsedHead', { title: p.title, file: p.fileName, worth: worthCnt })}${
            warnCnt > 0 ? t('adv.skillParsedWarn', { count: warnCnt }) : ''
          }${t('adv.skillParsedTail', { reason: p.targetReason })}`;
        });

        appendMessage(sid, {
          role: 'assistant',
          content:
            summaryLines.join('\n\n') ||
            t('adv.err.badSkillFile'),
          skillProposals: proposals,
          model: t('adv.skillEngine'),
          isPending: false,
        });
        return;
      }

      setStreaming(true);

      appendMessage(sid, {
        role: 'user',
        content: clean,
        ...(hasImages ? { images: imgsToSend } : {}),
      });

      const baseCtx = buildAnalyticsCtx();
      let instantCard = null;
      let offlineBacktest = null;

      if (sceneId && sceneId !== 'strategies' && sceneId !== 'quant') {
        instantCard = await buildInstantSceneCard(sceneId, baseCtx).catch(() => null);
      }

      // 若点击「AI 量化回测」且尚未配置 API Key，直接离线跑一遍确定性真实复权净值回测演示
      if (sceneId === 'quant' && !hasApiKey) {
        const allSummary = computePortfolioSummaryData({ ...baseCtx, accountId: 'all' });
        const target = allSummary.holdings[0] || funds[0] || { code: '014854', name: t('adv.fallbackFund') };
        const hist = await fetchQuantAdjustedHistory(target.code).catch(() => null);
        if (hist?.ok) {
          const bt = runQuantBacktest(hist.points, {
            name: t('adv.sampleStrategy'),
            description: t('adv.sampleStrategyDesc'),
            fundCode: target.code,
            fundName: hist.fundName || target.name,
            lookbackDays: 365,
            initialCash: 100000,
            initialPositionPct: 30,
          });
          if (bt.ok) {
            offlineBacktest = bt;
            lastBacktestRef.current = bt;
          }
        }
      }

      const assistantId = appendMessage(sid, {
        role: 'assistant',
        content: '',
        toolTraces: [],
        reportCard: instantCard,
        actionProposals: [],
        backtestResult: offlineBacktest,
        model: hasApiKey ? `${providerMeta.name} · ${settings.model}` : t('adv.localEngine'),
        isPending: hasApiKey,
      });

      if (!hasApiKey) {
        const localFallback = offlineBacktest
          ? t('adv.conclusionBacktest', {
              name: offlineBacktest.dsl.fundName,
              ret: `${offlineBacktest.metrics.totalReturnPct >= 0 ? '+' : ''}${offlineBacktest.metrics.totalReturnPct}`,
              dd: offlineBacktest.metrics.maxDrawdownPct,
            })
          : instantCard
            ? `${t('adv.conclusionLocal')}\n\n${t('adv.unlockKeyHint')}`
            : `${t('adv.conclusionNoKey')}\n\n${t('adv.unlockFull')}`;
        updateMessage(sid, assistantId, {
          content: localFallback,
          isPending: false,
        });
        setStreaming(false);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;

      // Option 2A：任务开始即挂载 Android 16 Live Updates / OPPO 流体云前台保活服务（静默不打扰，切后台无缝续航）
      const taskTitle = clean.slice(0, 18) || t('adv.analyzing');
      startSesameLiveTask({
        sessionId: sid,
        title: t('adv.taskTitle', { title: taskTitle }),
        shortText: t('adv.state.thinking'),
        detail: t('adv.state.fetching'),
        progress: 14,
      });

      try {
        const summary = computePortfolioSummaryData({ ...baseCtx, accountId: selectedAccountId || 'all' });
        const allSummary = computePortfolioSummaryData({ ...baseCtx, accountId: 'all' });
        const systemPrompt = buildAdvisorSystemPrompt(
          summary,
          allSummary,
          activeStrategies,
          settings,
          accounts,
          historicalPnl,
          proactivePrefs.personaId,
          sesameMemories
        );
        const historyForModel = [
          ...prevMessages.map((m) => ({
            role: m.role,
            content: m.content,
            ...(Array.isArray(m.images) && m.images.length > 0 ? { images: m.images } : {}),
          })),
          {
            role: 'user',
            content: clean,
            ...(hasImages ? { images: imgsToSend } : {}),
          },
        ];

        const liveTraces = [];
        const liveProposals = [];
        let liveBacktest = null;
        let lastReasoningReported = 0;

        // 强制 Read-Your-Writes：每次工具调用均实时取最新 Zustand Store 状态，杜绝旧闭包脏读
        const getLiveStores = () => ({
          fundStore: useFundStore.getState(),
          tradeStore: useTradeStore.getState(),
          accountStore: useAccountStore.getState(),
          strategyStore: useStrategyStore.getState(),
          settingsStore: useSettingsStore.getState(),
          proactiveStore: useProactiveStore.getState(),
          sesameStore: useSesameStore.getState(),
        });

        const toolCtx = {
          ...baseCtx,
          getStores: getLiveStores,
          stores: getLiveStores(),
          onActionReceipt: (receipt) => {
            liveProposals.push(receipt);
            updateMessage(
              sid,
              assistantId,
              { actionProposals: [...liveProposals] },
              { persist: 'immediate' }
            );
            setActingUntilTs(Date.now() + 3800);
            onNotify?.(receipt.title);
          },
          onBacktestResult: (bt) => {
            liveBacktest = bt;
            lastBacktestRef.current = bt;
            setActingUntilTs(Date.now() + 3800);
            updateMessage(sid, assistantId, { backtestResult: bt }, { persist: 'immediate' });
          },
        };

        const res = await streamAdvisorChat({
          messages: historyForModel,
          systemPrompt,
          tools: AGENT_TOOL_DEFINITIONS,
          executeTool: (name, args) => executeFundTool(name, args, toolCtx),
          signal: controller.signal,
          onProgress: (p) => {
            if (!p || p.stage === 'done') return;
            updateSesameLiveTask({
              sessionId: sid,
              title: t('adv.taskTitle', { title: taskTitle }),
              shortText: p.shortText || t('adv.state.processing'),
              detail: p.detail || t('adv.state.running'),
              progress: p.percent || 40,
            });
          },
          onToolTrace: (trace) => {
            if (trace.status === 'running') {
              setActiveToolName(trace.name);
              const label = TOOL_DISPLAY_LABELS[trace.name] || trace.name;
              updateSesameLiveTask({
                sessionId: sid,
                title: t('adv.taskTitle', { title: taskTitle }),
                shortText: label.slice(0, 6),
                detail: t('adv.state.doing', { label }),
                progress: ACTING_TOOL_NAMES.has(trace.name) ? 62 : 44,
              });
            } else {
              setActiveToolName((prev) => (prev === trace.name ? '' : prev));
              if (ACTING_TOOL_NAMES.has(trace.name)) {
                setActingUntilTs(Date.now() + 3800);
              }
            }
            const idx = liveTraces.findIndex((t) => t.name === trace.name);
            if (idx >= 0) liveTraces[idx] = trace;
            else liveTraces.push(trace);
            updateMessage(sid, assistantId, { toolTraces: [...liveTraces] }, { persist: 'debounced' });
          },
          onReasoning: (fullReasoning) => {
            const len = String(fullReasoning || '').length;
            if (len > 0 && (lastReasoningReported === 0 || len - lastReasoningReported >= 36)) {
              lastReasoningReported = len;
              setLiveReasoningChars(len);
              updateMessage(sid, assistantId, { reasoningChars: len }, { persist: 'none' });
            }
          },
          onToken: (fullText, isFinal) => {
            setLiveReasoningChars(0);
            updateMessage(
              sid,
              assistantId,
              {
                content: fullText,
                reasoningChars: 0,
                isPending: false,
              },
              { persist: isFinal ? 'immediate' : 'debounced' }
            );
          },
        });

        const finalContent =
          res.text ||
          (res.aborted ? t('adv.state.stopped') : t('adv.state.noText'));

        updateMessage(
          sid,
          assistantId,
          (prev) => ({
            ...prev,
            content: res.text || prev.content || finalContent,
            toolTraces: liveTraces.length > 0 ? liveTraces : res.toolTraces || [],
            actionProposals: liveProposals.length > 0 ? liveProposals : prev.actionProposals || [],
            backtestResult: liveBacktest || prev.backtestResult || null,
            isPending: false,
          }),
          { persist: 'immediate' }
        );

        if (res.aborted) {
          cancelSesameLiveTask();
        } else {
          const summaryLine = String(res.text || finalContent)
            .replace(/[#*`>\n]+/g, ' ')
            .trim()
            .slice(0, 88);
          completeSesameLiveTask({
            sessionId: sid,
            title: t('adv.doneTitle'),
            summary: summaryLine || t('adv.doneSummary'),
            isBackground: isAppCurrentlyBackgrounded(),
          });
        }
      } catch (err) {
        updateMessage(
          sid,
          assistantId,
          {
            content: t('adv.err.request', { message: err.message }),
            isPending: false,
            isError: true,
          },
          { persist: 'immediate' }
        );
        cancelSesameLiveTask();
      } finally {
        abortRef.current = null;
        flushPersistence?.();
        setActiveToolName('');
        setLiveReasoningChars(0);
        setStreaming(false);
      }
    },
    [
      activeSession,
      activeStrategies,
      accounts,
      appendMessage,
      buildAnalyticsCtx,
      createSession,
      flushPersistence,
      funds,
      hasApiKey,
      historicalPnl,
      onNotify,
      pendingImages,
      proactivePrefs.personaId,
      providerMeta.name,
      selectedAccountId,
      sesameMemories,
      settings,
      streaming,
      updateMessage,
    ]
  );

  // 承接来自主动卡片 / 收益日历 / 安卓本地通知的直达上下文（自动发问或拉起选图）
  useEffect(() => {
    if (!isActive || !pendingLaunch || streaming) return;
    const payload = pendingLaunch;
    onConsumePendingLaunch?.();

    if (payload.openImagePicker) {
      if (payload.prefillPrompt) {
        setInput(payload.prefillPrompt);
      }
      onNotify?.(t('adv.notify.pickScreenshot'));
      setTimeout(() => {
        imageInputRef.current?.click();
      }, 220);
      return;
    }

    if (payload.prompt) {
      sendMessage(payload.prompt, payload.sceneId || null, []);
    }
  }, [isActive, pendingLaunch, streaming, onConsumePendingLaunch, onNotify, sendMessage]);

  const handleStop = () => {
    abortRef.current?.abort();
    cancelSesameLiveTask();
    flushPersistence?.();
    setActiveToolName('');
    setLiveReasoningChars(0);
    setStreaming(false);
  };

  const handleMinimizeToFluidCloud = async () => {
    const moved = await sendSesameToFluidCloudBackground();
    if (!moved) {
      onNotify?.(t('adv.notify.fluidStarted'));
    }
  };

  const handleNewChat = useCallback(() => {
    if (streaming) {
      abortRef.current?.abort();
      setActiveToolName('');
      setLiveReasoningChars(0);
      setStreaming(false);
    }
    createSession();
    onNotify?.(t('adv.notify.newChat'));
  }, [createSession, onNotify, streaming]);

  const handleExecuteShortcut = useCallback(
    (sc) => {
      setShortcutsOpen(false);
      if (!sc) return;
      if (sc.kind === 'strategies') {
        setStrategySheetOpen(true);
        return;
      }
      if (sc.kind === 'intel') {
        handleManualIntelScan();
        return;
      }
      sendMessage(sc.prompt, sc.sceneId || null);
    },
    [handleManualIntelScan, sendMessage]
  );

  const handleUseStrategyInChat = (skill) => {
    setStrategySheetOpen(false);
    sendMessage(
      t('adv.askStrategyReview', { name: skill.name }),
      'xray'
    );
  };

  const handleCopyMsg = async (text) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify?.(t('adv.notify.copied'));
    } catch {
      onNotify?.(t('adv.notify.copyFailed'));
    }
  };

  const zeroStateShortcuts = useMemo(() => {
    const list = enabledShortcuts.length > 0 ? enabledShortcuts : sesameShortcuts || [];
    return list.slice(0, 4);
  }, [enabledShortcuts, sesameShortcuts]);

  return (
    <div className={`tab-page advisor-page ${isZeroState ? 'is-zero' : 'is-chat'}`}>
      {/* 顶部中央 3 态动态「芝麻」形象 + 实时状态胶囊（居中嵌入左标题与右双键之间，点击打开控制中心） */}
      {isActive &&
        !hubOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="sesame-stage-portal">
            <SesameAvatar
              variant="floating"
              state={sesameAvatarState.state}
              tone={sesameAvatarState.tone}
              statusText={sesameAvatarState.statusText}
              active={isActive && !hubOpen}
              onClick={() => openSesameHub('history')}
            />
          </div>,
          document.body
        )}

      {/* 零态精简欢迎工作台（顶部已有居中动态芝麻，下方只留高价值轻入口，克制留白） */}
      {isZeroState && (
        <div className="advisor-zero-wrap">
          <div className="sesame-zero-status-row">
            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('persona')}
            >
              <UserRound size={12} strokeWidth={2.2} />
              <span>{activePersona.shortLabel}</span>
              {sesameMemories.length > 0 && (
                <span className="sesame-zero-pill-badge num-tabular">
                  <Fingerprint size={10} />
                  {sesameMemories.length}
                </span>
              )}
            </button>

            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('models')}
            >
              <Wallet size={12} strokeWidth={2.2} />
              <span>{currentAccountName}</span>
            </button>

            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('models')}
            >
              <span className={`sesame-live-dot tone-${hasApiKey ? 'online' : 'standby'}`} />
              <span>{hasApiKey ? providerMeta.name : t('adv.pickModel')}</span>
            </button>
          </div>

          <div className="advisor-quick-grid">
            {zeroStateShortcuts.map((sc, idx) => {
              const Icon = SHORTCUT_ICON_MAP[sc.iconKey] || Sparkles;
              const tone = QUICK_TONE_MAP[sc.id] || 'indigo';
              const isFeatured = idx === 0 && zeroStateShortcuts.length % 2 === 1;
              return (
                <button
                  key={sc.id}
                  type="button"
                  className={`advisor-quick-card tone-${tone} ${isFeatured ? 'is-featured' : ''}`}
                  onClick={() => handleExecuteShortcut(sc)}
                >
                  <div className="advisor-quick-top">
                    <span className="advisor-quick-icon">
                      <Icon size={17} strokeWidth={2.1} />
                    </span>
                    {sc.id === 'strategies' && (
                      <span className="advisor-quick-badge num-tabular">
                        {t('adv.strategiesEnabled', { count: activeStrategies.length })}
                      </span>
                    )}
                    {sc.id === 'quant' && (
                      <span className="advisor-quick-badge">{t('adv.quickBadge')}</span>
                    )}
                  </div>
                  <span className="advisor-quick-title">{sc.label}</span>
                  <span className="advisor-quick-desc">{sc.desc}</span>
                </button>
              );
            })}
          </div>

          <div className="sesame-suggest-section">
            <div className="sesame-suggest-head">
              <span className="sesame-suggest-title">
                {t('adv.suggestPrefix', { phase: dynamicSuggestions.phaseLabel })}
              </span>
              <button
                type="button"
                className="sesame-suggest-refresh spring-press"
                onClick={handleRefreshSuggestions}
                aria-label="{t('adv.shuffleAria')}"
              >
                <RefreshCw size={11} strokeWidth={2.3} />
                <span>{t('adv.shuffle')}</span>
              </button>
            </div>
            <div className="advisor-prompt-chips">
              {(dynamicSuggestions.items || []).map((chip) => (
                <button
                  key={chip.id || chip.label}
                  type="button"
                  className="advisor-prompt-chip"
                  onClick={() => {
                    if (chip.openImage) {
                      setInput(t('adv.prefillScreenshot'));
                      imageInputRef.current?.click();
                    } else {
                      sendMessage(chip.prompt);
                    }
                  }}
                >
                  {chip.openImage ? <ImagePlus size={12} /> : <Sparkles size={12} />}
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 对话消息流 */}
      {!isZeroState && (
        <div ref={messagesListRef} className="advisor-messages-list">
          {messages.map((msg, msgIndex) => {
            const isUser = msg.role === 'user';
            const dayKey = getCnDayKey(msg.createdAt);
            const prevDayKey = msgIndex > 0 ? getCnDayKey(messages[msgIndex - 1]?.createdAt) : '';
            const showDateDivider = Boolean(dayKey && dayKey !== prevDayKey);
            const msgTimeLabel = formatCnMsgTime(msg.createdAt, idleNowMs);
            return (
              <div key={msg.id} className="advisor-msg-group">
                {showDateDivider && (
                  <div className="advisor-date-divider" role="separator">
                    <span>{formatCnDateDivider(msg.createdAt, idleNowMs)}</span>
                  </div>
                )}
                <div
                  className={`advisor-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}
                >
                <div className={`advisor-bubble ${isUser ? 'is-user' : 'is-assistant'}`}>
                  {!isUser && msg.toolTraces && msg.toolTraces.length > 0 && (
                    <div className="advisor-tool-traces">
                      {msg.toolTraces.map((tr, i) => (
                        <span key={`${tr.name}-${i}`} className="advisor-tool-pill">
                          {tr.status === 'done' ? (
                            <CheckCircle2 size={11} />
                          ) : (
                            <Database size={11} />
                          )}
                          <span>{TOOL_DISPLAY_LABELS[tr.name] || tr.name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {!isUser && msg.reportCard && <InstantReportCard card={msg.reportCard} />}

                  {!isUser && msg.backtestResult && (
                    <QuantBacktestCard
                      result={msg.backtestResult}
                      onNotify={onNotify}
                    />
                  )}

                  {!isUser && Array.isArray(msg.actionProposals) && msg.actionProposals.length > 0 && (
                    <div className="advisor-proposals-stack">
                      {msg.actionProposals.map((prop) => (
                        <ActionProposalCard
                          key={prop.id}
                          proposal={prop}
                          onNotify={onNotify}
                          onOpenFund={(f) => onNavigateAction?.({ target: 'open_fund', fund: f })}
                          onStatusChange={(pid, nextStatus) => {
                            if (!activeSession?.id) return;
                            updateMessage(activeSession.id, msg.id, (prev) => ({
                              ...prev,
                              actionProposals: (prev.actionProposals || []).map((item) =>
                                item.id === pid ? { ...item, status: nextStatus } : item
                              ),
                            }));
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {!isUser && Array.isArray(msg.skillProposals) && msg.skillProposals.length > 0 && (
                    <div className="advisor-proposals-stack">
                      {msg.skillProposals.map((sp) => (
                        <SkillProposalCard
                          key={sp.id}
                          proposal={sp}
                          onNotify={onNotify}
                          onUpdateProposal={(nextProp) => {
                            if (!activeSession?.id) return;
                            updateMessage(
                              activeSession.id,
                              msg.id,
                              (prev) => ({
                                ...prev,
                                skillProposals: (prev.skillProposals || []).map((item) =>
                                  item.id === nextProp.id ? nextProp : item
                                ),
                              }),
                              { persist: 'immediate' }
                            );
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {isUser ? (
                    <div className="advisor-user-body">
                      {Array.isArray(msg.attachedFiles) && msg.attachedFiles.length > 0 && (
                        <div className="advisor-user-files">
                          {msg.attachedFiles.map((f) => (
                            <span key={f.id} className="advisor-user-file-chip">
                              <FileCode2 size={12} />
                              <span>{f.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {msg.audioMemo?.dataUrl && (
                        <div className="advisor-user-audio">
                          <audio controls src={msg.audioMemo.dataUrl} preload="metadata" />
                          <span>{t('adv.voiceMemo', { seconds: msg.audioMemo.durationSec || 1 })}</span>
                        </div>
                      )}
                      {Array.isArray(msg.images) && msg.images.length > 0 && (
                        <div className="advisor-user-images">
                          {msg.images.map((im, idx) => {
                            const src = typeof im === 'string' ? im : im?.dataUrl;
                            if (!src) return null;
                            return (
                              <button
                                key={im?.id || idx}
                                type="button"
                                className="advisor-user-img-btn"
                                onClick={() => setLightboxImage(src)}
                                aria-label="{t('adv.viewLargeAria')}"
                              >
                                <img src={src} alt={im?.name || t('adv.userScreenshot')} className="advisor-user-img" />
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {msg.hadImagesCount > 0 && (!msg.images || msg.images.length === 0) && (
                        <div className="advisor-img-archived-tag">
                          {t('adv.archivedImages', { count: msg.hadImagesCount })}
                        </div>
                      )}
                      {msg.content && <div className="advisor-user-text">{msg.content}</div>}
                    </div>
                  ) : msg.proactiveIntel ? (
                    <ProactiveIntelBubble
                      intel={msg.proactiveIntel}
                      content={msg.content}
                      onDeepDive={(intel) => {
                        const top = intel.matchedFunds?.[0];
                        sendMessage(
                          t('adv.askIntelDeepDive', {
                            title: intel.title,
                            source: intel.sourceLabel,
                            pricedIn: intel.pricedIn?.label || '',
                            holding: top?.name || '',
                            weight: top?.weightPct?.toFixed(1) || 0,
                            days: top?.avgDays ?? 0,
                          }),
                          null,
                          []
                        );
                      }}
                      onOpenFund={(f) => {
                        const hit = funds.find((item) => item.code === f.code) || f;
                        onNavigateAction?.({ target: 'open_fund', fund: hit });
                      }}
                    />
                  ) : msg.isPending && !msg.content ? (
                    <div className="advisor-thinking">
                      <span className="thinking-dot" />
                      <span className="thinking-dot" />
                      <span className="thinking-dot" />
                      <span>
                        {msg.reasoningChars > 0
                          ? t('adv.reasoning', { count: msg.reasoningChars })
                          : t('adv.analyzingContext')}
                      </span>
                    </div>
                  ) : (
                    <RichMarkdown content={msg.content} />
                  )}

                  {!isUser && !msg.isPending && msg.content && (
                    <div className="advisor-bubble-foot">
                      <span className="advisor-bubble-meta">
                        <span className="advisor-bubble-model">{msg.model || t('adv.modelDefault')}</span>
                        {msgTimeLabel && (
                          <span className="advisor-bubble-time num-tabular">{msgTimeLabel}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="advisor-copy-btn"
                        onClick={() => handleCopyMsg(msg.content)}
                      >
                        <Copy size={12} />
                        <span>{t('adv.copy')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              </div>
            );
          })}
          {showIdleSuggestions && (
            <div className="sesame-idle-suggest-card" role="region" aria-label="{...{ 'aria-label': t('adv.suggestAria') }}">
              <div className="sesame-suggest-head">
                <span className="sesame-suggest-title">
                  {t('adv.suggestPrefix', { phase: dynamicSuggestions.phaseLabel })}
                </span>
                <div className="sesame-idle-suggest-actions">
                  <button
                    type="button"
                    className="sesame-suggest-refresh spring-press"
                    onClick={handleRefreshSuggestions}
                    {...{ 'aria-label': t('adv.shuffleAria') }}
                  >
                    <RefreshCw size={11} strokeWidth={2.3} />
                    <span>{t('adv.shuffle')}</span>
                  </button>
                  <button
                    type="button"
                    className="sesame-idle-dismiss-btn spring-press"
                    onClick={() => setDismissedIdleTs(Math.max(lastMsgTs, Date.now()))}
                    aria-label="{...{ 'aria-label': t('adv.collapseSuggestAria') }}"
                  >
                    <X size={12} strokeWidth={2.3} />
                  </button>
                </div>
              </div>
              <div className="advisor-prompt-chips">
                {(dynamicSuggestions.items || []).slice(0, 3).map((chip) => (
                  <button
                    key={chip.id || chip.label}
                    type="button"
                    className="advisor-prompt-chip"
                    onClick={() => {
                      if (chip.openImage) {
                        setInput(t('adv.prefillScreenshot'));
                        imageInputRef.current?.click();
                      } else {
                        sendMessage(chip.prompt);
                      }
                    }}
                  >
                    {chip.openImage ? <ImagePlus size={12} /> : <Sparkles size={12} />}
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div ref={bottomAnchorRef} className="advisor-bottom-anchor" />
        </div>
      )}

      {/* 底部液态玻璃输入胶囊 + 防漏字渐变遮罩（纯图标集成快捷指令/猜你想问，零悬浮遮挡） */}
      {isActive &&
        !hubOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div className="advisor-bottom-mask" aria-hidden="true" />
            <div className="advisor-composer-wrap">
              <div className="advisor-composer-stack" ref={shortcutsAnchorRef}>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleSelectImages}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.md,.txt,.json,.yaml,.yml,.csv,text/plain,text/markdown,application/json"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleSelectAnyFiles}
                />

              {streaming && !isIosNative() && (
                <div className="sesame-composer-pills-row">
                  <GlassSurface
                    pill
                    className="sesame-fluid-bg-btn spring-press"
                    role="button"
                    tabIndex={0}
                    aria-label="{...{ 'aria-label': t('adv.fluidAria') }}"
                    onClick={handleMinimizeToFluidCloud}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleMinimizeToFluidCloud();
                      }
                    }}
                  >
                    <Cloud size={12} strokeWidth={2.3} />
                    <span>{t('adv.fluidPin')}</span>
                  </GlassSurface>
                </div>
              )}

              {shortcutsOpen && (
                <div className="sesame-shortcuts-anchor">
                  <div
                    className="sesame-shortcuts-popover"
                    role="menu"
                    aria-label="{...{ 'aria-label': t('adv.suggestAria2') }}"
                  >
                    <div className="sesame-shortcuts-section-head">
                      <span>{t('adv.suggestPrefix', { phase: dynamicSuggestions.phaseLabel })}</span>
                      <button
                        type="button"
                        className="sesame-shortcuts-mini-refresh spring-press"
                        onClick={handleRefreshSuggestions}
                        aria-label="{...{ 'aria-label': t('adv.shuffleAria2') }}"
                      >
                        <RefreshCw size={11} strokeWidth={2.2} />
                        <span>{t('adv.shuffle')}</span>
                      </button>
                    </div>
                    <div className="sesame-shortcuts-suggest-list">
                      {(dynamicSuggestions.items || []).slice(0, 3).map((chip) => (
                        <button
                          key={chip.id || chip.label}
                          type="button"
                          role="menuitem"
                          className="sesame-shortcut-suggest-item spring-press"
                          onClick={() => {
                            setShortcutsOpen(false);
                            if (chip.openImage) {
                              setInput(t('adv.prefillScreenshot'));
                              imageInputRef.current?.click();
                            } else {
                              sendMessage(chip.prompt);
                            }
                          }}
                        >
                          <Sparkles size={12} strokeWidth={2.1} className="sesame-shortcut-suggest-icon" />
                          <span>{chip.label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="sesame-shortcuts-divider" />

                    <div className="sesame-shortcuts-list">
                      {enabledShortcuts.length === 0 ? (
                        <div className="sesame-shortcuts-empty">
                          {t('adv.shortcutsEmpty')}
                        </div>
                      ) : (
                        enabledShortcuts.map((sc) => {
                          const Icon = SHORTCUT_ICON_MAP[sc.iconKey] || Sparkles;
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              role="menuitem"
                              className="sesame-shortcut-item spring-press"
                              disabled={sc.kind === 'intel' && scanningIntel}
                              onClick={() => handleExecuteShortcut(sc)}
                            >
                              <span className="sesame-shortcut-item-icon">
                                <Icon
                                  size={14}
                                  strokeWidth={2.1}
                                  className={sc.kind === 'intel' && scanningIntel ? 'apple-spin' : ''}
                                />
                              </span>
                              <span className="sesame-shortcut-item-label">
                                {sc.kind === 'intel' && scanningIntel ? t('adv.patrollingShort') : sc.label}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="sesame-shortcuts-foot">
                      <button
                        type="button"
                        className="sesame-shortcut-foot-btn spring-press"
                        onClick={() => {
                          setShortcutsOpen(false);
                          handleNewChat();
                        }}
                      >
                        <Plus size={12} strokeWidth={2.3} />
                        <span>{t('adv.newChatShort')}</span>
                      </button>
                      <button
                        type="button"
                        className="sesame-shortcut-foot-btn spring-press"
                        onClick={() => openSesameHub('shortcuts')}
                      >
                        <Settings2 size={12} strokeWidth={2.1} />
                        <span>{t('adv.manageShortcuts')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {pendingImages.length > 0 && (
                <div className="advisor-pending-images">
                  {pendingImages.map((im) => (
                    <div key={im.id} className="advisor-pending-thumb">
                      <img
                        src={im.dataUrl}
                        alt={im.name}
                        onClick={() => setLightboxImage(im.dataUrl)}
                      />
                      <button
                        type="button"
                        className="advisor-pending-remove"
                        onClick={() => handleRemovePendingImage(im.id)}
                        aria-label="{...{ 'aria-label': t('adv.removeImage') }}"
                      >
                        <X size={11} strokeWidth={2.5} />
                      </button>
                    </div>
                  ))}
                  <span className="advisor-pending-hint">
                    {t('adv.selectedImages', { count: pendingImages.length })}
                  </span>
                </div>
              )}

              {pendingFiles.length > 0 && (
                <div className="advisor-pending-files">
                  {pendingFiles.map((f) => (
                    <span key={f.id} className="advisor-pending-file-chip">
                      <FileCode2 size={12} />
                      <span className="advisor-pending-file-name">{f.name}</span>
                      <button
                        type="button"
                        className="advisor-pending-file-del"
                        onClick={() => handleRemovePendingFile(f.id)}
                        aria-label={t('adv.removeFile', { name: f.name })}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <span className="advisor-pending-hint">
                    {t('adv.parseBeforeInstall')}
                  </span>
                </div>
              )}

              <GlassSurface pill className="advisor-composer-box">
                <button
                  type="button"
                  className={`advisor-mic-btn spring-press ${
                    pendingImages.length > 0 || pendingFiles.length > 0 ? 'has-media' : ''
                  }`}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="{...{ 'aria-label': t('adv.uploadTitle') }}"
                  title="{...{ title: t('adv.uploadDesc') }}"
                >
                  <Paperclip size={16} strokeWidth={2.1} />
                </button>

                <button
                  type="button"
                  className={`advisor-mic-btn sesame-composer-suggest-btn spring-press ${
                    shortcutsOpen ? 'is-active' : ''
                  }`}
                  onClick={() => {
                    hapticLight();
                    setShortcutsOpen((v) => !v);
                  }}
                  aria-label={shortcutsOpen ? t('adv.toggleSuggestCollapse') : t('adv.toggleSuggestExpand')}
                  aria-expanded={shortcutsOpen}
                  title={t('adv.suggestAria2')}
                >
                  <Sparkles size={16} strokeWidth={2.1} />
                </button>

                <textarea
                  ref={inputRef}
                  className="advisor-composer-input"
                  rows={1}
                  placeholder={
                    pendingFiles.length > 0
                      ? t('adv.composerHint.detail')
                      : pendingImages.length > 0
                        ? t('adv.composerHint.short')
                        : t('adv.composerHint.mini')
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage(input);
                    }
                  }}
                />
                {streaming ? (
                  <button
                    type="button"
                    className="advisor-send-btn is-stop"
                    onClick={handleStop}
                    aria-label="{...{ 'aria-label': t('adv.stopGenerating') }}"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="advisor-send-btn"
                    disabled={
                      !input.trim() &&
                      pendingImages.length === 0 &&
                      pendingFiles.length === 0
                    }
                    onClick={() => sendMessage(input)}
                    aria-label="{...{ 'aria-label': t('adv.send') }}"
                  >
                    <Send size={15} strokeWidth={2.2} />
                  </button>
                )}
              </GlassSurface>
            </div>
          </div>
          </>,
          document.body
        )}

      {/* {...{ 'aria-label': t('adv.largePreview') }}灯箱 */}
      {lightboxImage &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="advisor-lightbox-backdrop"
            role="dialog"
            aria-label="{...{ 'aria-label': t('adv.imagePreview') }}"
            onClick={() => setLightboxImage(null)}
          >
            <button
              type="button"
              className="advisor-lightbox-close"
              onClick={() => setLightboxImage(null)}
              aria-label="{...{ 'aria-label': t('adv.closePreview') }}"
            >
              <X size={20} />
            </button>
            <img
              src={lightboxImage}
              alt={t('adv.largePreview')}
              className="advisor-lightbox-img"
              onClick={(e) => e.stopPropagation()}
            />
          </div>,
          document.body
        )}

      {/* 芝麻控制中心（点击顶部中央动态芝麻形象打开：历史 / 模型 / 人设与记忆 / 快捷指令 / 策略与任务） */}
      <SesameHubModal
        open={hubOpen}
        initialTab={hubInitialTab}
        avatarState={sesameAvatarState}
        hasApiKey={hasApiKey}
        scanningIntel={scanningIntel}
        onClose={() => setHubOpen(false)}
        onNewChat={handleNewChat}
        onOpenAISettings={onOpenAISettings}
        onOpenStrategyLibrary={() => setStrategySheetOpen(true)}
        onRunIntelPatrol={handleManualIntelScan}
        onNotify={onNotify}
      />

      {/* 策略合集抽屉 */}
      <Sheet
        open={strategySheetOpen}
        onOpenChange={setStrategySheetOpen}
        title="t('adv.strategyCollection')"
        closeButton
        snapPoints={[0.9]}
        fadeFromIndex={0}
        className="yangji-glisse-sheet"
      >
        <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
          <StrategyLibraryPanel
            onNotify={onNotify}
            onUseStrategyInChat={handleUseStrategyInChat}
          />
        </div>
      </Sheet>
    </div>
  );
}

export default memo(AdvisorView);
