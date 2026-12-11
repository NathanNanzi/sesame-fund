/**
 * haptics — 跨平台精细触感反馈引擎（OPPO Find X8s / ColorOS O-Haptics 优化 + 3 套原生马达引擎可选）
 *
 * 调校原则：
 * - 默认引擎 `ohaptics`：UI 线程直通系统 O-Haptics（CLOCK_TICK / KEYBOARD_TAP / VIRTUAL_KEY / CONFIRM），100% 必响且清脆；
 * - 可选引擎 `predefined`：硬件清脆预设（EFFECT_TICK / EFFECT_CLICK / EFFECT_HEAVY_CLICK / EFFECT_DOUBLE_CLICK）；
 * - 可选引擎 `pulse`：自定义线性振幅（12~26ms 有效启振脉宽 + 无级振幅滑块 20%–100%）；
 * - 18ms 节流防连震，任何不支持环境静默降级绝不抛错。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';

export const NativeHaptics = registerPlugin('NativeHaptics');

export const HAPTIC_ENGINES = [
  { id: 'ohaptics', label: '系统 O-Haptics', hint: '推荐 · ColorOS 清脆直通最稳' },
  { id: 'predefined', label: '硬件预设', hint: 'EFFECT_TICK / CLICK 过驱波形' },
  { id: 'pulse', label: '自定义振幅', hint: '滑块连续细调线性振幅' },
];

const VALID_ENGINES = new Set(HAPTIC_ENGINES.map((e) => e.id));

/**
 * 平台门控（纯函数，设置页按平台取值，不变量测试直接锁死）
 * Android（ColorOS / O-Haptics）专属的「马达驱动引擎」在 iOS 端并不存在：
 * iPhone 只有一颗 Apple Taptic Engine，向 iOS 用户暴露竞品系统文案与无效引擎开关
 * 既是对用户说谎，也触碰 App Store 2.3.10 审核红线，故一律返回空集。
 */
export function getHapticEngineOptions(isIos) {
  if (isIos) return [];
  return HAPTIC_ENGINES.map((item) => ({
    value: item.id,
    label: item.label,
    hint: item.hint,
  }));
}

export function getHapticsHardwareHint({ isIos = false, caps = null } = {}) {
  if (isIos) return 'Apple Taptic Engine · 线性马达已就绪';
  if (!caps) return '正在检测本机线性马达能力...';
  if (caps.androidSdk > 0) {
    return `${caps.manufacturer || 'Android'} ${caps.model || ''} · API ${caps.androidSdk} · ${
      caps.hasVibrator ? '线性马达已就绪' : '未检测到马达'
    }`.trim();
  }
  return '当前浏览器环境无马达硬件，将在手机 App 中自动生效';
}

export function getHapticsFootnote(isIos) {
  return isIos
    ? 'iOS 请确认系统「设置 → 声音与触感 → 系统触感反馈」已开启。'
    : 'OPPO / ColorOS 请确认系统「声音与振动 → 触感反馈」已开启；如喜欢滑块细腻调力度，可切换至「自定义振幅」。';
}

export const HAPTIC_PRESETS = [
  { id: 'soft', label: '轻盈', intensity: 0.38, hint: '极轻巧，安静不扰手' },
  { id: 'crisp', label: '清脆', intensity: 0.68, hint: '推荐 · 干净利落的机械轻嗒' },
  { id: 'firm', label: '扎实', intensity: 0.95, hint: '清晰有力，厚手机壳也明显' },
];

const DEFAULT_CONFIG = {
  enabled: true,
  engine: 'ohaptics',
  intensity: 0.68,
  nav: true,
  swipe: true,
  actions: true,
};

const WEB_BASE_PATTERNS = {
  nav: 12,
  selection: 12,
  detent: 10,
  light: 12,
  medium: 16,
  heavy: 24,
  success: [12, 42, 18],
  warning: [16, 48, 22],
  error: [16, 38, 18, 38, 14],
};

const THROTTLE_MS = 18;
let config = { ...DEFAULT_CONFIG };
let lastTriggerAt = 0;

export function clampHapticIntensity(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_CONFIG.intensity;
  return Number(Math.max(0.2, Math.min(1.0, n)).toFixed(2));
}

export function normalizeHapticEngine(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return VALID_ENGINES.has(s) ? s : DEFAULT_CONFIG.engine;
}

