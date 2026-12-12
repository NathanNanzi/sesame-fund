/**
 * useSettingsStore — 本地应用配置状态管理（v3.0 多厂商 BYOK 记忆 + 动态模型缓存 + 120Hz 稳帧）
 */

import { create } from 'zustand';
import { ALERT_THRESHOLDS } from '../data/mockData';
import { syncMobileStatusBar } from '../utils/mobileInit';
import { clampHapticIntensity, normalizeHapticEngine, syncHapticsConfig } from '../utils/haptics';
import { loadWithMigration, withSchemaVersion } from '../utils/storageMigration.js';
import {
  applySecrets,
  extractSecrets,
  getKeyVault,
  persistSecrets,
  stripSecrets,
} from '../utils/secureKeyStore';
import {
  AI_PROVIDERS,
  detectProviderFromUrl,
  getProviderById,
} from '../config/aiProviders';

const STORAGE_KEY = 'yangji-settings';
const PERF_V28_KEY = 'yangji-v28-120hz-tuned';
const VALID_THEME_MODES = new Set(['light', 'dark', 'system']);
const VALID_FPS_MODES = new Set(['off', '30', '60', '120']);
const VALID_DANMAKU_DENSITIES = new Set(['sparse', 'balanced', 'dense']);
const VALID_PROVIDER_IDS = new Set(AI_PROVIDERS.map((p) => p.id));

export const DEFAULT_INDEX_IDS = [
  'sh000001',
  'sz399001',
  'sz399006',
  'sh000300',
  'sh000688',
  'hkHSTECH',
  'usIXIC',
  'usNDX',
];

