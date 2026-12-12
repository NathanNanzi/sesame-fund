/**
 * SettingsPage — 独立全屏推入式设置中心（iOS Inset Grouped List + 二级子页）
 * 彻底替代旧版拥挤的 Bottom Sheet 弹窗，清晰划分为：
 *   1. AI 模型服务（多厂商 BYOK + 官方取 Key 网址 + 实时 /models 动态拉取）
 *   2. 基金策略包（声明式 Skill 开关与导入）
 *   3. 外观与 120Hz 性能（主题 / 帧率诊断 / 液态玻璃折射与通透厚度 / FPS 浮标）
 *   4. 止盈止损与交易提醒
 *   5. 数据备份与恢复
 */

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { Switch, Slider } from 'glisse';
import pkg from '../../../package.json';
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  BookOpen,
  Sparkles,
  Bell,
  Database,
  Copy,
  ExternalLink,
  RefreshCw,
  Check,
  Eye,
  EyeOff,
  Search,
  CheckCircle2,
  AlertCircle,
  Vibrate,
  Wallet,
  LayoutGrid,
  Fingerprint,
} from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import ProgressiveBlur from '../ui/ProgressiveBlur';
import SegmentedControl from '../ui/SegmentedControl';
import StrategyLibraryPanel from '../advisor/StrategyLibraryPanel';
import HapticsSettingsPanel from './HapticsSettingsPanel';
import AccountsSettingsPanel from './AccountsSettingsPanel';
import SesameSettingsPanel from './SesameSettingsPanel';
import DisplayPrefsPanel from './DisplayPrefsPanel';
import useSettingsStore from '../../store/useSettingsStore';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useStrategyStore from '../../store/useStrategyStore';
import useProactiveStore, {
  PROACTIVE_CATEGORY_LABELS,
  getProactivityTierById,
} from '../../store/useProactiveStore';
import useSesameStore from '../../store/useSesameStore';
import { clampHapticIntensity, hapticLight, hapticSelection } from '../../utils/haptics';
import { getLocale, t, useI18n } from '../../i18n';
import { getPersonaById } from '../../config/advisorPersonas';
import {
  AI_PROVIDERS,
  getProviderById,
  normalizeDiscoveredModels,
} from '../../config/aiProviders';
import { fetchProviderModels, testAIConnection } from '../../services/aiService';
import { sanitizeApiKey, sanitizeBaseUrl } from '../../utils/aiResponseParser';
import { syncDailyReminder, syncQuantWindowNotification } from '../../utils/notificationHelper';
import { getDisplayRefreshInfo, requestNativeMaxRefreshRate } from '../../utils/displayRefresh';
import { isIosNative } from '../../utils/mobileInit';
import { exportBackupJsonFile } from '../../utils/backupExport';

const SUBPAGE_TITLE_KEYS = {
  root: 'set.root',
  ai: 'set.ai',
  sesame: 'set.sesame',
  strategies: 'set.strategies',
  accounts: 'set.accounts',
  alerts: 'set.alerts',
  haptics: 'set.haptics',
  appearance: 'set.appearance',
  display: 'set.display',
  backup: 'set.backup',
};

const THEME_LABEL_KEYS = { light: 'set.theme.light', dark: 'set.theme.dark', system: 'set.theme.system' };

async function copyTextSafely(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(ta);
    return copied;
  } catch {
    return false;
  }
}

