/**
 * sesameLiveActivity — OPPO ColorOS 流体云 / Android 16 Live Updates JS 桥接层（v5.1）
 * - 原生端调用 SesameLiveActivityPlugin + SesameTaskForegroundService（前台保活 + 实时胶囊进度）
 * - Web 端优雅无感降级，不报错不阻塞
 * - 支持：
 *   1) 自动监听前后台状态（Option 2A：任务开始即挂载保活与流体云，切后台无缝续航、完成后弹提醒点击直达结果）
 *   2) 手动「挂流体云」一键退后台（moveTaskToBack）
 *   3) 运行时权限与能力自检（getCapability / openPromotionSettings）
 */

import { Capacitor, registerPlugin } from '@capacitor/core';

const SesameLiveActivity =
  Capacitor.isNativePlatform() && Capacitor.getPlatform?.() === 'android'
    ? registerPlugin('SesameLiveActivity')
    : null;

let appInBackground = false;
if (typeof document !== 'undefined') {
  appInBackground = document.visibilityState === 'hidden';
  document.addEventListener('visibilitychange', () => {
    appInBackground = document.visibilityState === 'hidden';
  });
}

export function isAppCurrentlyBackgrounded() {
  if (typeof document !== 'undefined') {
    return document.visibilityState === 'hidden' || appInBackground;
  }
  return appInBackground;
}

export function setAppBackgroundState(isBg) {
  appInBackground = Boolean(isBg);
}

export async function getFluidCloudCapability() {
  if (!SesameLiveActivity) {
    return {
      isNative: false,
      sdkInt: 0,
      supported: false,
      canPostPromoted: false,
      notificationEnabled: false,
      hasPromotableCharacteristics: false,
      manufacturer: 'web',
    };
  }
  try {
    const res = await SesameLiveActivity.getCapability();
    return { isNative: true, ...(res || {}) };
  } catch {
    return {
      isNative: true,
      sdkInt: 0,
      supported: false,
      canPostPromoted: false,
      notificationEnabled: false,
      hasPromotableCharacteristics: false,
      manufacturer: '',
    };
  }
}

