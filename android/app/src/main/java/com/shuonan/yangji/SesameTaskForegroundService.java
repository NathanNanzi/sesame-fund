package com.shuonan.yangji;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.PowerManager;

import java.lang.reflect.Method;

/**
 * SesameTaskForegroundService — 「芝麻」后台任务保活 + Android 16 Live Updates / OPPO ColorOS 流体云实时胶囊
 * - 使用 Android 16 官方 Live Updates 规范（Notification.ProgressStyle + setShortCriticalText +
 *   android.requestPromotedOngoing + setOngoing(true) + 严禁 RemoteViews），原生映射 OPPO 流体云胶囊
 * - 通过 dataSync ForegroundService + 有界 WakeLock（最长 3 分钟自动释放）防止切后台后 ColorOS 冻结 WebView 任务流
 * - 任务完成时自动释放前台服务与 WakeLock；若应用在后台，弹出高优完成通知，点击直达对应芝麻会话
 */
public class SesameTaskForegroundService extends Service {
    public static final String ACTION_START = "com.shuonan.yangji.SESAME_TASK_START";
    public static final String ACTION_UPDATE = "com.shuonan.yangji.SESAME_TASK_UPDATE";
    public static final String ACTION_COMPLETE = "com.shuonan.yangji.SESAME_TASK_COMPLETE";
    public static final String ACTION_CANCEL = "com.shuonan.yangji.SESAME_TASK_CANCEL";
    public static final String ACTION_START_WATCH = "com.shuonan.yangji.SESAME_WATCH_START";
    public static final String ACTION_STOP_WATCH = "com.shuonan.yangji.SESAME_WATCH_STOP";

    public static final String EXTRA_SESSION_ID = "sesame_session_id";
    public static final String EXTRA_OPEN_SESAME = "sesame_open_advisor";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SHORT_TEXT = "short_text";
    public static final String EXTRA_DETAIL = "detail";
    public static final String EXTRA_PROGRESS = "progress";
    public static final String EXTRA_INDETERMINATE = "indeterminate";
    public static final String EXTRA_IS_BACKGROUND = "is_background";

    public static final String CHANNEL_LIVE_ID = "sesame_live_task_v1";
    public static final String CHANNEL_DONE_ID = "sesame_live_done_v1";
    public static final int LIVE_NOTIFICATION_ID = 51001;
    public static final int DONE_NOTIFICATION_ID = 51002;

    private static volatile boolean lastHasPromotableCharacteristics = false;
    private static volatile boolean isServiceRunning = false;
    private static volatile boolean watchModeActive = false;

    private static final String WATCH_PREFS_NAME = "sesame_watchdog_prefs";
    private static final String KEY_WATCH_MODE_PERSISTED = "watch_mode_active";

    private PowerManager.WakeLock wakeLock;
    private boolean foregroundStarted = false;

    public static boolean getLastHasPromotableCharacteristics() {
        return lastHasPromotableCharacteristics;
    }

    public static boolean isRunning() {
        return isServiceRunning;
    }

    public static boolean isWatchModeActive() {
        return watchModeActive;
    }

    private void persistWatchMode(boolean active) {
        watchModeActive = active;
        try {
            getSharedPreferences(WATCH_PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_WATCH_MODE_PERSISTED, active)
                .apply();
        } catch (Throwable ignored) {
        }
    }

