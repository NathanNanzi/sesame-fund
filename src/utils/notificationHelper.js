/**
 * notificationHelper — 本地尾盘定时提醒工具
 * 仅在 Capacitor Android 原生环境注册每日重复通知，Web 端安全降级返回提示
 */

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const REMINDER_NOTIFICATION_ID = 1440;

export async function syncDailyReminder(enabled, timeStr = '14:40') {
  if (!Capacitor.isNativePlatform()) {
    return {
      ok: true,
      webFallback: true,
      message: enabled
        ? `已保存每日 ${timeStr} 提醒设置（系统通知将在手机 App 中触发）`
        : '已关闭尾盘定时提醒',
    };
  }

  try {
    await LocalNotifications.cancel({
      notifications: [{ id: REMINDER_NOTIFICATION_ID }],
    });

    if (!enabled) {
      return { ok: true, webFallback: false, message: '已关闭尾盘定时提醒' };
    }

    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return {
        ok: false,
        webFallback: false,
        message: '未获得系统通知权限，请在手机系统设置中开启通知权限',
      };
    }

    const [hStr, mStr] = String(timeStr || '14:40').split(':');
    const parsedH = parseInt(hStr, 10);
    const parsedM = parseInt(mStr, 10);
    const hour = Math.min(23, Math.max(0, Number.isFinite(parsedH) ? parsedH : 14));
    const minute = Math.min(59, Math.max(0, Number.isFinite(parsedM) ? parsedM : 40));

    await LocalNotifications.schedule({
      notifications: [
        {
          id: REMINDER_NOTIFICATION_ID,
          title: '芝麻养基 · 尾盘提醒',
          body: '距离 15:00 交易截止临近，点击查看今日盘中估值与持仓策略',
          schedule: {
            on: { hour, minute },
            repeats: true,
            allowWhileIdle: true,
          },
          smallIcon: 'ic_launcher_foreground',
        },
      ],
    });

    return {
      ok: true,
      webFallback: false,
      message: `已开启每日 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} 尾盘本地提醒`,
    };
  } catch (err) {
    return {
      ok: false,
      webFallback: false,
      message: `通知设置失败: ${err?.message || '未知错误'}`,
    };
  }
}

function stableNotificationId(seed = '') {
  let hash = 2166136261;
  const s = String(seed || '');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 2000 + (Math.abs(hash) % 50000);
}

/**
 * 为定时加减仓计划注册安卓本地定时通知（支持每日/每周/每月重复提醒）
 */
export async function syncScheduledPlanNotification(plan) {
  if (!plan?.fundCode) return { ok: false };
  const notifId = stableNotificationId(`plan:${plan.id || plan.fundCode}:${plan.direction || 'buy'}`);
  const actionLabel = plan.direction === 'sell' ? '定时减仓' : '定时加仓';

  if (!Capacitor.isNativePlatform()) {
    return {
      ok: true,
      webFallback: true,
      message: `已保存「${plan.fundName || plan.fundCode}」${actionLabel}计划（到点将生成待复核模拟账单）`,
    };
  }

  try {
    await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
    if (!plan.isActive) return { ok: true, webFallback: false };

    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return { ok: false, webFallback: false, message: '未开启通知权限，仅生成站内待复核账单' };
    }

    const [hStr, mStr] = String(plan.execTime || '14:30').split(':');
    const parsedH = parseInt(hStr, 10);
    const parsedM = parseInt(mStr, 10);
    const hour = Math.min(23, Math.max(0, Number.isFinite(parsedH) ? parsedH : 14));
    const minute = Math.min(59, Math.max(0, Number.isFinite(parsedM) ? parsedM : 30));

    // Capacitor Android weekday: 1=Sun .. 7=Sat; plan.dayOfWeek: 1=Mon .. 5=Fri -> +1
    const onSpec = { hour, minute };
    if (plan.frequency === 'weekly' || plan.frequency === 'biweekly') {
      onSpec.weekday = Math.min(6, Math.max(2, Number(plan.dayOfWeek || 3) + 1));
    } else if (plan.frequency === 'monthly') {
      onSpec.day = Math.min(28, Math.max(1, Number(plan.dayOfMonth || 15)));
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: notifId,
          title: `芝麻养基 · ${actionLabel}待复核`,
          body: `${plan.fundName || plan.fundCode} 计划${actionLabel} ¥${Number(plan.amount || 0).toFixed(0)}，已生成待确认模拟账单，点此复核入账`,
          schedule: { on: onSpec, repeats: true, allowWhileIdle: true },
          smallIcon: 'ic_launcher_foreground',
        },
      ],
    });
    return { ok: true, webFallback: false };
  } catch (err) {
    return { ok: false, webFallback: false, message: err?.message || '计划通知注册失败' };
  }
}

/**
 * 新待复核定时单入队时立即推送一条提醒通知（方案二：先生成待确认账单 + 通知提醒复核）
 */