export function resolveEffectiveTheme(themeMode = 'light') {
  if (themeMode === 'dark') return 'dark';
  if (themeMode === 'light') return 'light';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyThemeAppearance(
  themeMode = 'light',
  glassIntensity = 0.58,
  motionFps = '120',
  glassRefraction = false
) {
  if (typeof document === 'undefined') return 'light';
  const effective = resolveEffectiveTheme(themeMode);
  const isDark = effective === 'dark';
  const root = document.documentElement;

  root.setAttribute('data-theme', effective);
  root.setAttribute('data-theme-mode', themeMode);
  root.setAttribute('data-motion-fps', VALID_FPS_MODES.has(motionFps) ? motionFps : '120');
  root.setAttribute('data-glisse-refraction', glassRefraction ? 'on' : 'off');

  const k = Math.min(1.25, Math.max(0.15, Number(glassIntensity) || 0.58));
  const norm = (k - 0.15) / 1.1;

  const glassAlpha = isDark
    ? Number((0.26 + norm * 0.46).toFixed(3))
    : Number((0.28 + norm * 0.48).toFixed(3));
  const blurPx = Math.round(4 + norm * 7);
  const rimShine = isDark
    ? Number((0.30 - norm * 0.08).toFixed(2))
    : Number((0.48 - norm * 0.12).toFixed(2));

  root.style.setProperty('--glass-user-k', String(k));
  root.style.setProperty('--lg-corner-shape', 'round');
  root.style.setProperty('--lg-press-stretch', motionFps === 'off' ? 'none' : 'normal');
  root.style.setProperty(
    '--lg-glass',
    isDark ? `rgb(38 38 44 / ${glassAlpha})` : `rgb(255 255 255 / ${glassAlpha})`
  );
  root.style.setProperty('--lg-blur', `${blurPx}px`);
  root.style.setProperty('--lg-rim-shine', String(rimShine));
  root.style.setProperty('--lg-glass-dispersion', glassRefraction ? '0.68' : '0');
  root.style.setProperty('--lg-fill', isDark ? '#0a84ff' : '#007aff');
  root.style.setProperty('--lg-on', isDark ? '#30d158' : '#34c759');
  root.style.setProperty('--lg-destructive', isDark ? '#ff453a' : '#ff3b30');

  const meta = document.getElementById('meta-theme-color');
  if (meta) {
    meta.setAttribute('content', isDark ? '#000000' : '#ffffff');
  }

  syncMobileStatusBar(effective);
  return effective;
}

function buildDefaultProviderConfigs(initialKey = '', initialBaseUrl = '', initialModel = '') {
  const configs = {};
  for (const p of AI_PROVIDERS) {
    configs[p.id] = {
      apiKey: '',
      baseUrl: p.baseUrl,
      model: p.defaultModel,
      visionModel: '',
      cachedModels: [],
      modelsFetchedAt: 0,
    };
  }
  if (initialKey || initialBaseUrl || initialModel) {
    const pid = detectProviderFromUrl(initialBaseUrl || 'https://api.deepseek.com');
    configs[pid] = {
      ...configs[pid],
      apiKey: initialKey || '',
      baseUrl: initialBaseUrl || configs[pid].baseUrl,
      model: initialModel || configs[pid].model,
    };
  }
  return configs;
}

export function getDefaultSettings() {
  const envKey = import.meta.env.VITE_DEEPSEEK_API_KEY || '';
  const envUrl = import.meta.env.VITE_DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  const envModel = import.meta.env.VITE_DEEPSEEK_MODEL || 'deepseek-chat';
  const pid = detectProviderFromUrl(envUrl);

  return {
    themeMode: 'light',
    glassRefraction: false,
    glassIntensity: 0.58,
    motionFps: '120',
    showFpsHud: false,
    hapticsEnabled: true,
    hapticsEngine: 'ohaptics',
    hapticsIntensity: 0.68,
    hapticsNav: true,
    hapticsSwipe: true,
    hapticsActions: true,
    privacyModeDefault: false,
    /** 全局看盘弹幕开关（默认关闭；用户手动开启后跨基金/大盘/板块持久化保持，直到手动关闭） */
    danmakuEnabled: false,
    /** 看盘弹幕密度：sparse（清爽 2 轨）| balanced（适中 3 轨 · 默认略密）| dense（热闹 4 轨） */
    danmakuDensity: 'balanced',
    selectedIndexIds: DEFAULT_INDEX_IDS,
    providerId: pid,
    protocol: getProviderById(pid).protocol,
    apiKey: envKey,
    baseUrl: envUrl,
    model: envModel,
    visionModel: '',
    providerConfigs: buildDefaultProviderConfigs(envKey, envUrl, envModel),
    takeProfit: ALERT_THRESHOLDS.takeProfit,
    stopLoss: ALERT_THRESHOLDS.stopLoss,
    /** 单只基金独立止盈/止跌配置：{ [fundCode]: { enabled: boolean, takeProfit: number, stopLoss: number } } */
    fundThresholds: {},
    reminderEnabled: false,
    reminderTime: '14:40',
  };
}

function normalizeProviderConfigs(rawConfigs, activeProviderId, fallback) {
  const merged = buildDefaultProviderConfigs();
  if (rawConfigs && typeof rawConfigs === 'object') {
    for (const p of AI_PROVIDERS) {
      const src = rawConfigs[p.id];
      if (!src || typeof src !== 'object') continue;
      merged[p.id] = {
        apiKey: typeof src.apiKey === 'string' ? src.apiKey : '',
        baseUrl:
          typeof src.baseUrl === 'string' && src.baseUrl.trim()
            ? src.baseUrl.trim()
            : p.baseUrl,
        model:
          typeof src.model === 'string' && src.model.trim()
            ? src.model.trim()
            : p.defaultModel,
        visionModel: typeof src.visionModel === 'string' ? src.visionModel.trim() : '',
        cachedModels: Array.isArray(src.cachedModels) ? src.cachedModels.slice(0, 120) : [],
        modelsFetchedAt: Number(src.modelsFetchedAt) || 0,
      };
    }
  }
  // 将活跃厂商的顶层配置同步进 providerConfigs，兼容旧版导入数据
  const activeMeta = getProviderById(activeProviderId);
  const cur = merged[activeProviderId] || merged.deepseek;
  merged[activeProviderId] = {
    ...cur,
    apiKey: typeof fallback.apiKey === 'string' ? fallback.apiKey : cur.apiKey,
    baseUrl:
      typeof fallback.baseUrl === 'string' && fallback.baseUrl.trim()
        ? fallback.baseUrl.trim()
        : cur.baseUrl || activeMeta.baseUrl,
    model:
      typeof fallback.model === 'string' && fallback.model.trim()
        ? fallback.model.trim()
        : cur.model || activeMeta.defaultModel,
    visionModel:
      typeof fallback.visionModel === 'string' ? fallback.visionModel.trim() : cur.visionModel,
  };
  return merged;
}

function normalizeFundThresholds(rawMap, fallbackTP, fallbackSL) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [code, item] of Object.entries(rawMap)) {
    if (!code || !item || typeof item !== 'object') continue;
    const tp = Number(item.takeProfit);
    const sl = Number(item.stopLoss);
    out[code] = {
      enabled: item.enabled !== false,
      takeProfit: Number.isFinite(tp) && tp > 0 ? Number(tp.toFixed(2)) : fallbackTP,
      stopLoss: Number.isFinite(sl) && sl < 0 ? Number(sl.toFixed(2)) : fallbackSL,
    };
  }
  return out;
}