    private boolean readPersistedWatchMode() {
        try {
            return getSharedPreferences(WATCH_PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_WATCH_MODE_PERSISTED, false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Android 在进程被杀后自动重启 START_STICKY 服务时 intent == null：
        // 必须从 SharedPreferences 读取持久化状态，若盘中保活已开启则立刻合规 startForeground 恢复盯盘，绝不自杀！
        if (intent == null) {
            boolean shouldResumeWatch = readPersistedWatchMode();
            if (shouldResumeWatch) {
                watchModeActive = true;
                releaseWakeLock();
                Notification resumedNotif = buildLiveNotification(
                    this,
                    "",
                    "芝麻已自动恢复盘中盯盘",
                    "盯盘中",
                    "端侧保活已重启 · 持续监控均线与 P0 重大宏观",
                    100,
                    true
                );
                isServiceRunning = true;
                startOrUpdateForeground(resumedNotif);
                return START_STICKY;
            }
            stopCleanly();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        String sessionId = nonEmpty(intent.getStringExtra(EXTRA_SESSION_ID), "");
        String title = nonEmpty(intent.getStringExtra(EXTRA_TITLE), "芝麻正在思考");
        String shortText = clampShortText(nonEmpty(intent.getStringExtra(EXTRA_SHORT_TEXT), "处理中"));
        String detail = nonEmpty(intent.getStringExtra(EXTRA_DETAIL), "正在分析持仓与执行任务...");
        int progress = Math.max(0, Math.min(100, intent.getIntExtra(EXTRA_PROGRESS, 20)));
        boolean indeterminate = intent.getBooleanExtra(EXTRA_INDETERMINATE, false);

        if (ACTION_STOP_WATCH.equals(action)) {
            persistWatchMode(false);
            stopCleanly();
            return START_NOT_STICKY;
        }

        if (ACTION_START_WATCH.equals(action)) {
            persistWatchMode(true);
            // 盘中常驻盯盘保活：不持长 WakeLock 省电，依靠前台服务 + Android 16 流体云胶囊 + START_STICKY 维持存活
            releaseWakeLock();
            Notification watchNotif = buildLiveNotification(
                this,
                sessionId,
                nonEmpty(title, "芝麻正在盘中实时盯盘"),
                nonEmpty(shortText, "盯盘中"),
                nonEmpty(detail, "端侧监控均线、箱体与 P0 重大宏观"),
                100,
                true
            );
            isServiceRunning = true;
            startOrUpdateForeground(watchNotif);
            return START_STICKY;
        }

        if (ACTION_CANCEL.equals(action)) {
            if (!watchModeActive) {
                stopCleanly();
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_COMPLETE.equals(action)) {
            boolean isBackground = intent.getBooleanExtra(EXTRA_IS_BACKGROUND, false);
            if (!watchModeActive) {
                stopCleanly();
            } else {
                releaseWakeLock();
            }
            if (isBackground) {
                Notification doneNotif = buildCompletedNotification(this, sessionId, title, detail);
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(DONE_NOTIFICATION_ID, doneNotif);
                }
            }
            return watchModeActive ? START_STICKY : START_NOT_STICKY;
        }

        // ACTION_START 或 ACTION_UPDATE
        acquireBoundedWakeLock();
        Notification liveNotif = buildLiveNotification(
            this,
            sessionId,
            title,
            shortText,
            detail,
            progress,
            indeterminate
        );

        isServiceRunning = true;
        startOrUpdateForeground(liveNotif);
        return watchModeActive ? START_STICKY : START_NOT_STICKY;
    }

    private void startOrUpdateForeground(Notification notif) {
        if (!foregroundStarted) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(
                        LIVE_NOTIFICATION_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    );
                } else {
                    startForeground(LIVE_NOTIFICATION_ID, notif);
                }
                foregroundStarted = true;
            } catch (Throwable ignored) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(LIVE_NOTIFICATION_ID, notif);
                }
            }
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(LIVE_NOTIFICATION_ID, notif);
            }
        }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // 划掉任务时若用户开启了盘中保活，触发 WorkManager 兜底调度（尊重 Android/ColorOS 系统物理边界）
        if (watchModeActive || SesameWatchdogWorker.isEnabled(this)) {
            SesameWatchdogWorker.scheduleImmediateRecovery(this);
        }
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // Android 15/16 dataSync 前台服务 6 小时配额到达时优雅退场，交由 WorkManager 接力
        persistWatchMode(false);
        SesameWatchdogWorker.scheduleImmediateRecovery(this);
        stopCleanly();
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        isServiceRunning = false;
        foregroundStarted = false;
        super.onDestroy();
    }

    private void stopCleanly() {
        releaseWakeLock();
        isServiceRunning = false;
        try {
            if (foregroundStarted) {
                if (Build.VERSION.SDK_INT >= 24) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                } else {
                    stopForeground(true);
                }
                foregroundStarted = false;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(LIVE_NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {
        }
        stopSelf();
    }

    private void acquireBoundedWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "yangji:sesame_task");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                // 最长持有 3 分钟自动释放，杜绝异常泄漏耗电
                wakeLock.acquire(180_000L);
            }
        } catch (Throwable ignored) {
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Throwable ignored) {
        }
    }

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        // 实时进度胶囊渠道：IMPORTANCE_HIGH 保证流体云/Live Update 提升资格，静默刷新不反复震动响铃
        if (nm.getNotificationChannel(CHANNEL_LIVE_ID) == null) {
            NotificationChannel live = new NotificationChannel(
                CHANNEL_LIVE_ID,
                "芝麻实时任务（流体云）",
                NotificationManager.IMPORTANCE_HIGH
            );
            live.setDescription("芝麻在后台分析持仓与执行任务时的实时胶囊进度");
            live.setSound(null, null);
            live.enableVibration(false);
            live.setShowBadge(false);
            nm.createNotificationChannel(live);
        }

        // 任务完成提醒渠道：后台完成后轻响提醒用户点开查看结果
        if (nm.getNotificationChannel(CHANNEL_DONE_ID) == null) {
            NotificationChannel done = new NotificationChannel(
                CHANNEL_DONE_ID,
                "芝麻任务完成提醒",
                NotificationManager.IMPORTANCE_HIGH
            );
            done.setDescription("芝麻后台任务完成后提醒点击查看结果");
            done.setShowBadge(true);
            nm.createNotificationChannel(done);
        }
    }

    private static PendingIntent buildOpenSessionIntent(Context ctx, String sessionId, int requestCode) {
        Intent launch = new Intent(ctx, SesameFundActivity.class);
        launch.setAction(Intent.ACTION_MAIN);
        launch.addCategory(Intent.CATEGORY_LAUNCHER);
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        launch.putExtra(EXTRA_OPEN_SESAME, true);
        if (sessionId != null && !sessionId.isEmpty()) {
            launch.putExtra(EXTRA_SESSION_ID, sessionId);
        }
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(ctx, requestCode, launch, piFlags);
    }

    /**
     * 构造严格合标的 Android 16 Promoted Ongoing Live Update 通知（ColorOS 16 自动映射为流体云胶囊）
     */
    public static Notification buildLiveNotification(
        Context ctx,
        String sessionId,
        String title,
        String shortText,
        String detail,
        int progress,
        boolean indeterminate
    ) {
        ensureChannels(ctx);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(ctx, CHANNEL_LIVE_ID)
            : new Notification.Builder(ctx);

        builder
            .setSmallIcon(R.drawable.ic_stat_sesame)
            .setContentTitle(title)
            .setContentText(detail)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(buildOpenSessionIntent(ctx, sessionId, 5101));

        if (Build.VERSION.SDK_INT >= 31) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }

        if (Build.VERSION.SDK_INT >= 36) {
            // Android 16 官方 Live Updates 硬性合规配置（零 RemoteViews、无 colorized、有 title、ongoing + promoted extra）
            builder.setShortCriticalText(clampShortText(shortText));

            Bundle extras = new Bundle();
            extras.putBoolean("android.requestPromotedOngoing", true);
            builder.addExtras(extras);
            invokeRequestPromotedOngoingIfPresent(builder);

            Notification.ProgressStyle style = new Notification.ProgressStyle()
                .addProgressSegment(new Notification.ProgressStyle.Segment(34).setColor(Color.parseColor("#0A84FF")))
                .addProgressSegment(new Notification.ProgressStyle.Segment(33).setColor(Color.parseColor("#6366F1")))
                .addProgressSegment(new Notification.ProgressStyle.Segment(33).setColor(Color.parseColor("#14B8A6")))
                .setProgress(Math.max(0, Math.min(100, progress)))
                .setProgressIndeterminate(indeterminate)
                .setStyledByProgress(true);
            builder.setStyle(style);
        } else {
            builder.setProgress(100, Math.max(0, Math.min(100, progress)), indeterminate);
        }

        Notification notif = builder.build();
        if (Build.VERSION.SDK_INT >= 36) {
            try {
                lastHasPromotableCharacteristics = notif.hasPromotableCharacteristics();
            } catch (Throwable ignored) {
                lastHasPromotableCharacteristics = false;
            }
        }
        return notif;
    }

    public static Notification buildCompletedNotification(
        Context ctx,
        String sessionId,
        String title,
        String summary
    ) {
        ensureChannels(ctx);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(ctx, CHANNEL_DONE_ID)
            : new Notification.Builder(ctx);

        builder
            .setSmallIcon(R.drawable.ic_stat_sesame)
            .setContentTitle(nonEmpty(title, "芝麻已完成任务"))
            .setContentText(nonEmpty(summary, "点击查看最新分析与执行结果"))
            .setStyle(new Notification.BigTextStyle().bigText(nonEmpty(summary, "点击查看最新分析与执行结果")))
            .setAutoCancel(true)
            .setOngoing(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(buildOpenSessionIntent(ctx, sessionId, 5102));

        if (Build.VERSION.SDK_INT >= 36) {
            builder.setShortCriticalText("已完成");
        }
        return builder.build();
    }

    private static void invokeRequestPromotedOngoingIfPresent(Notification.Builder builder) {
        try {
            Method m = Notification.Builder.class.getMethod("setRequestPromotedOngoing", boolean.class);
            m.invoke(builder, true);
        } catch (Throwable ignored) {
            // API 36 QPR0 使用 android.requestPromotedOngoing extra 即可生效
        }
    }

    private static String nonEmpty(String s, String fallback) {
        if (s == null) return fallback;
        String trimmed = s.trim();
        return trimmed.isEmpty() ? fallback : trimmed;
    }

    private static String clampShortText(String s) {
        String clean = nonEmpty(s, "处理中");
        return clean.length() > 7 ? clean.substring(0, 7) : clean;
    }
}