export async function notifyPendingScheduledOrders(orders = []) {
  if (!Array.isArray(orders) || orders.length === 0) return;
  if (!Capacitor.isNativePlatform()) return;

  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;

    const first = orders[0];
    const dirLabel = first.direction === 'sell' ? '定时减仓' : '定时加仓';
    const title =
      orders.length === 1
        ? `芝麻养基 · ${dirLabel}待确认`
        : `芝麻养基 · ${orders.length} 笔定时加减仓待确认`;
    const body =
      orders.length === 1
        ? `${first.fundName} ¥${Number(first.amount || 0).toFixed(0)} 已生成待确认模拟账单，请在 15:00 前核对并确认入账`
        : `${first.fundName} 等 ${orders.length} 只基金已生成待确认模拟账单，点击打开复核`;

    await LocalNotifications.schedule({
      notifications: [
        {
          id: stableNotificationId(`pending:${first.id}`),
          title,
          body,
          schedule: { at: new Date(Date.now() + 800) },
          smallIcon: 'ic_launcher_foreground',
          extra: { action: 'open_portfolio' },
        },
      ],
    });
  } catch {
    // ignore local notification failure
  }
}

const QUANT_WINDOW_IDS = [14352, 14353, 14354, 14355, 14356]; // Mon(2)..Fri(6)

/**
 * 注册交易日（周一至周五）盘尾 15:00 前量化决策窗本地定时通知
 * 避开周六日打扰，临近收盘准点提醒查看量化买卖信号与 7 天费率状态
 */
export async function syncQuantWindowNotification(
  enabled,
  timeStr = '14:35',
  summaryBody = ''
) {
  if (!Capacitor.isNativePlatform()) {
    return {
      ok: true,
      webFallback: true,
      message: enabled
        ? `已开启交易日 ${timeStr} 盘尾量化决策窗提醒（手机 App 将按周一至周五准点推送）`
        : '已关闭盘尾量化决策窗通知',
    };
  }

  try {
    await LocalNotifications.cancel({
      notifications: QUANT_WINDOW_IDS.map((id) => ({ id })),
    }).catch(() => {});

    if (!enabled) {
      return { ok: true, webFallback: false, message: '已关闭盘尾量化决策窗通知' };
    }

    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return {
        ok: false,
        webFallback: false,
        message: '未获得系统通知权限，请在系统设置中允许芝麻养基发送通知',
      };
    }

    const [hStr, mStr] = String(timeStr || '14:35').split(':');
    const parsedH = parseInt(hStr, 10);
    const parsedM = parseInt(mStr, 10);
    const hour = Math.min(23, Math.max(0, Number.isFinite(parsedH) ? parsedH : 14));
    const minute = Math.min(59, Math.max(0, Number.isFinite(parsedM) ? parsedM : 35));

    const body =
      summaryBody ||
      '距离 15:00 交易截点临近，点击查看今日量化买卖信号、止盈止损线与 7 天免罚金状态';

    // Capacitor Android weekday: 2=周一 .. 6=周五
    const notifications = [2, 3, 4, 5, 6].map((weekday, idx) => ({
      id: QUANT_WINDOW_IDS[idx],
      title: '芝麻养基 · 盘尾量化决策窗',
      body,
      schedule: {
        on: { weekday, hour, minute },
        repeats: true,
        allowWhileIdle: true,
      },
      smallIcon: 'ic_launcher_foreground',
      extra: {
        action: 'ask_advisor',
        prompt:
          '现在临近 15:00 交易截点，请结合我最新持仓估算、已启用量化策略和 7 天赎回费规则，告诉我今天 15:00 前有哪些基金触发买/卖信号，哪些应按兵不动。',
      },
    }));

    await LocalNotifications.schedule({ notifications });
    return {
      ok: true,
      webFallback: false,
      message: `已开启交易日 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} 盘尾量化提醒`,
    };
  } catch (err) {
    return {
      ok: false,
      webFallback: false,
      message: `量化通知设置失败: ${err?.message || '未知错误'}`,
    };
  }
}

/**
 * 高优量化买卖信号 / 止盈止损命中时，在打扰预算内推送即时本地通知
 */
export async function notifyProactiveSignal(insight) {
  if (!insight?.title || !Capacitor.isNativePlatform()) return false;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return false;

    await LocalNotifications.schedule({
      notifications: [
        {
          id: stableNotificationId(`proactive:${insight.key}`),
          title: `芝麻养基 · ${insight.eyebrow || '量化策略提醒'}`,
          body: `${insight.title}：${insight.summary || ''}`.slice(0, 120),
          schedule: { at: new Date(Date.now() + 900) },
          smallIcon: 'ic_launcher_foreground',
          extra: {
            action: insight.primaryAction?.type || 'open_portfolio',
            fundCode: insight.fundCode || '',
            prompt: insight.primaryAction?.prompt || '',
          },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 注册本地通知点击事件监听（点通知直达对应基金或智囊上下文对话）
 */
export function registerNotificationTapHandler(onTap) {
  if (!Capacitor.isNativePlatform() || typeof onTap !== 'function') {
    return () => {};
  }
  let handle = null;
  LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const extra = event?.notification?.extra;
    if (extra && typeof extra === 'object') {
      onTap(extra);
    }
  })
    .then((h) => {
      handle = h;
    })
    .catch(() => {});

  return () => {
    try {
      handle?.remove?.();
    } catch {
      // ignore
    }
  };
}
