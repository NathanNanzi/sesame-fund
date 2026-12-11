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

const SUBPAGE_TITLES = {
  root: '设置',
  ai: 'AI 模型服务',
  sesame: '芝麻人设与主动交互',
  strategies: '基金策略包',
  accounts: '多账户管理',
  alerts: '止盈止损与提醒',
  haptics: '触感反馈与震动调校',
  appearance: '外观与 120Hz 性能',
  display: '行情与显示偏好',
  backup: '数据备份与恢复',
};

const THEME_LABELS = { light: '浅色', dark: '深色', system: '跟随系统' };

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
        setModelsFeedback({ ok: false, message: '请先填入 API Key 与接口地址' });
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
    onNotify?.(ok ? `已复制 ${activeProviderMeta.name} 获取 API 网址` : '复制失败');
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
    setSaveMessage({ ok: true, text: `已保存 ${activeProviderMeta.name}（${cleanModel}）` });
    onSettingsSaved?.();
    onNotify?.(`AI 模型已切换为 ${activeProviderMeta.name} · ${cleanModel}`);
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
      setAlertSavedMsg({ ok: false, text: '止盈线必须为正数（如 10）' });
      return;
    }
    if (!Number.isFinite(sl) || sl >= 0) {
      setAlertSavedMsg({ ok: false, text: '止损线必须为负数（如 -5）' });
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
          ? `已保存（${quantRes.message}）`
          : reminderEnabled
            ? `已保存（${reminderRes.message}）`
            : '止盈止损与提醒已保存',
    });
    onSettingsSaved?.();
    onNotify?.('止盈止损与主动提醒已保存');
  };

  const backupJson = useMemo(() => {
    const payload = {
      version: 3,
      exportedAt: new Date().toISOString(),
      app: '芝麻养基',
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
      text: copied ? '已复制完整备份 JSON，可粘贴到备忘录保存' : '复制失败，请手动选中复制',
    });
    if (copied) onNotify?.('已复制数据备份 JSON');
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
      setBackupMessage({ ok: false, text: '请先粘贴备份 JSON 或选择备份文件' });
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        setBackupMessage({ ok: false, text: '备份内容不是合法的 JSON 对象' });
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
      setBackupMessage({ ok: true, text: '数据导入恢复成功' });
      onSettingsSaved?.();
      onNotify?.('已恢复全部持仓与配置');
    } catch (err) {
      setBackupMessage({ ok: false, text: `JSON 解析失败: ${err.message}` });
    }
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result || ''));
      setBackupMessage({ ok: true, text: `已读取 ${file.name}，点击下方确认导入恢复` });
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
    : '未配置 API Key';
  const glassPercent = Math.round(((settings.glassIntensity - 0.15) / 1.1) * 100);
  const fpsSubtitle = settings.motionFps === 'off' ? '已关闭动效' : `${settings.motionFps}Hz`;
  const hapticsPct = Math.round(clampHapticIntensity(settings.hapticsIntensity) * 100);
  const hapticsLabel =
    hapticsPct <= 48 ? '轻盈' : hapticsPct >= 84 ? '扎实' : '清脆';
  const hapticsSubtitle =
    settings.hapticsEnabled !== false
      ? `已开启 · ${hapticsLabel} ${hapticsPct}%`
      : '已关闭';
  const personaName = getPersonaById(proactive.personaId)?.name || '专业研究员';
  const proactivityLabel = getProactivityTierById(proactive.proactivityTier).label;
  const realAccCount = accounts.filter((a) => a.role === 'real').length;
  const simAccCount = accounts.filter((a) => a.role === 'sim').length;
  const accountsSubtitle = `${accounts.length} 个账户${
    realAccCount || simAccCount ? ` · ${realAccCount} 实盘 / ${simAccCount} 模拟` : ''
  }`;
  const DANMAKU_DENSITY_LABELS = { sparse: '清爽', balanced: '适中', dense: '热闹' };
  const danmakuDensityText = DANMAKU_DENSITY_LABELS[settings.danmakuDensity] || '适中';
  const displaySubtitle = `弹幕${settings.danmakuEnabled ? `·${danmakuDensityText}` : '已关'} · 指数 ${(settings.selectedIndexIds || []).length}/9 · ${
    settings.privacyModeDefault ? '隐藏金额' : '正常显示'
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
            aria-label={subPage === 'root' ? '返回主页' : '返回设置列表'}
          >
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>

          <div className="subpage-title-stack">
            <span className="subpage-title">{SUBPAGE_TITLES[subPage] || '设置'}</span>
            {subPage !== 'root' && <span className="subpage-code">应用设置</span>}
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
                <div className="ios-group-header">芝麻 AI</div>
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
                      <span className="ios-row-title">AI 模型服务</span>
                      <span className="ios-row-sub">{aiRowSubtitle}</span>
                    </span>
                    <span className={`ios-row-pill ${settings.apiKey ? 'is-ok' : ''}`}>
                      {settings.apiKey ? '已就绪' : '去配置'}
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
                      <span className="ios-row-title">芝麻人设与主动交互</span>
                      <span className="ios-row-sub">
                        {personaName} · {proactivityLabel} · {sesameMemories.length} 条记忆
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
                      <span className="ios-row-title">基金策略包（Skill）</span>
                      <span className="ios-row-sub">
                        已启用 {activeStrategyCount} 套 · 支持导入 SKILL.md
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 2：账户与提醒 */}
              <div className="ios-group-section">
                <div className="ios-group-header">账户与提醒</div>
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
                      <span className="ios-row-title">多账户管理</span>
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
                      <span className="ios-row-title">止盈止损与交易提醒</span>
                      <span className="ios-row-sub num-tabular">
                        止盈 +{settings.takeProfit}% · 止损 {settings.stopLoss}%
                        {settings.reminderEnabled ? ` · ${settings.reminderTime} 提醒` : ''}
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 3：手感与显示 */}
              <div className="ios-group-section">
                <div className="ios-group-header">手感与显示</div>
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
                      <span className="ios-row-title">触感反馈与震动调校</span>
                      <span className="ios-row-sub num-tabular">{hapticsSubtitle}</span>
                    </span>
                    <span className={`ios-row-pill ${settings.hapticsEnabled !== false ? 'is-ok' : ''}`}>
                      {settings.hapticsEnabled !== false ? `${hapticsPct}%` : '关闭'}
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
                      <span className="ios-row-title">外观与 120Hz 性能</span>
                      <span className="ios-row-sub">
                        {THEME_LABELS[settings.themeMode] || '浅色'} · {fpsSubtitle} · 液态玻璃 {glassPercent}%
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
                      <span className="ios-row-title">行情与显示偏好</span>
                      <span className="ios-row-sub">{displaySubtitle}</span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              {/* 分组 4：数据与安全 */}
              <div className="ios-group-section">
                <div className="ios-group-header">数据与安全</div>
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
                      <span className="ios-row-title">数据备份与恢复</span>
                      <span className="ios-row-sub num-tabular">
                        {accounts.length} 账户 · {funds.length} 自选 · {transactions.length} 笔流水
                      </span>
                    </span>
                    <ChevronRight size={16} className="ios-row-chevron" />
                  </button>
                </div>
              </div>

              <div className="settings-version-foot">
                <div>芝麻养基 v{pkg.version}</div>
                <div>所有持仓数据与 API Key 仅存储在你的本机设备中</div>
                <div>仅供学习与个人记录，不构成投资建议 · 开源许可见项目 LICENSE</div>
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
                  <span className="settings-card-title">选择大模型厂商</span>
                  <span className="settings-card-meta">按厂商独立记忆 Key</span>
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
                          {hasKey && <span className="provider-key-dot" title="已配置 Key" />}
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
                      获取 {activeProviderMeta.name} 官方 API Key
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
                      <span>复制网址</span>
                    </button>
                    <button
                      type="button"
                      className="settings-secondary-btn compact-pill-btn is-accent"
                      onClick={handleOpenConsoleUrl}
                    >
                      <ExternalLink size={13} />
                      <span>前往获取</span>
                    </button>
                  </div>
                </section>
              )}

              {/* API Key 输入 + 自动拉取模型 */}
              <section className="settings-card">
                <div className="settings-group">
                  <label className="trade-label">API Key（仅保存于本机）</label>
                  <div className="settings-input-row">
                    <input
                      type={showKey ? 'text' : 'password'}
                      className="settings-input"
                      placeholder={`粘贴 ${activeProviderMeta.name} API Key，粘贴后自动同步模型列表`}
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
                      aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                    >
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                      <span>{showKey ? '隐藏' : '显示'}</span>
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
                    自定义接口地址（当前：{baseUrl}）
                  </button>
                )}
              </section>

              {/* 动态模型选择器 */}
              <section className="settings-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">选择具体模型</span>
                  <button
                    type="button"
                    className="settings-fetch-btn"
                    disabled={fetchingModels}
                    onClick={() => runFetchModels(null, false)}
                  >
                    <RefreshCw size={13} className={fetchingModels ? 'apple-spin' : ''} />
                    <span>{fetchingModels ? '拉取中...' : '刷新最新模型'}</span>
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
                      placeholder={`在 ${availableModels.length} 个模型中搜索（如 flash / pro / v4）`}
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
                          {m.isReasoning && <span className="model-cap-tag cap-reason">推理</span>}
                          {m.isVision && <span className="model-cap-tag cap-vision">识图</span>}
                          {active && <Check size={14} className="model-check-icon" />}
                        </span>
                      </button>
                    );
                  })}
                  {filteredModels.length === 0 && (
                    <div className="settings-hint">未匹配到模型，可在下方直接输入模型 ID</div>
                  )}
                </div>

                <div className="settings-group" style={{ marginTop: 4 }}>
                  <label className="trade-label">当前对话模型 ID（支持手动输入新模型）</label>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="如 deepseek-chat / gpt-4o-mini / ep-xxxx"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </div>

                <div className="settings-group">
                  <label className="trade-label">截图识图模型（可选，留空自动匹配视觉模型）</label>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder={
                      activeProviderMeta.defaultVisionModel
                        ? `留空自动调用 ${activeProviderMeta.defaultVisionModel} 识图，或指定模型 ID`
                        : '留空复用对话模型，或指定视觉模型 ID'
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
                    {testing ? '测试中...' : '测试连接'}
                  </button>
                  <button
                    type="button"
                    className="settings-primary-btn"
                    style={{ flex: 1.4 }}
                    onClick={handleSaveAI}
                  >
                    保存模型配置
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
                  <label className="trade-label">主题模式</label>
                  <SegmentedControl
                    aria-label="主题模式"
                    size="sm"
                    fullWidth
                    value={settings.themeMode}
                    onChange={(mode) => {
                      settings.setThemeMode(mode);
                      onNotify?.(`已切换为${THEME_LABELS[mode] || mode}模式`);
                    }}
                    options={[
                      { value: 'light', label: '浅色' },
                      { value: 'dark', label: '深色' },
                      { value: 'system', label: '跟随系统' },
                    ]}
                  />
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-group">
                  <div className="settings-toggle-row">
                    <label className="trade-label">动效与帧率档位</label>
                    <div className="hz-badge-group">
                      {displayInfo?.supported && displayInfo.maxHz > 0 && (
                        <span className="hz-hw-badge num-tabular">
                          硬件 {Math.round(displayInfo.maxHz)}Hz
                        </span>
                      )}
                      {measuredHz !== null && (
                        <span
                          className={`hz-live-badge num-tabular ${measuredHz >= 85 ? 'is-high' : ''}`}
                        >
                          实测 {measuredHz} Hz
                        </span>
                      )}
                    </div>
                  </div>
                  <SegmentedControl
                    aria-label="帧率档位"
                    size="sm"
                    fullWidth
                    value={settings.motionFps}
                    onChange={(fps) => {
                      settings.setMotionFps(fps);
                      onNotify?.(
                        fps === 'off' ? '已关闭全部动画' : `已切换动效目标为 ${fps}Hz`
                      );
                    }}
                    options={[
                      { value: 'off', label: '关闭' },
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
                        当前屏幕硬件支持 {Math.round(displayInfo.maxHz)}Hz，但系统将本应用限制在{' '}
                        {measuredHz}Hz。请在手机「系统设置 → 显示与亮度 → 屏幕刷新率」中为「芝麻养基」开启高刷。
                      </div>
                    )}
                </div>

                <div className="settings-divider" />

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">液态玻璃边缘像素折射（SVG 透镜）</div>
                    <div className="settings-hint">
                      静息态保留真实边缘折射与色散，滑动列表期间自动切为轻量毛玻璃稳锁 120FPS。
                    </div>
                  </div>
                  <Switch
                    aria-label="液态玻璃光学边缘折射"
                    checked={Boolean(settings.glassRefraction)}
                    onCheckedChange={(checked) => {
                      settings.updateSettings({ glassRefraction: checked });
                      onNotify?.(
                        checked
                          ? '已开启光学边缘折射（滚动期自动稳帧让渡）'
                          : '已切为纯 GPU 极速液态玻璃'
                      );
                    }}
                  />
                </div>

                <div className="settings-divider" />

                <div className="settings-group">
                  <div className="settings-toggle-row">
                    <label className="trade-label">液态玻璃通透厚度</label>
                    <span className="preview-value num-tabular">{glassPercent}%</span>
                  </div>
                  <div className="settings-slider-wrap">
                    <Slider
                      aria-label="液态玻璃通透厚度"
                      min={0.15}
                      max={1.25}
                      step={0.05}
                      value={settings.glassIntensity}
                      onValueChange={(val) => settings.updateSettings({ glassIntensity: val })}
                    />
                  </div>
                  <div className="settings-range-labels">
                    <span>极清透水晶</span>
                    <span>苹果标准</span>
                    <span>柔雾磨砂</span>
                  </div>
                </div>

                <div className="settings-divider" />

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">显示实时 FPS 监控浮标</div>
                    <div className="settings-hint">
                      在屏幕顶部显示帧率监控胶囊，随时核验滑动与动画流畅度。
                    </div>
                  </div>
                  <Switch
                    aria-label="显示实时 FPS 监控浮标"
                    checked={Boolean(settings.showFpsHud)}
                    onCheckedChange={(checked) => {
                      hapticSelection();
                      settings.updateSettings({ showFpsHud: checked });
                      onNotify?.(checked ? '已开启 FPS 实时浮标' : '已关闭 FPS 浮标');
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
                    <label className="trade-label">全局止盈线（%）</label>
                    <input
                      type="number"
                      className="settings-input num-tabular"
                      value={takeProfit}
                      onChange={(e) => setTakeProfit(e.target.value)}
                      step="1"
                    />
                  </div>
                  <div className="settings-group">
                    <label className="trade-label">全局止损线（%）</label>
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
                  止盈止损线会联动单基持仓预警条，也会自动传递给「芝麻」AI 顾问作为减仓参考纪律。
                </p>

                <div className="settings-divider" />

                <div className="settings-reminder-box">
                  <div className="settings-toggle-row">
                    <div>
                      <div className="trade-label">每日交易日尾盘提醒</div>
                      <div className="settings-hint">
                        在 15:00 基金交易截止前提醒核对估值与调仓（默认 14:40）
                      </div>
                    </div>
                    <Switch
                      aria-label="每日交易日尾盘提醒"
                      checked={reminderEnabled}
                      onCheckedChange={setReminderEnabled}
                    />
                  </div>
                  {reminderEnabled && (
                    <div className="settings-group" style={{ marginTop: 10 }}>
                      <label className="trade-label">提醒时间</label>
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
                  保存提醒与阈值
                </button>
              </section>

              {/* 量化决策窗与盘中实时信号通知 */}
              <section className="settings-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">量化决策窗与信号通知</span>
                  <span className="settings-card-meta">交易日准点提醒</span>
                </div>

                <div className="settings-toggle-row">
                  <div style={{ flex: 1 }}>
                    <div className="trade-label">交易日 15:00 前量化决策窗通知</div>
                    <div className="settings-hint">
                      周一至周五准点推送手机本地通知，避开周末打扰，提醒核对今日量化买卖信号并去原平台操作。
                    </div>
                  </div>
                  <Switch
                    aria-label="交易日盘尾量化决策窗通知"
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
                    <label className="trade-label">决策窗提醒时间（建议 14:30 ~ 14:45）</label>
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
                    <div className="trade-label">盘中实时量化信号即时通知</div>
                    <div className="settings-hint">
                      刷新行情命中实盘量化买/卖信号或止盈止损线时立即发本地通知（每日上限 {proactive.maxDailyNotifications} 条，防刷屏）。
                    </div>
                  </div>
                  <Switch
                    aria-label="盘中实时量化信号即时通知"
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
                      <div className="trade-label">已静默的主动提醒类别</div>
                      <div className="settings-muted-chips">
                        {proactive.mutedCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            className="settings-unmute-chip"
                            onClick={() => {
                              hapticSelection();
                              proactive.unmuteCategory(cat);
                              onNotify?.(`已恢复「${PROACTIVE_CATEGORY_LABELS[cat] || cat}」提醒`);
                            }}
                          >
                            <span>{PROACTIVE_CATEGORY_LABELS[cat] || cat}</span>
                            <span>恢复</span>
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
                    ? '前往「芝麻人设与主动交互」配置情报巡检'
                    : '前往「芝麻人设与主动交互」配置情报巡检与流体云'}
                </button>
              </section>
            </div>
          )}

          {/* ==================== 二级页 5：数据备份与恢复 ==================== */}
          {subPage === 'backup' && (
            <div key="settings-backup" className="settings-sub-stack cal-pane-motion">
              <section className="settings-card settings-backup-card">
                <div className="settings-card-head">
                  <span className="settings-card-title">导出本机数据</span>
                  <span className="settings-card-meta num-tabular">
                    {accounts.length} 账户 · {funds.length} 自选 · {transactions.length} 笔记录
                  </span>
                </div>

                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={includeSettings}
                    onChange={(e) => setIncludeSettings(e.target.checked)}
                  />
                  <span>导出时包含 AI 接口配置（含 API Key）</span>
                </label>

                <div className="settings-actions">
                  <button
                    type="button"
                    className="settings-primary-btn"
                    style={{ flex: 1 }}
                    onClick={handleCopyBackup}
                  >
                    复制备份 JSON
                  </button>
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    style={{ flex: 1 }}
                    onClick={handleDownloadBackup}
                  >
                    {isIosNative() ? '分享 / 导出 JSON' : '下载 JSON 文件'}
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
                  <span className="settings-card-title">导入恢复数据</span>
                  <button
                    type="button"
                    className="settings-secondary-btn compact-pill-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    选择 JSON 文件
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
                  placeholder="在此粘贴备份 JSON 文本，或点击上方选择备份文件..."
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
                  确认导入恢复（覆盖当前记录）
                </button>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