function normalizeSettings(raw = {}) {
  const defaults = getDefaultSettings();
  const takeProfit = Number(raw.takeProfit);
  const stopLoss = Number(raw.stopLoss);
  const intensity = Number(raw.glassIntensity);
  const rawIndices = Array.isArray(raw.selectedIndexIds)
    ? Array.from(new Set(raw.selectedIndexIds.filter((x) => typeof x === 'string'))).slice(0, 9)
    : null;

  const rawBaseUrl =
    typeof raw.baseUrl === 'string' && raw.baseUrl.trim()
      ? raw.baseUrl.trim()
      : defaults.baseUrl;

  const inferredProvider = VALID_PROVIDER_IDS.has(raw.providerId)
    ? raw.providerId
    : detectProviderFromUrl(rawBaseUrl);

  const providerMeta = getProviderById(inferredProvider);
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey : defaults.apiKey;
  const model =
    typeof raw.model === 'string' && raw.model.trim()
      ? raw.model.trim()
      : providerMeta.defaultModel || defaults.model;
  const visionModel =
    typeof raw.visionModel === 'string' ? raw.visionModel.trim() : defaults.visionModel;

  const providerConfigs = normalizeProviderConfigs(raw.providerConfigs, inferredProvider, {
    apiKey,
    baseUrl: rawBaseUrl,
    model,
    visionModel,
  });

  return {
    themeMode: VALID_THEME_MODES.has(raw.themeMode) ? raw.themeMode : defaults.themeMode,
    glassRefraction:
      typeof raw.glassRefraction === 'boolean' ? raw.glassRefraction : defaults.glassRefraction,
    glassIntensity:
      Number.isFinite(intensity) && intensity >= 0.15 && intensity <= 1.25
        ? Number(intensity.toFixed(2))
        : defaults.glassIntensity,
    motionFps: VALID_FPS_MODES.has(raw.motionFps) ? raw.motionFps : defaults.motionFps,
    showFpsHud: Boolean(raw.showFpsHud),
    hapticsEnabled:
      typeof raw.hapticsEnabled === 'boolean' ? raw.hapticsEnabled : defaults.hapticsEnabled,
    hapticsEngine: normalizeHapticEngine(raw.hapticsEngine),
    hapticsIntensity:
      raw.hapticsIntensity !== undefined
        ? clampHapticIntensity(raw.hapticsIntensity)
        : defaults.hapticsIntensity,
    hapticsNav: typeof raw.hapticsNav === 'boolean' ? raw.hapticsNav : defaults.hapticsNav,
    hapticsSwipe: typeof raw.hapticsSwipe === 'boolean' ? raw.hapticsSwipe : defaults.hapticsSwipe,
    hapticsActions:
      typeof raw.hapticsActions === 'boolean' ? raw.hapticsActions : defaults.hapticsActions,
    privacyModeDefault: Boolean(raw.privacyModeDefault),
    danmakuEnabled: Boolean(raw.danmakuEnabled),
    danmakuDensity: VALID_DANMAKU_DENSITIES.has(raw.danmakuDensity)
      ? raw.danmakuDensity
      : defaults.danmakuDensity,
    selectedIndexIds:
      rawIndices && rawIndices.length > 0 ? rawIndices : defaults.selectedIndexIds,
    providerId: inferredProvider,
    protocol: providerMeta.protocol || 'openai',
    apiKey,
    baseUrl: rawBaseUrl,
    model,
    visionModel,
    providerConfigs,
    takeProfit:
      Number.isFinite(takeProfit) && takeProfit > 0 ? takeProfit : defaults.takeProfit,
    stopLoss:
      Number.isFinite(stopLoss) && stopLoss < 0 ? stopLoss : defaults.stopLoss,
    fundThresholds: normalizeFundThresholds(
      raw.fundThresholds,
      Number.isFinite(takeProfit) && takeProfit > 0 ? takeProfit : defaults.takeProfit,
      Number.isFinite(stopLoss) && stopLoss < 0 ? stopLoss : defaults.stopLoss
    ),
    reminderEnabled: Boolean(raw.reminderEnabled),
    reminderTime:
      typeof raw.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(raw.reminderTime)
        ? raw.reminderTime
        : defaults.reminderTime,
  };
}

