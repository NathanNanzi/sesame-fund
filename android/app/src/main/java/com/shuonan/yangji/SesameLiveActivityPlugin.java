package com.shuonan.yangji;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * SesameLiveActivityPlugin — Capacitor 原生桥接插件
 * 负责驱动 SesameTaskForegroundService（Android 16 Live Updates / OPPO ColorOS 流体云胶囊）、
 * 实时能力自检、跳转系统流体云授权开关、一键挂后台进胶囊、以及点击胶囊回跳指定会话。
 */
@CapacitorPlugin(name = "SesameLiveActivity")
public class SesameLiveActivityPlugin extends Plugin {
    private static volatile SesameLiveActivityPlugin activeInstance;
    private static volatile String pendingSessionId = "";
    private static volatile boolean pendingOpenSesame = false;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        Activity act = getActivity();
        if (act != null && act.getIntent() != null) {
            handleLaunchIntent(act.getIntent());
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void handleLaunchIntent(Intent intent) {
        if (intent == null) return;
        boolean open = intent.getBooleanExtra(SesameTaskForegroundService.EXTRA_OPEN_SESAME, false);
        String sid = intent.getStringExtra(SesameTaskForegroundService.EXTRA_SESSION_ID);
        if (!open && (sid == null || sid.isEmpty())) return;

        pendingOpenSesame = true;
        pendingSessionId = sid != null ? sid : "";

        // 消费后清掉 extras，防止旋转或重建重复触发
        intent.removeExtra(SesameTaskForegroundService.EXTRA_OPEN_SESAME);
        intent.removeExtra(SesameTaskForegroundService.EXTRA_SESSION_ID);

        SesameLiveActivityPlugin inst = activeInstance;
        if (inst != null) {
            JSObject payload = new JSObject();
            payload.put("openSesame", true);
            payload.put("sessionId", pendingSessionId);
            inst.notifyListeners("sesameLiveTap", payload, true);
        }
    }

    @PluginMethod
    public void getCapability(PluginCall call) {
        Context ctx = getContext();
        int sdk = Build.VERSION.SDK_INT;
        boolean notifEnabled = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        boolean canPostPromoted = false;
        if (sdk >= 36) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                try {
                    canPostPromoted = nm.canPostPromotedNotifications();
                } catch (Throwable ignored) {
                    canPostPromoted = false;
                }
            }
        }
        boolean ignoringBattery = false;
        if (sdk >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                try {
                    ignoringBattery = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
                } catch (Throwable ignored) {
                    ignoringBattery = false;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("sdkInt", sdk);
        ret.put("supported", sdk >= 36);
        ret.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        ret.put("notificationEnabled", notifEnabled);
        ret.put("canPostPromoted", canPostPromoted);
        ret.put("hasPromotableCharacteristics", SesameTaskForegroundService.getLastHasPromotableCharacteristics());
        ret.put("isRunning", SesameTaskForegroundService.isRunning());
        ret.put("watchModeActive", SesameTaskForegroundService.isWatchModeActive());
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        ret.put("watchdogScheduled", SesameWatchdogWorker.isEnabled(ctx));
        ret.put("watchdogLastHeartbeatMs", SesameWatchdogWorker.getLastHeartbeatMs(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void openPromotionSettings(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= 36) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Throwable err) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                fallback.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Throwable ignored) {
                JSObject ret = new JSObject();
                ret.put("opened", false);
                call.resolve(ret);
            }
        }
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Throwable err) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Throwable ignored) {
                JSObject ret = new JSObject();
                ret.put("opened", false);
                call.resolve(ret);
            }
        }
    }

    @PluginMethod
    public void startWatchMode(PluginCall call) {
        dispatchServiceAction(SesameTaskForegroundService.ACTION_START_WATCH, call, true);
    }

    @PluginMethod
    public void stopWatchMode(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, SesameTaskForegroundService.class);
        intent.setAction(SesameTaskForegroundService.ACTION_STOP_WATCH);
        try {
            ctx.startService(intent);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncWatchdog(PluginCall call) {
        Context ctx = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        boolean intelEnabled = Boolean.TRUE.equals(call.getBoolean("intelEnabled", enabled));
        int dailyChatLimit = call.getInt("dailyChatLimit", enabled ? 6 : 0);
        int intelSubQuota = call.getInt("intelSubQuota", -1);
        int minIntervalMinutes = call.getInt("minIntervalMinutes", 35);
        boolean quietHoursEnabled = Boolean.TRUE.equals(call.getBoolean("quietHoursEnabled", true));
        String quietHoursStart = call.getString("quietHoursStart", "22:30");
        String quietHoursEnd = call.getString("quietHoursEnd", "08:00");
        String quotaDate = call.getString("quotaDate", "");
        int usedToday = call.getInt("usedToday", 0);
        int intelUsedToday = call.getInt("intelUsedToday", 0);
        Long lastDeliveredTsObj = call.getLong("lastDeliveredTs", 0L);
        long lastDeliveredTs = lastDeliveredTsObj != null ? lastDeliveredTsObj : 0L;
        int interval = call.getInt("intervalMinutes", 15);
        try {
            SesameWatchdogWorker.syncPolicyAndQuota(
                ctx,
                enabled,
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
                interval
            );
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("enabled", SesameWatchdogWorker.isEnabled(ctx));
            call.resolve(ret);
        } catch (Throwable err) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void consumeWatchdogQuotaDelta(PluginCall call) {
        Context ctx = getContext();
        try {
            org.json.JSONObject delta = SesameWatchdogWorker.consumeNativeQuotaDelta(ctx);
            JSObject ret = new JSObject();
            ret.put("quotaDate", delta.optString("quotaDate", ""));
            ret.put("usedDelta", delta.optInt("usedDelta", 0));
            ret.put("intelUsedDelta", delta.optInt("intelUsedDelta", 0));
            ret.put("lastDeliveredTs", delta.optLong("lastDeliveredTs", 0L));
            call.resolve(ret);
        } catch (Throwable err) {
            JSObject ret = new JSObject();
            ret.put("quotaDate", "");
            ret.put("usedDelta", 0);
            ret.put("intelUsedDelta", 0);
            ret.put("lastDeliveredTs", 0L);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void startTask(PluginCall call) {
        dispatchServiceAction(SesameTaskForegroundService.ACTION_START, call, true);
    }

    @PluginMethod
    public void updateTask(PluginCall call) {
        dispatchServiceAction(SesameTaskForegroundService.ACTION_UPDATE, call, false);
    }

    @PluginMethod
    public void completeTask(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, SesameTaskForegroundService.class);
        intent.setAction(SesameTaskForegroundService.ACTION_COMPLETE);
        intent.putExtra(SesameTaskForegroundService.EXTRA_SESSION_ID, call.getString("sessionId", ""));
        intent.putExtra(SesameTaskForegroundService.EXTRA_TITLE, call.getString("title", "芝麻已完成任务"));
        intent.putExtra(SesameTaskForegroundService.EXTRA_DETAIL, call.getString("summary", "点击返回查看最新结果"));
        intent.putExtra(SesameTaskForegroundService.EXTRA_IS_BACKGROUND, Boolean.TRUE.equals(call.getBoolean("isBackground", false)));
        try {
            ctx.startService(intent);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelTask(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, SesameTaskForegroundService.class);
        intent.setAction(SesameTaskForegroundService.ACTION_CANCEL);
        try {
            ctx.startService(intent);
        } catch (Throwable ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void moveTaskToBack(PluginCall call) {
        Activity act = getActivity();
        boolean moved = false;
        if (act != null) {
            moved = act.moveTaskToBack(true);
        }
        JSObject ret = new JSObject();
        ret.put("moved", moved);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingLaunch(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("openSesame", pendingOpenSesame);
        ret.put("sessionId", pendingSessionId);
        pendingOpenSesame = false;
        pendingSessionId = "";
        call.resolve(ret);
    }

    private void dispatchServiceAction(String action, PluginCall call, boolean preferForegroundStart) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, SesameTaskForegroundService.class);
        intent.setAction(action);
        intent.putExtra(SesameTaskForegroundService.EXTRA_SESSION_ID, call.getString("sessionId", ""));
        intent.putExtra(SesameTaskForegroundService.EXTRA_TITLE, call.getString("title", "芝麻正在工作"));
        intent.putExtra(SesameTaskForegroundService.EXTRA_SHORT_TEXT, call.getString("shortText", "处理中"));
        intent.putExtra(SesameTaskForegroundService.EXTRA_DETAIL, call.getString("detail", "正在分析持仓与行情"));
        intent.putExtra(SesameTaskForegroundService.EXTRA_PROGRESS, call.getInt("progress", 25));
        intent.putExtra(SesameTaskForegroundService.EXTRA_INDETERMINATE, Boolean.TRUE.equals(call.getBoolean("indeterminate", false)));

        boolean started = false;
        try {
            if (preferForegroundStart && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
            started = true;
        } catch (Throwable err) {
            try {
                ctx.startService(intent);
                started = true;
            } catch (Throwable ignored) {
            }
        }

        JSObject ret = new JSObject();
        ret.put("ok", started);
        ret.put("hasPromotableCharacteristics", SesameTaskForegroundService.getLastHasPromotableCharacteristics());
        call.resolve(ret);
    }
}