export default function SettingsPage({
  initialSubPage = 'root',
  onBack,
  onSettingsSaved,
  onNotify,
  onSubPageChange,
}) {
  // 订阅语言变化：切换语言时设置页文案即时刷新
  useI18n();
  const settings = useSettingsStore();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccountId = useAccountStore((s) => s.selectedAccountId);
  const funds = useFundStore((s) => s.funds);
  const selectedFundCode = useFundStore((s) => s.selectedFundCode);
  const groups = useFundStore((s) => s.groups);
  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const proactive = useProactiveStore();
  const sesameMemories = useSesameStore((s) => s.memories);
  const sesameShortcuts = useSesameStore((s) => s.shortcuts);
  const activeStrategyCount = useStrategyStore((s) => s.getActiveStrategies().length);

  // 设置页一/二级返回由 App.jsx 统一接管（iOS 左滑与 Android 返回键单一真源，避免占位全局模态栈）
  const [subPage, setSubPage] = useState(initialSubPage || 'root');

  // AI 模型服务表单状态
  const [providerId, setProviderId] = useState(settings.providerId || 'deepseek');
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl || '');
  const [apiKey, setApiKey] = useState(settings.apiKey || '');
  const [model, setModel] = useState(settings.model || '');
  const [visionModel, setVisionModel] = useState(settings.visionModel || '');
  const [showKey, setShowKey] = useState(false);
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsFeedback, setModelsFeedback] = useState(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saveMessage, setSaveMessage] = useState(null);

  // 提醒表单状态
  const [takeProfit, setTakeProfit] = useState(String(settings.takeProfit));
  const [stopLoss, setStopLoss] = useState(String(settings.stopLoss));
  const [reminderEnabled, setReminderEnabled] = useState(Boolean(settings.reminderEnabled));
  const [reminderTime, setReminderTime] = useState(settings.reminderTime || '14:40');
  const [alertSavedMsg, setAlertSavedMsg] = useState(null);

  // 备份状态
  const [includeSettings, setIncludeSettings] = useState(false);
  const [importText, setImportText] = useState('');
  const [backupMessage, setBackupMessage] = useState(null);
  const fileInputRef = useRef(null);

  // 外观与 120Hz 性能实时诊断
  const [measuredHz, setMeasuredHz] = useState(null);
  const [displayInfo, setDisplayInfo] = useState(null);

  const autoFetchTimerRef = useRef(0);
  const lastAutoFetchedKeyRef = useRef('');

  const navigateSubPage = useCallback(
    (next) => {
      setSubPage(next);
      onSubPageChange?.(next);
    },
    [onSubPageChange]
  );

  useEffect(() => {
    setSubPage(initialSubPage || 'root');
  }, [initialSubPage]);

  const activeProviderMeta = useMemo(() => getProviderById(providerId), [providerId]);
  const rawCachedModels = settings.providerConfigs?.[providerId]?.cachedModels;

  const availableModels = useMemo(() => {
    if (Array.isArray(rawCachedModels) && rawCachedModels.length > 0) return rawCachedModels;
    return normalizeDiscoveredModels(activeProviderMeta.fallbackModels, providerId);
  }, [rawCachedModels, activeProviderMeta.fallbackModels, providerId]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter((m) => m.id.toLowerCase().includes(q));
  }, [availableModels, modelSearch]);

  const visionCandidateModels = useMemo(
    () => availableModels.filter((m) => m.isVision),
    [availableModels]
  );

  // 监听外层 Appearance 页时实时采样屏幕刷新率
  useEffect(() => {
    if (subPage !== 'appearance') return;
    let alive = true;
    let rafId = 0;
    let warmupTimer = 0;

    requestNativeMaxRefreshRate()
      .then(() => getDisplayRefreshInfo())
      .then((info) => {
        if (alive) setDisplayInfo(info);
      })
      .catch(() => {});

    warmupTimer = window.setTimeout(() => {
      if (!alive) return;
      let frames = 0;
      let start = performance.now();
      const tick = (now) => {
        if (!alive) return;
        frames += 1;
        const elapsed = now - start;
        if (elapsed >= 500) {
          setMeasuredHz(Math.round((frames / elapsed) * 1000));
          frames = 0;
          start = now;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }, 300);

    return () => {
      alive = false;
      clearTimeout(warmupTimer);
      cancelAnimationFrame(rafId);
    };
  }, [subPage]);

  // 切换厂商：自动加载该厂商独立保存的 API Key、地址与模型
  const handleSelectProvider = (nextPid) => {
    const meta = getProviderById(nextPid);
    const saved = settings.providerConfigs?.[nextPid] || {};
    setProviderId(nextPid);
    setBaseUrl(saved.baseUrl || meta.baseUrl);
    setApiKey(saved.apiKey || '');
    setModel(saved.model || meta.defaultModel);
    setVisionModel(saved.visionModel || '');
    setModelSearch('');
    setTestResult(null);
    setModelsFeedback(null);
    setSaveMessage(null);
    setShowAdvancedUrl(nextPid === 'custom');
    lastAutoFetchedKeyRef.current = '';
    settings.selectProvider(nextPid);
  };

  // 拉取最新可用模型列表
  const runFetchModels = useCallback(
    async (override = null, silentToast = false) => {
      const targetKey = sanitizeApiKey(override?.apiKey ?? apiKey);
      const targetUrl = sanitizeBaseUrl(override?.baseUrl ?? baseUrl);
      const targetPid = override?.providerId ?? providerId;
      const meta = getProviderById(targetPid);
      if (!override) {
        if (targetKey !== apiKey) setApiKey(targetKey);
        if (targetUrl && targetUrl !== baseUrl) setBaseUrl(targetUrl);
      }
      if (!targetKey || !targetUrl) {
        setModelsFeedback({ ok: false, message: t('set.err.needKey') });
        return;
      }

      setFetchingModels(true);
      setModelsFeedback(null);
      const res = await fetchProviderModels({
        providerId: targetPid,
        protocol: meta.protocol,
        baseUrl: targetUrl,
        apiKey: targetKey,
      });
      setFetchingModels(false);
      setModelsFeedback({ ok: res.ok, message: res.message });

      if (res.ok && res.models.length > 0) {
        // 如果当前所选模型不在新列表里且模型为空，自动选中第一个推荐模型
        const currentModel = (override?.model ?? model).trim();
        if (!currentModel) {
          setModel(res.models[0].id);
        }
        if (!silentToast) {
          onNotify?.(res.message);
        }
      }
    },
    [apiKey, baseUrl, model, onNotify, providerId]
  );

  // 粘贴/输入新 API Key 后 650ms 自动拉取该厂商最新可选模型列表
  useEffect(() => {
    if (subPage !== 'ai') return;
    const cleanKey = sanitizeApiKey(apiKey);
    const cleanUrl = sanitizeBaseUrl(baseUrl);
    if (cleanKey.length < 16 || !cleanUrl) return;
    const sig = `${providerId}:${cleanUrl}:${cleanKey}`;
    if (lastAutoFetchedKeyRef.current === sig) return;

    if (autoFetchTimerRef.current) clearTimeout(autoFetchTimerRef.current);
    autoFetchTimerRef.current = window.setTimeout(() => {
      lastAutoFetchedKeyRef.current = sig;
      runFetchModels({ providerId, baseUrl: cleanUrl, apiKey: cleanKey }, true);
    }, 650);

    return () => {
      if (autoFetchTimerRef.current) clearTimeout(autoFetchTimerRef.current);
    };
  }, [apiKey, baseUrl, providerId, runFetchModels, subPage]);

  const handleCopyConsoleUrl = async () => {
    if (!activeProviderMeta.consoleUrl) return;
    const ok = await copyTextSafely(activeProviderMeta.consoleUrl);
    onNotify?.(ok
      ? t('set.notify.copiedUrl', { provider: activeProviderMeta.name })
      : t('set.notify.copyFailed'));
  };

  const handleOpenConsoleUrl = () => {
    if (!activeProviderMeta.consoleUrl) return;
    window.open(activeProviderMeta.consoleUrl, '_blank', 'noopener,noreferrer');
  };

  const handleSaveAI = () => {
    const cleanKey = sanitizeApiKey(apiKey);
    const cleanUrl = sanitizeBaseUrl(baseUrl) || activeProviderMeta.baseUrl;
    const cleanModel = model.trim() || activeProviderMeta.defaultModel;
    const cleanVision = visionModel.trim();

    if (cleanKey !== apiKey) setApiKey(cleanKey);
    if (cleanUrl !== baseUrl) setBaseUrl(cleanUrl);

    settings.updateSettings({
      providerId,
      protocol: activeProviderMeta.protocol,
      apiKey: cleanKey,
      baseUrl: cleanUrl,
      model: cleanModel,
      visionModel: cleanVision,
    });
    setSaveMessage({ ok: true, text: t('set.savedModel', { provider: activeProviderMeta.name, model: cleanModel }) });
    onSettingsSaved?.();
    onNotify?.(t('set.notify.modelSwitched', { provider: activeProviderMeta.name, model: cleanModel }));
  };

  const handleTestAI = async () => {
    const cleanKey = sanitizeApiKey(apiKey);
    const cleanUrl = sanitizeBaseUrl(baseUrl) || activeProviderMeta.baseUrl;
    if (cleanKey !== apiKey) setApiKey(cleanKey);
    if (cleanUrl !== baseUrl) setBaseUrl(cleanUrl);

    setTesting(true);
    setTestResult(null);
    const res = await testAIConnection({
      providerId,
      protocol: activeProviderMeta.protocol,
      baseUrl: cleanUrl,
      apiKey: cleanKey,
      model: model.trim() || activeProviderMeta.defaultModel,
    });
    setTestResult(res);
    setTesting(false);
  };

  const handleSaveAlerts = async () => {
    const tp = parseFloat(takeProfit);
    const sl = parseFloat(stopLoss);
    if (!Number.isFinite(tp) || tp <= 0) {
      setAlertSavedMsg({ ok: false, text: t('set.err.takeProfit') });
      return;
    }
    if (!Number.isFinite(sl) || sl >= 0) {
      setAlertSavedMsg({ ok: false, text: t('set.err.stopLoss') });
      return;
    }

    settings.updateSettings({
      takeProfit: tp,
      stopLoss: sl,
      reminderEnabled,
      reminderTime,
    });
    const reminderRes = await syncDailyReminder(reminderEnabled, reminderTime);
    const quantRes = await syncQuantWindowNotification(
      proactive.enabled && proactive.quantWindowEnabled,
      proactive.quantWindowTime || '14:35'
    );
    setAlertSavedMsg({
      ok: true,
      text:
        proactive.enabled && proactive.quantWindowEnabled
          ? t('set.savedWith', { detail: quantRes.message })
          : reminderEnabled
            ? t('set.savedWith', { detail: reminderRes.message })
            : t('set.savedAlerts'),
    });
    onSettingsSaved?.();
    onNotify?.(t('set.notify.alertsSaved'));
  };

  const backupJson = useMemo(() => {
    const payload = {
      version: 3,
      exportedAt: new Date().toISOString(),
      app: t('set.appName'),
      accounts,
      selectedAccountId,
      funds,
      selectedFundCode,
      groups,
      transactions,
      dcaPlans,
      historicalPnl,
      strategies: {
        enabledMap: useStrategyStore.getState().enabledMap,
        customStrategies: useStrategyStore.getState().customStrategies,
      },
      settings: includeSettings
        ? {
            themeMode: settings.themeMode,
            glassRefraction: settings.glassRefraction,
            glassIntensity: settings.glassIntensity,
            motionFps: settings.motionFps,
            showFpsHud: settings.showFpsHud,
            hapticsEnabled: settings.hapticsEnabled !== false,
            hapticsEngine: settings.hapticsEngine || 'ohaptics',
            hapticsIntensity: clampHapticIntensity(settings.hapticsIntensity),
            hapticsNav: settings.hapticsNav !== false,
            hapticsSwipe: settings.hapticsSwipe !== false,
            hapticsActions: settings.hapticsActions !== false,
            privacyModeDefault: Boolean(settings.privacyModeDefault),
            selectedIndexIds: settings.selectedIndexIds,
            providerId: settings.providerId,
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            visionModel: settings.visionModel,
            providerConfigs: settings.providerConfigs,
            takeProfit: settings.takeProfit,
            stopLoss: settings.stopLoss,
            reminderEnabled: settings.reminderEnabled,
            reminderTime: settings.reminderTime,
          }
        : {
            themeMode: settings.themeMode,
            glassRefraction: settings.glassRefraction,
            glassIntensity: settings.glassIntensity,
            motionFps: settings.motionFps,
            showFpsHud: settings.showFpsHud,
            hapticsEnabled: settings.hapticsEnabled !== false,
            hapticsEngine: settings.hapticsEngine || 'ohaptics',
            hapticsIntensity: clampHapticIntensity(settings.hapticsIntensity),
            hapticsNav: settings.hapticsNav !== false,
            hapticsSwipe: settings.hapticsSwipe !== false,
            hapticsActions: settings.hapticsActions !== false,
            privacyModeDefault: Boolean(settings.privacyModeDefault),
            selectedIndexIds: settings.selectedIndexIds,
            takeProfit: settings.takeProfit,
            stopLoss: settings.stopLoss,
            reminderEnabled: settings.reminderEnabled,
            reminderTime: settings.reminderTime,
          },
      sesame: {
        memories: sesameMemories,
        shortcuts: sesameShortcuts,
      },
    };
    return JSON.stringify(payload, null, 2);
  }, [
    accounts,
    selectedAccountId,
    funds,
    selectedFundCode,
    groups,
    transactions,
    dcaPlans,
    historicalPnl,
    includeSettings,
    settings,
    sesameMemories,
    sesameShortcuts,
  ]);

  const handleCopyBackup = async () => {
    const copied = await copyTextSafely(backupJson);
    setBackupMessage({
      ok: copied,
      text: copied ? t('set.backup.copiedHint') : t('set.backup.copyFailedHint'),
    });
    if (copied) onNotify?.(t('set.notify.backupCopied'));
  };

  const handleDownloadBackup = async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `yangji-backup-${stamp}.json`;
    const res = await exportBackupJsonFile(backupJson, filename, {
      isIos: isIosNative(),
      copyFallback: copyTextSafely,
    });
    setBackupMessage({ ok: res.ok, text: res.text });
    if (res.ok) onNotify?.(res.text);
  };

  const handleImportBackup = () => {
    const raw = importText.trim();
    if (!raw) {
      setBackupMessage({ ok: false, text: t('set.err.noBackup') });
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        setBackupMessage({ ok: false, text: t('set.err.badJson') });
        return;
      }
      if (Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
        useAccountStore.getState().replaceAccounts(parsed.accounts, parsed.selectedAccountId);
      }
      if (Array.isArray(parsed.funds)) {
        useFundStore.getState().replaceAll({
          funds: parsed.funds,
          groups: Array.isArray(parsed.groups) ? parsed.groups : undefined,
          selectedFundCode: parsed.selectedFundCode,
        });
      }
      if (
        Array.isArray(parsed.transactions) ||
        Array.isArray(parsed.dcaPlans) ||
        Array.isArray(parsed.historicalPnl)
      ) {
        useTradeStore.getState().replaceAll({
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
          dcaPlans: Array.isArray(parsed.dcaPlans) ? parsed.dcaPlans : [],
          historicalPnl: Array.isArray(parsed.historicalPnl) ? parsed.historicalPnl : [],
        });
      }
      if (parsed.settings && typeof parsed.settings === 'object') {
        useSettingsStore.getState().replaceSettings({
          ...useSettingsStore.getState(),
          ...parsed.settings,
          apiKey: parsed.settings.apiKey ?? useSettingsStore.getState().apiKey,
          baseUrl: parsed.settings.baseUrl ?? useSettingsStore.getState().baseUrl,
          model: parsed.settings.model ?? useSettingsStore.getState().model,
        });
      }
      if (parsed.sesame && typeof parsed.sesame === 'object') {
        useSesameStore.getState().replaceState(parsed.sesame);
      }
      setImportText('');
      setBackupMessage({ ok: true, text: t('set.backup.restored') });
      onSettingsSaved?.();
      onNotify?.(t('set.notify.restored'));
    } catch (err) {
      setBackupMessage({ ok: false, text: t('set.err.jsonParse', { message: err.message }) });
    }
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result || ''));
      setBackupMessage({ ok: true, text: t('set.backup.fileRead', { name: file.name }) });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleHeaderBack = () => {
    if (subPage !== 'root') {
      navigateSubPage('root');
    } else {
      onBack?.();
    }
  };

  const currentProviderMeta = getProviderById(settings.providerId);
  const aiRowSubtitle = settings.apiKey
    ? `${currentProviderMeta.name} · ${settings.model}`
    : t('set.noKey');
  const glassPercent = Math.round(((settings.glassIntensity - 0.15) / 1.1) * 100);
  const fpsSubtitle = settings.motionFps === 'off' ? t('set.fpsOff') : `${settings.motionFps}Hz`;
  const hapticsPct = Math.round(clampHapticIntensity(settings.hapticsIntensity) * 100);
  const hapticsLabel =
    hapticsPct <= 48 ? t('set.hapticsLight') : hapticsPct >= 84 ? t('set.hapticsSolid') : t('set.hapticsCrisp');
  const hapticsSubtitle =
    settings.hapticsEnabled !== false
      ? t('set.hapticsOn', { label: hapticsLabel, pct: hapticsPct })
      : t('set.off');
  const personaName = getPersonaById(proactive.personaId)?.name || t('set.personaDefault');
  const proactivityLabel = getProactivityTierById(proactive.proactivityTier).label;
  const realAccCount = accounts.filter((a) => a.role === 'real').length;
  const simAccCount = accounts.filter((a) => a.role === 'sim').length;
  const accountsSubtitle = `${t('set.accountsSubtitle', { count: accounts.length })}${
    realAccCount || simAccCount ? t('set.accountsRoles', { real: realAccCount, sim: simAccCount }) : ''
  }`;
  const DANMAKU_DENSITY_KEYS = { sparse: 'set.density.sparse', balanced: 'set.density.balanced', dense: 'set.density.dense' };
  const danmakuDensityText = t(
    DANMAKU_DENSITY_KEYS[settings.danmakuDensity] || 'set.density.balanced'
  );
  const displaySubtitle = t('set.displaySubtitle', {
    danmaku: settings.danmakuEnabled ? `·${danmakuDensityText}` : t('set.danmakuOff'),
    indices: (settings.selectedIndexIds || []).length,
  }) + ` · ${
    settings.privacyModeDefault ? t('set.privacyHide') : t('set.privacyShow')
  }`;

  const openSubPage = (next) => {
    hapticLight();
    navigateSubPage(next);
  };

  return (
    <div className="subpage-shell settings-page">
      {/* 顶部悬浮液态玻璃导航栏 */}
      <header className="subpage-topbar-wrap">
        <GlassSurface className="subpage-topbar-glass" cornerRadius={999}>
          <button
            type="button"
            className="subpage-back-btn"
            onClick={handleHeaderBack}
            {...{ 'aria-label': subPage === 'root' ? t('set.backHome') : t('set.backList') }}
          >
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>

          <div className="subpage-title-stack">
            <span className="subpage-title">
              {SUBPAGE_TITLE_KEYS[subPage] ? t(SUBPAGE_TITLE_KEYS[subPage]) : t('set.root')}
            </span>
            {subPage !== 'root' && <span className="subpage-code">{t('set.appSettings')}</span>}
          </div>

          <span style={{ width: 34 }} aria-hidden="true" />
        </GlassSurface>
      </header>

      <ProgressiveBlur position="top" className="pb-subpage" />

      <div className="subpage-scroll-area">
        <div className="subpage-scroll-inner settings-page-inner">
          {/* ==================== 一级分组列表（4 大分组 · 9 项全应用总控台） ==================== */}
          {subPage === 'root' && (
            <div key="settings-root" className="settings-root-stack cal-pane-motion">
              {/* 分组 1：芝麻 AI */}
              <div className="ios-group-section">
                <div className="ios-group-header">{t('set.group.sesameAi')}</div>
                <div className="ios-grouped-list">
                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('ai')}
                  >
                    <span className="ios-row-icon tone-blue">
                      <Cpu size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.aiService')}</span>
                      <span className="ios-row-sub">{aiRowSubtitle}</span>
                    </span>
                    <span className={`ios-row-pill ${settings.apiKey ? 'is-ok' : ''}`}>
                      {settings.apiKey ? t('set.ready') : t('set.goConfig')}
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>

                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('sesame')}
                  >
                    <span className="ios-row-icon tone-purple">
                      <Fingerprint size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.persona')}</span>
                      <span className="ios-row-sub">
                        {t('set.personaMeta', { persona: personaName, proactivity: proactivityLabel, count: sesameMemories.length })}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>

                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('strategies')}
                  >
                    <span className="ios-row-icon tone-teal">
                      <BookOpen size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.strategies')}</span>
                      <span className="ios-row-sub">
                        {t('set.strategiesMeta', { count: activeStrategyCount })}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 2：账户与提醒 */}
              <div className="ios-group-section">
                <div className="ios-group-header">{t('set.group.accountsAlerts')}</div>
                <div className="ios-grouped-list">
                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('accounts')}
                  >
                    <span className="ios-row-icon tone-green">
                      <Wallet size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.accounts')}</span>
                      <span className="ios-row-sub">{accountsSubtitle}</span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>

                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('alerts')}
                  >
                    <span className="ios-row-icon tone-red">
                      <Bell size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.alerts')}</span>
                      <span className="ios-row-sub num-tabular">
                        {t('set.alertsMeta', { tp: settings.takeProfit, sl: settings.stopLoss })}
                        {settings.reminderEnabled ? t('set.alertsReminder', { time: settings.reminderTime }) : ''}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 3：手感与显示 */}
              <div className="ios-group-section">
                <div className="ios-group-header">{t('set.group.handfeel')}</div>
                <div className="ios-grouped-list">
                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('haptics')}
                  >
                    <span className="ios-row-icon tone-amber">
                      <Vibrate size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.haptics')}</span>
                      <span className="ios-row-sub num-tabular">{hapticsSubtitle}</span>
                    </span>
                    <span className={`ios-row-pill ${settings.hapticsEnabled !== false ? 'is-ok' : ''}`}>
                      {settings.hapticsEnabled !== false ? t('set.hapticsMetaOn', { pct: hapticsPct }) : t('set.hapticsMetaOff')}
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>

                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('appearance')}
                  >
                    <span className="ios-row-icon tone-indigo">
                      <Sparkles size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.appearance')}</span>
                      <span className="ios-row-sub">
                        {t('set.appearanceMeta', { theme: t(THEME_LABEL_KEYS[settings.themeMode] || 'set.theme.light'), fps: fpsSubtitle, glass: glassPercent })}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>

                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('display')}
                  >
                    <span className="ios-row-icon tone-cyan">
                      <LayoutGrid size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.display')}</span>
                      <span className="ios-row-sub">{displaySubtitle}</span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 4：数据与安全 */}
              <div className="ios-group-section">
                <div className="ios-group-header">{t('set.group.data')}</div>
                <div className="ios-grouped-list">
                  <button
                    type="button"
                    className="ios-list-row"
                    onClick={() => openSubPage('backup')}
                  >
                    <span className="ios-row-icon tone-slate">
                      <Database size={17} strokeWidth={2.1} />
                    </span>
                    <span className="ios-row-body">
                      <span className="ios-row-title">{t('set.row.backup')}</span>
                      <span className="ios-row-sub num-tabular">
                        {t('set.backupMeta', { accounts: accounts.length, funds: funds.length, tx: transactions.length })}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              <div className="settings-version-foot">
                <div>{t('set.aboutLine1', { version: pkg.version })}</div>
                <div>{t('set.aboutLine2')}</div>
                <div>{t('set.aboutLine3')}</div>
              </div>
            </div>
          )}

          {subPage === 'sesame' && <SesameSettingsPanel onNotify={onNotify} />}

          {subPage === 'accounts' && <AccountsSettingsPanel onNotify={onNotify} />}

          {subPage === 'haptics' && <HapticsSettingsPanel onNotify={onNotify} />}

          {subPage === 'display' && <DisplayPrefsPanel onNotify={onNotify} />}

          {/* ==================== 二级页 1：AI 模型服务（多厂商 BYOK + 动态模型拉取） ==================== */}
          {subPage === 'ai' && (
            <div key="settings-ai" className="settings-sub-stack cal-pane-motion">
              {/* 厂商选择网格 */}
              <section className="settings-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">{t('set.ai.pickProvider')}</span>
                  <span className="settings-card-meta">{t('set.ai.providerMeta')}</span>
                </div>
                <div className="provider-grid">
                  {AI_PROVIDERS.map((p) => {
                    const hasKey = Boolean(settings.providerConfigs?.[p.id]?.apiKey?.trim());
                    const isSelected = providerId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`provider-chip ${isSelected ? 'active' : ''}`}
                        onClick={() => handleSelectProvider(p.id)}
                      >
                        <div className="provider-chip-top">
                          <span className="provider-chip-name">{p.name}</span>
                          {hasKey && <span className="provider-key-dot" {...{ title: t('set.ai.keyConfigured') }} />}
                        </div>
                        <span className="provider-chip-badge">{p.badge}</span>
                      </button>
                    );
                  })}
                </div>
                {activeProviderMeta.hint && (
                  <p className="settings-hint">{activeProviderMeta.hint}</p>
                )}
              </section>

              {/* 官方获取 API Key 网址卡 */}
              {activeProviderMeta.consoleUrl && (
                <section className="settings-card provider-console-card">
                  <div className="provider-console-info">
                    <span className="provider-console-label">
                      {t('set.ai.getKey', { provider: activeProviderMeta.name })}
                    </span>
                    <span className="provider-console-url">{activeProviderMeta.consoleUrl}</span>
                  </div>
                  <div className="provider-console-actions">
                    <button
                      type="button"
                      className="settings-secondary-btn compact-pill-btn"
                      onClick={handleCopyConsoleUrl}
                    >
                      <Copy size={13} />
                      <span>{t('set.ai.copyUrl')}</span>
                    </button>
                    <button
                      type="button"
                      className="settings-secondary-btn compact-pill-btn is-accent"
                      onClick={handleOpenConsoleUrl}
                    >
                      <ExternalLink size={13} />
                      <span>{t('set.ai.openConsole')}</span>
                    </button>
                  </div>
                </section>
              )}

              {/* API Key 输入 + 自动拉取模型 */}
              <section className="settings-card">
                <div className="settings-group">
                  <label className="trade-label">{t('set.ai.keyLabel')}</label>
                  <div className="settings-input-row">
                    <input
                      type={showKey ? 'text' : 'password'}
                      className="settings-input"
                      {...{ placeholder: t('set.ai.keyPlaceholder', { provider: activeProviderMeta.name }) }}
                      value={apiKey}
                      onChange={(e) => {
                        setApiKey(e.target.value);
                        setTestResult(null);
                        setSaveMessage(null);
                      }}
                    />
                    <button
                      type="button"
                      className="settings-eye-btn"
                      onClick={() => setShowKey((v) => !v)}
                      {...{ 'aria-label': showKey ? t('set.ai.hideKey') : t('set.ai.showKey') }}
                    >
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                      <span>{showKey ? t('set.ai.hide') : t('set.ai.show')}</span>
                    </button>
                  </div>
                </div>

                {/* Base URL（自定义厂商默认展开，官方厂商可按需展开修改） */}
                {providerId === 'custom' || showAdvancedUrl ? (
                  <div className="settings-group">
                    <label className="trade-label">API Base URL</label>
                    <input
                      type="url"
                      className="settings-input"
                      placeholder="https://api.example.com/v1"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      onBlur={() => {
                        const cleaned = sanitizeBaseUrl(baseUrl);
                        if (cleaned && cleaned !== baseUrl) setBaseUrl(cleaned);
                      }}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="settings-inline-link"
                    onClick={() => setShowAdvancedUrl(true)}
                  >
                    {t('set.ai.customEndpoint', { url: baseUrl })}
                  </button>
                )}
              </section>

              {/* 动态模型选择器 */}
              <section className="settings-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">{t('set.ai.pickModel')}</span>
                  <button
                    type="button"
                    className="settings-fetch-btn"
                    disabled={fetchingModels}
                    onClick={() => runFetchModels(null, false)}
                  >
                    <RefreshCw size={13} className={fetchingModels ? 'apple-spin' : ''} />
                    <span>{fetchingModels ? t('set.ai.fetching') : t('set.ai.refreshModels')}</span>
                  </button>
                </div>

                {modelsFeedback && (
                  <div
                    className={`settings-status ${modelsFeedback.ok ? 'status-ok' : 'status-warn'}`}
                  >
                    {modelsFeedback.message}
                  </div>
                )}

                {availableModels.length > 6 && (
                  <div className="model-search-box">
                    <Search size={14} className="model-search-icon" />
                    <input
                      type="text"
                      className="model-search-input"
                      {...{ placeholder: t('set.ai.searchModel', { count: availableModels.length }) }}
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                    />
                  </div>
                )}

                <div className="model-picker-list">
                  {filteredModels.slice(0, 24).map((m) => {
                    const active = model === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`model-picker-item ${active ? 'active' : ''}`}
                        onClick={() => setModel(m.id)}
                      >
                        <span className="model-picker-id">{m.id}</span>
                        <span className="model-picker-badges">
                          {m.isReasoning && <span className="model-cap-tag cap-reason">{t('set.ai.capReasoning')}</span>}
                          {m.isVision && <span className="model-cap-tag cap-vision">{t('set.ai.capVision')}</span>}
                          {active && <Check size={14} className="model-check-icon" />}
                        </span>
                      </button>
                    );
                  })}
                  {filteredModels.length === 0 && (
                    <div className="settings-hint">{t('set.ai.noModelMatch')}</div>
                  )}
                </div>

                <div className="settings-group" style={{ marginTop: 4 }}>
                  <label className="trade-label">{t('set.ai.chatModelLabel')}</label>
                  <input
                    type="text"
                    className="settings-input"
                    {...{ placeholder: t('set.ai.chatModelPlaceholder') }}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </div>

                <div className="settings-group">
                  <label className="trade-label">{t('set.ai.visionModelLabel')}</label>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder={
                      activeProviderMeta.defaultVisionModel
                        ? t('set.ai.visionHintAuto', { model: activeProviderMeta.defaultVisionModel })
                        : t('set.ai.visionHintReuse')
                    }
                    value={visionModel}
                    onChange={(e) => setVisionModel(e.target.value)}
                  />
                  {visionCandidateModels.length > 0 && (
                    <div className="quick-amounts">
                      {visionCandidateModels.slice(0, 4).map((vm) => (
                        <button
                          key={vm.id}
                          type="button"
                          className={visionModel === vm.id ? 'active' : ''}
                          onClick={() => setVisionModel(visionModel === vm.id ? '' : vm.id)}
                        >
                          {vm.id}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {testResult && (
                  <div className={`settings-status ${testResult.ok ? 'status-ok' : 'status-err'}`}>
                    {testResult.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                    <span>{testResult.message}</span>
                  </div>
                )}
                {saveMessage && (
                  <div className={`settings-status ${saveMessage.ok ? 'status-ok' : 'status-err'}`}>
                    {saveMessage.text}
                  </div>
                )}

                <div className="settings-actions">
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ flex: 1 }}
                    onClick={handleTestAI}
                    disabled={testing}
                  >
                    {testing ? t('set.ai.testing') : t('set.ai.test')}
                  </button>
                  <button
                    type="button"
                    className="settings-primary-btn"
                    style={{ flex: 1.4 }}
                    onClick={handleSaveAI}
                  >
                    {t('set.ai.saveModel')}
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ==================== 二级页 2：基金策略包（Skill） ==================== */}
          {subPage === 'strategies' && (
            <div key="settings-strategies" className="settings-sub-stack cal-pane-motion">
              <StrategyLibraryPanel onNotify={onNotify} />
            </div>
          )}

          {/* ==================== 二级页 3：外观与 120Hz 性能 ==================== */}
          {subPage === 'appearance' && (
            <div key="settings-appearance" className="settings-sub-stack cal-pane-motion">
              <section className="settings-card">
                <div className="settings-group">
                  <label className="trade-label">{t('set.appearance.themeLabel')}</label>
                  <SegmentedControl
                    {...{ 'aria-label': t('set.appearance.themeLabel') }}
                    size="sm"
                    fullWidth
                    value={settings.themeMode}
                    onChange={(mode) => {
                      settings.setThemeMode(mode);
                      onNotify?.(t('notify.themeSwitched', { theme: t(THEME_LABEL_KEYS[mode] || 'set.theme.light') }));
                    }}
                    options={[
                      { value: 'light', label: t('set.theme.light') },
                      { value: 'dark', label: t('set.theme.dark') },
                      { value: 'system', label: t('set.theme.system') },
                    ]}
                  />
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-group">
                  <div className="settings-toggle-row">
                    <label className="trade-label">{t('set.appearance.fpsLabel')}</label>
                    <div className="hz-badge-group">
                      {displayInfo?.supported && displayInfo.maxHz > 0 && (
                        <span className="hz-hw-badge num-tabular">
                          {t('set.appearance.hardware', { hz: Math.round(displayInfo.maxHz) })}
                        </span>
                      )}
                      {measuredHz !== null && (
                        <span
                          className={`hz-live-badge num-tabular ${measuredHz >= 85 ? 'is-high' : ''}`}
                        >
                          {t('set.appearance.measured', { hz: measuredHz })}
                        </span>
                      )}
                    </div>
                  </div>
                  <SegmentedControl
                    {...{ 'aria-label': t('set.appearance.fpsAria') }}
                    size="sm"
                    fullWidth
                    value={settings.motionFps}
                    onChange={(fps) => {
                      settings.setMotionFps(fps);
                      onNotify?.(
                        fps === 'off' ? t('notify.fpsOff') : t('notify.fpsSet', { hz: fps })
                      );
                    }}
                    options={[
                      { value: 'off', label: t('set.appearance.fpsOffLabel') },
                      { value: '30', label: '30Hz' },
                      { value: '60', label: '60Hz' },
                      { value: '120', label: '120Hz' },
                    ]}
                  />
                  {displayInfo?.supported &&
                    displayInfo.maxHz >= 90 &&
                    measuredHz !== null &&
                    measuredHz <= 66 && (
                      <div className="hz-rom-warning">
                        {t('set.appearance.refreshHint', { max: Math.round(displayInfo.maxHz), measured: measuredHz })}
                        {''}
                      </div>
                    )}
                </div>

                <div className="settings-divider" />

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">{t('set.glass.label')}</div>
                    <div className="settings-hint">
                      {t('set.glass.desc')}
                    </div>
                  </div>
                  <Switch
                    {...{ 'aria-label': t('set.glass.aria') }}
                    checked={Boolean(settings.glassRefraction)}
                    onCheckedChange={(checked) => {
                      settings.updateSettings({ glassRefraction: checked });
                      onNotify?.(
                        checked
                          ? t('set.glass.on')
                          : t('set.glass.off')
                      );
                    }}
                  />
                </div>

                <div className="settings-divider" />

                <div className="settings-group">
                  <div className="settings-toggle-row">
                    <label className="trade-label">{t('set.thickness.label')}</label>
                    <span className="preview-value num-tabular">{glassPercent}%</span>
                  </div>
                  <div className="settings-slider-wrap">
                    <Slider
                      {...{ 'aria-label': t('set.thickness.aria') }}
                      min={0.15}
                      max={1.25}
                      step={0.05}
                      value={settings.glassIntensity}
                      onValueChange={(val) => settings.updateSettings({ glassIntensity: val })}
                    />
                  </div>
                  <div className="settings-range-labels">
                    <span>{t('set.thickness.thin')}</span>
                    <span>{t('set.thickness.standard')}</span>
                    <span>{t('set.thickness.thick')}</span>
                  </div>
                </div>

                <div className="settings-divider" />

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">{t('set.fpsHud.label')}</div>
                    <div className="settings-hint">
                      {t('set.fpsHud.desc')}
                    </div>
                  </div>
                  <Switch
                    {...{ 'aria-label': t('set.fpsHud.aria') }}
                    checked={Boolean(settings.showFpsHud)}
                    onCheckedChange={(checked) => {
                      hapticSelection();
                      settings.updateSettings({ showFpsHud: checked });
                      onNotify?.(checked ? t('notify.fpsHudOn') : t('notify.fpsHudOff'));
                    }}
                  />
                </div>
              </section>
            </div>
          )}

          {/* ==================== 二级页 4：止盈止损与交易提醒 ==================== */}
          {subPage === 'alerts' && (
            <div key="settings-alerts" className="settings-sub-stack cal-pane-motion">
              <section className="settings-card">
                <div className="settings-thresholds-row">
                  <div className="settings-group">
                    <label className="trade-label">{t('set.alerts.takeProfit')}</label>
                    <input
                      type="number"
                      className="settings-input num-tabular"
                      value={takeProfit}
                      onChange={(e) => setTakeProfit(e.target.value)}
                      step="1"
                    />
                  </div>
                  <div className="settings-group">
                    <label className="trade-label">{t('set.alerts.stopLoss')}</label>
                    <input
                      type="number"
                      className="settings-input num-tabular"
                      value={stopLoss}
                      onChange={(e) => setStopLoss(e.target.value)}
                      step="1"
                    />
                  </div>
                </div>
                <p className="settings-hint">
                  {t('set.alerts.hint')}
                </p>

                <div className="settings-divider" />

                <div className="settings-reminder-box">
                  <div className="settings-toggle-row">
                    <div>
                      <div className="trade-label">{t('set.alerts.dailyTitle')}</div>
                      <div className="settings-hint">
                        {t('set.alerts.dailyDesc')}
                      </div>
                    </div>
                    <Switch
                      {...{ 'aria-label': t('set.alerts.dailyAria') }}
                      checked={reminderEnabled}
                      onCheckedChange={setReminderEnabled}
                    />
                  </div>
                  {reminderEnabled && (
                    <div className="settings-group" style={{ marginTop: 10 }}>
                      <label className="trade-label">{t('set.alerts.timeLabel')}</label>
                      <input
                        type="time"
                        className="settings-input"
                        value={reminderTime}
                        onChange={(e) => setReminderTime(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                {alertSavedMsg && (
                  <div className={`settings-status ${alertSavedMsg.ok ? 'status-ok' : 'status-err'}`}>
                    {alertSavedMsg.text}
                  </div>
                )}

                <button
                  type="button"
                  className="settings-primary-btn"
                  style={{ width: '100%' }}
                  onClick={handleSaveAlerts}
                >
                  {t('set.alerts.save')}
                </button>
              </section>

              {/* 量化决策窗与盘中实时信号通知 */}
              <section className="settings-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">{t('set.quant.title')}</span>
                  <span className="settings-card-meta">{t('set.quant.meta')}</span>
                </div>

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">{t('set.quant.windowTitle')}</div>
                    <div className="settings-hint">
                      {t('set.quant.windowDesc')}
                    </div>
                  </div>
                  <Switch
                    {...{ 'aria-label': t('set.quant.windowAria') }}
                    checked={Boolean(proactive.quantWindowEnabled)}
                    onCheckedChange={async (checked) => {
                      hapticSelection();
                      proactive.updateProactiveSettings({ quantWindowEnabled: checked });
                      const res = await syncQuantWindowNotification(
                        checked,
                        proactive.quantWindowTime
                      );
                      onNotify?.(res.message);
                    }}
                  />
                </div>

                {proactive.quantWindowEnabled && (
                  <div className="settings-group" style={{ marginTop: 10 }}>
                    <label className="trade-label">{t('set.quant.timeLabel')}</label>
                    <input
                      type="time"
                      className="settings-input"
                      value={proactive.quantWindowTime || '14:35'}
                      onChange={(e) =>
                        proactive.updateProactiveSettings({ quantWindowTime: e.target.value })
                      }
                    />
                  </div>
                )}

                <div className="settings-divider" />

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">{t('set.quant.intradayTitle')}</div>
                    <div className="settings-hint">
                      {t('set.quant.intradayDesc', { count: proactive.maxDailyNotifications })}
                    </div>
                  </div>
                  <Switch
                    {...{ 'aria-label': t('set.quant.intradayAria') }}
                    checked={Boolean(proactive.instantNotifyEnabled)}
                    onCheckedChange={(checked) => {
                      hapticSelection();
                      proactive.updateProactiveSettings({ instantNotifyEnabled: checked });
                    }}
                  />
                </div>

                {proactive.mutedCategories.length > 0 && (
                  <>
                    <div className="settings-divider" />
                    <div className="settings-muted-block">
                      <div className="trade-label">{t('set.quant.mutedTitle')}</div>
                      <div className="settings-muted-chips">
                        {proactive.mutedCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            className="settings-unmute-chip"
                            onClick={() => {
                              hapticSelection();
                              proactive.unmuteCategory(cat);
                              onNotify?.(t('notify.categoryRestored', { category: PROACTIVE_CATEGORY_LABELS[cat] || cat }));
                            }}
                          >
                            <span>{PROACTIVE_CATEGORY_LABELS[cat] || cat}</span>
                            <span>{t('set.restore')}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div className="settings-divider" />

                <button
                  type="button"
                  className="settings-secondary-btn"
                  style={{ width: '100%' }}
                  onClick={() => openSubPage('sesame')}
                >
                  {isIosNative()
                    ? t('set.quant.goConfig')
                    : t('set.quant.goConfigFluid')}
                </button>
              </section>
            </div>
          )}

          {/* ==================== 二级页 5：数据备份与恢复 ==================== */}
          {subPage === 'backup' && (
            <div key="settings-backup" className="settings-sub-stack cal-pane-motion">
              <section className="settings-card settings-backup-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">{t('set.export.title')}</span>
                  <span className="settings-card-meta num-tabular">
                    {t('set.export.meta', { accounts: accounts.length, funds: funds.length, tx: transactions.length })}
                  </span>
                </div>

                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={includeSettings}
                    onChange={(e) => setIncludeSettings(e.target.checked)}
                  />
                  <span>{t('set.export.includeKeys')}</span>
                </label>

                <div className="settings-actions">
                  <button
                    type="button"
                    className="settings-primary-btn"
                    style={{ flex: 1 }}
                    onClick={handleCopyBackup}
                  >
                    {t('set.export.copy')}
                  </button>
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ flex: 1 }}
                    onClick={handleDownloadBackup}
                  >
                    {isIosNative() ? t('set.export.share') : t('set.export.download')}
                  </button>
                </div>

                <textarea
                  className="settings-textarea backup-preview-area"
                  readOnly
                  rows={5}
                  value={backupJson}
                  onFocus={(e) => e.target.select()}
                />
              </section>

              <section className="settings-card settings-backup-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">{t('set.import.title')}</span>
                  <button
                    type="button"
                    className="settings-secondary-btn compact-pill-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t('set.import.pickFile')}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleImportFile}
                  />
                </div>

                <textarea
                  className="settings-textarea"
                  rows={4}
                  placeholder="{t('set.import.placeholder')}"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />

                {backupMessage && (
                  <div className={`settings-status ${backupMessage.ok ? 'status-ok' : 'status-err'}`}>
                    {backupMessage.text}
                  </div>
                )}

                <button
                  type="button"
                  className="settings-primary-btn"
                  style={{ width: '100%' }}
                  onClick={handleImportBackup}
                >
                  {t('set.import.confirm')}
                </button>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