function loadSettings() {
  try {
    const migrated = loadWithMigration(STORAGE_KEY);
    if (!migrated) return getDefaultSettings();
    // 落盘配置里不含任何 Key；Key 由 secureKeyStore 解密后回填。
    // 注意：老版本用户的明文 Key 此刻还在配置里 —— 必须先用它兜底，否则会当场丢失，
    // 真正的搬迁由 migrateLegacySecrets() 在 bootstrap 里完成（密文写成功后才抹掉明文）。
    const fromVault = getKeyVault().peek();
    const legacy = extractSecrets(migrated);
    const usableSecrets = Object.keys(fromVault).length > 0 ? fromVault : legacy;
    const parsed = applySecrets(normalizeSettings(stripSecrets(migrated)), usableSecrets);
    if (!localStorage.getItem(PERF_V28_KEY)) {
      localStorage.setItem(PERF_V28_KEY, '1');
      if (parsed.glassRefraction) {
        parsed.glassRefraction = false;
        saveSettings(parsed);
      }
    }
    return parsed;
  } catch {
    return getDefaultSettings();
  }
}

function saveSettings(state) {
  try {
    // Key 与配置分域：配置落 localStorage，Key 走 secureKeyStore 加密落密文
    persistSecrets(extractSecrets(state));
    const sanitized = stripSecrets(state);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        withSchemaVersion({
        themeMode: sanitized.themeMode,
        glassRefraction: sanitized.glassRefraction,
        glassIntensity: sanitized.glassIntensity,
        motionFps: sanitized.motionFps,
        showFpsHud: Boolean(sanitized.showFpsHud),
        hapticsEnabled: sanitized.hapticsEnabled !== false,
        hapticsEngine: normalizeHapticEngine(sanitized.hapticsEngine),
        hapticsIntensity: clampHapticIntensity(sanitized.hapticsIntensity),
        hapticsNav: sanitized.hapticsNav !== false,
        hapticsSwipe: sanitized.hapticsSwipe !== false,
        hapticsActions: sanitized.hapticsActions !== false,
        privacyModeDefault: Boolean(sanitized.privacyModeDefault),
        danmakuEnabled: Boolean(sanitized.danmakuEnabled),
        danmakuDensity: VALID_DANMAKU_DENSITIES.has(sanitized.danmakuDensity)
          ? sanitized.danmakuDensity
          : 'balanced',
        selectedIndexIds: sanitized.selectedIndexIds,
        providerId: sanitized.providerId,
        protocol: sanitized.protocol,
        apiKey: sanitized.apiKey,
        baseUrl: sanitized.baseUrl,
        model: sanitized.model,
        visionModel: sanitized.visionModel,
        providerConfigs: sanitized.providerConfigs,
        takeProfit: sanitized.takeProfit,
        stopLoss: sanitized.stopLoss,
        fundThresholds: sanitized.fundThresholds || {},
        reminderEnabled: sanitized.reminderEnabled,
        reminderTime: sanitized.reminderTime,
        })
      )
    );
  } catch (err) {
    console.warn('[useSettingsStore] 保存配置失败:', err);
  }
}