function readInitialConfig() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_CONFIG };
    const raw = localStorage.getItem('yangji-settings');
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed?.hapticsEnabled === 'boolean' ? parsed.hapticsEnabled : true,
      engine: normalizeHapticEngine(parsed?.hapticsEngine),
      intensity: clampHapticIntensity(parsed?.hapticsIntensity),
      nav: typeof parsed?.hapticsNav === 'boolean' ? parsed.hapticsNav : true,
      swipe: typeof parsed?.hapticsSwipe === 'boolean' ? parsed.hapticsSwipe : true,
      actions: typeof parsed?.hapticsActions === 'boolean' ? parsed.hapticsActions : true,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

config = readInitialConfig();

export function syncHapticsConfig(patch = {}) {
  config = {
    enabled: typeof patch.hapticsEnabled === 'boolean' ? patch.hapticsEnabled : config.enabled,
    engine:
      patch.hapticsEngine !== undefined
        ? normalizeHapticEngine(patch.hapticsEngine)
        : config.engine,
    intensity:
      patch.hapticsIntensity !== undefined
        ? clampHapticIntensity(patch.hapticsIntensity)
        : config.intensity,
    nav: typeof patch.hapticsNav === 'boolean' ? patch.hapticsNav : config.nav,
    swipe: typeof patch.hapticsSwipe === 'boolean' ? patch.hapticsSwipe : config.swipe,
    actions: typeof patch.hapticsActions === 'boolean' ? patch.hapticsActions : config.actions,
  };
}

export function setHapticsEnabled(next) {
  config.enabled = Boolean(next);
}

export function isHapticsEnabled() {
  return config.enabled;
}

export function getHapticsConfig() {
  return { ...config };
}

export function resetHapticsThrottleForTest() {
  lastTriggerAt = 0;
}

export async function getHapticsCapabilities() {
  try {
    if (Capacitor.isNativePlatform()) {
      return await NativeHaptics.getCapabilities();
    }
  } catch {
    // ignore
  }
  return {
    hasVibrator: typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function',
    hasAmplitude: false,
    supportsPredefined: false,
    androidSdk: 0,
    manufacturer: '',
    model: '',
  };
}

function isSceneAllowed(scene) {
  if (scene === 'nav') return config.nav;
  if (scene === 'swipe') return config.swipe;
  if (scene === 'actions') return config.actions;
  return true;
}

function scaleWebPattern(pattern, intensity) {
  const factor = 0.6 + clampHapticIntensity(intensity) * 0.6;
  if (Array.isArray(pattern)) {
    return pattern.map((v, idx) => (idx % 2 === 0 ? Math.max(8, Math.round(v * factor)) : v));
  }
  return Math.max(8, Math.round(pattern * factor));
}

export function triggerHaptic(
  type = 'light',
  { force = false, scene = 'actions', intensity = null, engine = null, customBridge = null } = {}
) {
  if (!force) {
    if (!config.enabled) return false;
    if (!isSceneAllowed(scene)) return false;
  }

  const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  if (!force && now - lastTriggerAt < THROTTLE_MS) return false;
  lastTriggerAt = now;

  const safeType = Object.prototype.hasOwnProperty.call(WEB_BASE_PATTERNS, type) ? type : 'light';
  const effectiveIntensity =
    intensity !== null && intensity !== undefined
      ? clampHapticIntensity(intensity)
      : config.intensity;
  const effectiveEngine = engine ? normalizeHapticEngine(engine) : config.engine;

  try {
    if (customBridge && typeof customBridge.trigger === 'function') {
      customBridge.trigger({
        type: safeType,
        engine: effectiveEngine,
        intensity: effectiveIntensity,
      });
      return true;
    }

    if (Capacitor.isNativePlatform()) {
      NativeHaptics.trigger({
        type: safeType,
        engine: effectiveEngine,
        intensity: effectiveIntensity,
      }).catch(() => {});
      return true;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(scaleWebPattern(WEB_BASE_PATTERNS[safeType], effectiveIntensity));
      return true;
    }
  } catch {
    // 非支持环境静默忽略
  }

  return false;
}

export const hapticNav = () => triggerHaptic('nav', { scene: 'nav' });
export const hapticSelection = () => triggerHaptic('selection', { scene: 'nav' });
export const hapticDetent = () => triggerHaptic('detent', { scene: 'swipe' });
export const hapticLight = () => triggerHaptic('light', { scene: 'actions' });
export const hapticMedium = () => triggerHaptic('medium', { scene: 'actions' });
export const hapticHeavy = () => triggerHaptic('heavy', { scene: 'actions' });
export const hapticSuccess = () => triggerHaptic('success', { scene: 'actions' });
export const hapticWarning = () => triggerHaptic('warning', { scene: 'actions' });
export const hapticError = () => triggerHaptic('error', { scene: 'actions' });