export async function openFluidCloudSettings() {
  if (!SesameLiveActivity) return false;
  try {
    const res = await SesameLiveActivity.openPromotionSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openBatteryOptimizationSettings() {
  if (!SesameLiveActivity) return false;
  try {
    const res = await SesameLiveActivity.openBatteryOptimizationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function startPersistentMarketWatch({
  title = '芝麻正在盘中实时盯盘',
  shortText = '盯盘中',
  detail = '纯端侧保活已开启 · 监控持仓均线与P0重大宏观',
} = {}) {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.startWatchMode({ title, shortText, detail });
  } catch {
    return { ok: false };
  }
}

export async function stopPersistentMarketWatch() {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.stopWatchMode();
  } catch {
    return { ok: false };
  }
}

export async function syncBackgroundWatchdog({
  enabled = true,
  intelEnabled,
  dailyChatLimit,
  intelSubQuota,
  minIntervalMinutes,
  quietHoursEnabled,
  quietHoursStart,
  quietHoursEnd,
  quotaDate,
  usedToday,
  intelUsedToday,
  lastDeliveredTs,
  intervalMinutes = 15,
} = {}) {
  if (!SesameLiveActivity) return { ok: false };
  try {
    const payload = {
      enabled: Boolean(enabled),
      intervalMinutes: Math.max(15, Math.round(Number(intervalMinutes) || 15)),
    };
    if (typeof intelEnabled === 'boolean') payload.intelEnabled = intelEnabled;
    if (typeof dailyChatLimit === 'number' && Number.isFinite(dailyChatLimit)) {
      payload.dailyChatLimit = Math.max(0, Math.round(dailyChatLimit));
    }
    if (typeof intelSubQuota === 'number' && Number.isFinite(intelSubQuota)) {
      payload.intelSubQuota = Math.max(0, Math.round(intelSubQuota));
    }
    if (typeof minIntervalMinutes === 'number' && Number.isFinite(minIntervalMinutes)) {
      payload.minIntervalMinutes = Math.max(0, Math.round(minIntervalMinutes));
    }
    if (typeof quietHoursEnabled === 'boolean') payload.quietHoursEnabled = quietHoursEnabled;
    if (typeof quietHoursStart === 'string') payload.quietHoursStart = quietHoursStart;
    if (typeof quietHoursEnd === 'string') payload.quietHoursEnd = quietHoursEnd;
    if (typeof quotaDate === 'string') payload.quotaDate = quotaDate;
    if (typeof usedToday === 'number' && Number.isFinite(usedToday)) {
      payload.usedToday = Math.max(0, Math.round(usedToday));
    }
    if (typeof intelUsedToday === 'number' && Number.isFinite(intelUsedToday)) {
      payload.intelUsedToday = Math.max(0, Math.round(intelUsedToday));
    }
    if (typeof lastDeliveredTs === 'number' && Number.isFinite(lastDeliveredTs)) {
      payload.lastDeliveredTs = Math.max(0, Math.round(lastDeliveredTs));
    }
    return await SesameLiveActivity.syncWatchdog(payload);
  } catch {
    return { ok: false };
  }
}

export async function consumeNativeWatchdogQuotaDelta() {
  if (!SesameLiveActivity) return null;
  try {
    return await SesameLiveActivity.consumeWatchdogQuotaDelta();
  } catch {
    return null;
  }
}

export async function startSesameLiveTask({
  sessionId = '',
  title = '芝麻正在工作',
  shortText = '思考中',
  detail = '正在结合持仓与行情分析',
  progress = 15,
  indeterminate = false,
} = {}) {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.startTask({
      sessionId,
      title,
      shortText,
      detail,
      progress,
      indeterminate,
    });
  } catch {
    return { ok: false };
  }
}

export async function updateSesameLiveTask({
  sessionId = '',
  title = '芝麻正在工作',
  shortText = '处理中',
  detail = '任务推进中',
  progress = 50,
  indeterminate = false,
} = {}) {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.updateTask({
      sessionId,
      title,
      shortText,
      detail,
      progress,
      indeterminate,
    });
  } catch {
    return { ok: false };
  }
}

export async function completeSesameLiveTask({
  sessionId = '',
  title = '芝麻已完成任务',
  summary = '点击返回查看最新分析与执行结果',
  isBackground = isAppCurrentlyBackgrounded(),
} = {}) {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.completeTask({
      sessionId,
      title,
      summary,
      isBackground: Boolean(isBackground),
    });
  } catch {
    return { ok: false };
  }
}

export async function cancelSesameLiveTask() {
  if (!SesameLiveActivity) return { ok: false };
  try {
    return await SesameLiveActivity.cancelTask();
  } catch {
    return { ok: false };
  }
}

export async function sendSesameToFluidCloudBackground() {
  if (!SesameLiveActivity) return false;
  try {
    const res = await SesameLiveActivity.moveTaskToBack();
    return Boolean(res?.moved);
  } catch {
    return false;
  }
}

export async function registerSesameLiveTapHandler(onTap) {
  if (!SesameLiveActivity || typeof onTap !== 'function') return () => {};
  try {
    const pending = await SesameLiveActivity.consumePendingLaunch().catch(() => null);
    if (pending?.openSesame) {
      onTap({ sessionId: pending.sessionId || '' });
    }
    const listener = await SesameLiveActivity.addListener('sesameLiveTap', (payload) => {
      if (payload?.openSesame) {
        onTap({ sessionId: payload.sessionId || '' });
      }
    });
    return () => {
      try {
        listener?.remove?.();
      } catch {
        // ignore
      }
    };
  } catch {
    return () => {};
  }
}