const useSettingsStore = create((set, get) => {
  const initial = loadSettings();
  syncHapticsConfig(initial);
  const initialEffective = applyThemeAppearance(
    initial.themeMode,
    initial.glassIntensity,
    initial.motionFps,
    initial.glassRefraction
  );

  return {
    ...initial,
    effectiveTheme: initialEffective,

    setThemeMode: (themeMode) => get().updateSettings({ themeMode }),
    setMotionFps: (motionFps) => get().updateSettings({ motionFps }),
    setSelectedIndexIds: (selectedIndexIds) => get().updateSettings({ selectedIndexIds }),

    /** 设置单只基金独立止盈/止跌阈值与独立开关（互不串扰） */
    setFundThreshold: (fundCode, config = {}) => {
      const code = String(fundCode || '').trim();
      if (!code) return;
      const state = get();
      const prev = state.fundThresholds?.[code] || {
        enabled: true,
        takeProfit: state.takeProfit,
        stopLoss: state.stopLoss,
      };
      const nextTP =
        config.takeProfit !== undefined && Number.isFinite(Number(config.takeProfit)) && Number(config.takeProfit) > 0
          ? Number(Number(config.takeProfit).toFixed(2))
          : prev.takeProfit;
      const nextSL =
        config.stopLoss !== undefined && Number.isFinite(Number(config.stopLoss)) && Number(config.stopLoss) < 0
          ? Number(Number(config.stopLoss).toFixed(2))
          : prev.stopLoss;
      const nextEnabled =
        typeof config.enabled === 'boolean' ? config.enabled : prev.enabled !== false;

      get().updateSettings({
        fundThresholds: {
          ...(state.fundThresholds || {}),
          [code]: {
            enabled: nextEnabled,
            takeProfit: nextTP,
            stopLoss: nextSL,
          },
        },
      });
    },

    /** 移除单只基金独立配置，恢复沿用全局默认 */
    removeFundThreshold: (fundCode) => {
      const code = String(fundCode || '').trim();
      if (!code) return;
      const state = get();
      const copy = { ...(state.fundThresholds || {}) };
      delete copy[code];
      get().updateSettings({ fundThresholds: copy });
    },

    syncSystemTheme: () => {
      const state = get();
      if (state.themeMode !== 'system') return;
      const effectiveTheme = applyThemeAppearance(
        'system',
        state.glassIntensity,
        state.motionFps,
        state.glassRefraction
      );
      set({ effectiveTheme });
    },

    /** 切换活跃大模型厂商，自动恢复该厂商独立的 Key / 模型 / 已缓存模型列表 */
    selectProvider: (nextProviderId) => {
      if (!VALID_PROVIDER_IDS.has(nextProviderId)) return;
      const state = get();
      const meta = getProviderById(nextProviderId);
      const saved = state.providerConfigs?.[nextProviderId] || {};
      get().updateSettings({
        providerId: nextProviderId,
        protocol: meta.protocol,
        apiKey: saved.apiKey ?? '',
        baseUrl: saved.baseUrl || meta.baseUrl,
        model: saved.model || meta.defaultModel,
        visionModel: saved.visionModel || '',
      });
    },

    /** 写入某厂商的动态拉取模型列表缓存 */
    setProviderCachedModels: (providerId, models) => {
      if (!VALID_PROVIDER_IDS.has(providerId)) return;
      set((state) => {
        const prev = state.providerConfigs?.[providerId] || {};
        const nextConfigs = {
          ...state.providerConfigs,
          [providerId]: {
            ...prev,
            cachedModels: Array.isArray(models) ? models.slice(0, 120) : [],
            modelsFetchedAt: Date.now(),
          },
        };
        const nextState = { ...state, providerConfigs: nextConfigs };
        saveSettings(nextState);
        return { providerConfigs: nextConfigs };
      });
    },

    updateSettings: (partial) => {
      set((state) => {
        const next = normalizeSettings({
          themeMode: state.themeMode,
          glassRefraction: state.glassRefraction,
          glassIntensity: state.glassIntensity,
          motionFps: state.motionFps,
          showFpsHud: state.showFpsHud,
          hapticsEnabled: state.hapticsEnabled,
          hapticsEngine: state.hapticsEngine,
          hapticsIntensity: state.hapticsIntensity,
          hapticsNav: state.hapticsNav,
          hapticsSwipe: state.hapticsSwipe,
          hapticsActions: state.hapticsActions,
          privacyModeDefault: state.privacyModeDefault,
          danmakuEnabled: state.danmakuEnabled,
          danmakuDensity: state.danmakuDensity,
          selectedIndexIds: state.selectedIndexIds,
          providerId: state.providerId,
          protocol: state.protocol,
          apiKey: state.apiKey,
          baseUrl: state.baseUrl,
          model: state.model,
          visionModel: state.visionModel,
          providerConfigs: state.providerConfigs,
          takeProfit: state.takeProfit,
          stopLoss: state.stopLoss,
          fundThresholds: state.fundThresholds,
          reminderEnabled: state.reminderEnabled,
          reminderTime: state.reminderTime,
          ...partial,
        });
        saveSettings(next);
        syncHapticsConfig(next);
        const effectiveTheme = applyThemeAppearance(
          next.themeMode,
          next.glassIntensity,
          next.motionFps,
          next.glassRefraction
        );
        return { ...next, effectiveTheme };
      });
    },

    setDanmakuEnabled: (enabled) => {
      const nextVal = Boolean(enabled);
      set((state) => {
        if (state.danmakuEnabled === nextVal) return state;
        const nextState = { ...state, danmakuEnabled: nextVal };
        saveSettings(nextState);
        return { danmakuEnabled: nextVal };
      });
    },

    setDanmakuDensity: (density) => {
      const nextVal = VALID_DANMAKU_DENSITIES.has(density) ? density : 'balanced';
      set((state) => {
        if (state.danmakuDensity === nextVal) return state;
        const nextState = { ...state, danmakuDensity: nextVal };
        saveSettings(nextState);
        return { danmakuDensity: nextVal };
      });
    },

    resetSettings: () => {
      const defaults = getDefaultSettings();
      saveSettings(defaults);
      const effectiveTheme = applyThemeAppearance(
        defaults.themeMode,
        defaults.glassIntensity,
        defaults.motionFps,
        defaults.glassRefraction
      );
      set({ ...defaults, effectiveTheme });
    },

    replaceSettings: (nextSettings) => {
      const next = normalizeSettings(nextSettings);
      saveSettings(next);
      const effectiveTheme = applyThemeAppearance(
        next.themeMode,
        next.glassIntensity,
        next.motionFps,
        next.glassRefraction
      );
      set({ ...next, effectiveTheme });
    },
  };
});

/**
 * 把老版本遗留在配置里的明文 Key 搬进加密保管。
 *
 * 顺序是这件事的全部：**先确认密文写成功，再抹掉明文**。
 * 反过来的话，一旦加密失败（隐私模式、存储配额、WebCrypto 不可用），用户的 Key 就永久没了。
 *
 * @returns {Promise<boolean>} 是否发生了迁移
 */
export async function migrateLegacySecrets() {
  try {
    const raw = loadWithMigration(STORAGE_KEY);
    if (!raw) return false;
    const legacy = extractSecrets(raw);
    if (Object.keys(legacy).length === 0) return false;
    // 保管里已经有 Key，说明迁移过或用户重填过，不再用旧明文覆盖
    if (Object.keys(getKeyVault().peek()).length > 0) return false;

    await persistSecrets(legacy);
    // 复核：密文真的写进去了才允许抹掉明文
    const persisted = await getKeyVault().load();
    if (!persisted || Object.keys(persisted).length === 0) return false;

    // 密文复核通过，才允许抹掉明文
    const sanitized = withSchemaVersion(stripSecrets(raw));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    useSettingsStore.setState((state) => {
      const merged = applySecrets({ ...state }, persisted);
      return { apiKey: merged.apiKey, providerConfigs: merged.providerConfigs };
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 密钥解密完成后回填到内存状态。
 * 模块初始化时 secureKeyStore 还没 hydrate（那是异步的），所以 bootstrap 在 hydrate 之后调用本函数，
 * 把 apiKey 与各厂商独立 Key 补进状态 —— 不触发落盘，避免把刚解密出来的明文再写回去。
 */
export function rehydrateSecrets() {
  try {
    const secrets = getKeyVault().peek();
    const hasAny = Object.keys(secrets || {}).length > 0;
    if (!hasAny) return false;
    useSettingsStore.setState((state) => {
      const merged = applySecrets(
        { ...state, providerConfigs: state.providerConfigs },
        secrets
      );
      return { apiKey: merged.apiKey, providerConfigs: merged.providerConfigs };
    });
    return true;
  } catch {
    return false;
  }
}

export default useSettingsStore;
