package com.shuonan.yangji;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * SesameWatchdogWorker — 纯端侧 WorkManager 周期兜底巡检引擎（v5.4.0）
 * - 遵循 Android 16 系统最小周期限制（15 分钟），在退后台/熄屏维护窗口内执行原生轻量 P0 重大宏观快讯轮询
 * - 与 JS 侧 intelPipelineEngine.js 严格对齐 P0 规则与小作文/预告强排除规则，命中新 P0 事件即直接弹出高优本地通知
 * - 零云端中继依赖，全链路本机直连一手财经电报并本地去重
 */
public class SesameWatchdogWorker extends Worker {
    public static final String UNIQUE_PERIODIC_NAME = "sesame_watchdog_periodic_v1";
    public static final String UNIQUE_RECOVERY_NAME = "sesame_watchdog_recovery_v1";
    private static final String PREFS_NAME = "sesame_watchdog_prefs";
    private static final String KEY_ENABLED = "watchdog_enabled";
    private static final String KEY_LAST_BEAT = "watchdog_last_beat_ms";
    private static final String KEY_LAST_P0_COUNT = "watchdog_last_p0_count";
    private static final String KEY_SEEN_IDS = "watchdog_seen_p0_ids";
    private static final int P0_NOTIFICATION_BASE_ID = 52000;

    private static final String EM_FASTNEWS_URL =
        "https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=12";

    private static final Pattern STRONG_EXCLUDE_RE = Pattern.compile(
        "(机构观点|分析师预计|市场猜测|早盘前瞻|日历预告|本周关注|明日将|今晚将|本周将|下周将|即将公布|即将召开|问卷调查|调查显示|小作文|传闻|网传|大V|预计.*维持|预测.*录得|是否会|会不会|或将.*加息|或将.*降息|或将.*降准)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern P0_MACRO_RE = Pattern.compile(
        "((美联储|FOMC|鲍威尔).{0,24}(加息|降息|利率决议|维持利率|基准利率|点阵图|缩表))|"
            + "((美国|美).{0,12}(CPI|核心CPI|PCE|非农就业|非农数据).{0,20}(超预期|低于预期|高于预期|公布|同比|环比|飙升|大降|爆表))|"
            + "((中国央行|人民银行|央行).{0,20}(降准|降息|下调.*利率|LPR|MLF|存款准备金率))|"
            + "(中央政治局会议|国务院常务会议|国常会|一揽子增量政策|超长期特别国债)",
        Pattern.CASE_INSENSITIVE
    );

    public SesameWatchdogWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int notified = 0;

        try {
            String json = fetchFastNewsJson();
            if (json != null && !json.isEmpty()) {
                notified = scanAndNotifyP0Macro(ctx, prefs, json);
            }
        } catch (Throwable ignored) {
            // 弱网/断网静默跳过，等待下一轮周期窗口重试
        }

        prefs.edit()
            .putLong(KEY_LAST_BEAT, System.currentTimeMillis())
            .putInt(KEY_LAST_P0_COUNT, notified)
            .apply();
        return Result.success();
    }

    private String fetchFastNewsJson() throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(EM_FASTNEWS_URL + "&req_trace=" + System.currentTimeMillis());
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(7000);
            conn.setReadTimeout(7000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 16) YangjiAssistant/5.4.0");
            if (conn.getResponseCode() != 200) return "";

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
            }
            return sb.toString();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private int scanAndNotifyP0Macro(Context ctx, SharedPreferences prefs, String rawJson) {
        int pushedCount = 0;
        try {
            JSONObject root = new JSONObject(rawJson);
            JSONObject data = root.optJSONObject("data");
            if (data == null) return 0;
            JSONArray list = data.optJSONArray("fastNewsList");
            if (list == null || list.length() == 0) return 0;

            String seenRaw = prefs.getString(KEY_SEEN_IDS, "");
            Set<String> seenSet = new LinkedHashSet<>();
            if (!seenRaw.isEmpty()) {
                seenSet.addAll(Arrays.asList(seenRaw.split(",")));
            }

            boolean canNotify = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);

            for (int i = 0; i < list.length() && pushedCount < 2; i++) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                String code = item.optString("code", "").trim();
                String title = item.optString("title", "").replaceAll("<[^>]+>", "").trim();
                String summary = item.optString("summary", "").replaceAll("<[^>]+>", "").trim();
                if (title.isEmpty() && summary.isEmpty()) continue;
                String eventId = code.isEmpty() ? String.valueOf(title.hashCode()) : code;
                if (seenSet.contains(eventId)) continue;

                String checkTitle = title.isEmpty() ? summary : title;
                String combined = checkTitle + " " + summary;
                if (STRONG_EXCLUDE_RE.matcher(checkTitle).find()
                    || checkTitle.endsWith("?")
                    || checkTitle.endsWith("？")
                    || STRONG_EXCLUDE_RE.matcher(combined).find()) {
                    continue;
                }
                if (!P0_MACRO_RE.matcher(combined).find()) {
                    continue;
                }

                seenSet.add(eventId);
                if (canNotify && nm != null) {
                    Notification notif = SesameTaskForegroundService.buildCompletedNotification(
                        ctx,
                        "",
                        "P0 重大宏观快讯",
                        checkTitle
                    );
                    nm.notify(P0_NOTIFICATION_BASE_ID + (Math.abs(eventId.hashCode()) % 500), notif);
                    pushedCount++;
                }
            }

            // 仅保留最近 60 条已推送 ID，防 SharedPreferences 膨胀
            StringBuilder nextSeen = new StringBuilder();
            int skip = Math.max(0, seenSet.size() - 60);
            int idx = 0;
            for (String id : seenSet) {
                if (idx++ < skip) continue;
                if (nextSeen.length() > 0) nextSeen.append(',');
                nextSeen.append(id);
            }
            prefs.edit().putString(KEY_SEEN_IDS, nextSeen.toString()).apply();
        } catch (Throwable ignored) {
        }
        return pushedCount;
    }

    public static void schedulePeriodic(Context ctx, boolean enabled, int intervalMinutes) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();

        WorkManager wm = WorkManager.getInstance(ctx.getApplicationContext());
        if (!enabled) {
            wm.cancelUniqueWork(UNIQUE_PERIODIC_NAME);
            return;
        }

        long minutes = Math.max(15L, intervalMinutes);
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(
            SesameWatchdogWorker.class,
            minutes,
            TimeUnit.MINUTES
        )
            .setConstraints(constraints)
            .build();
        wm.enqueueUniquePeriodicWork(
            UNIQUE_PERIODIC_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            req
        );
    }

    public static void scheduleImmediateRecovery(Context ctx) {
        try {
            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SesameWatchdogWorker.class)
                .setInitialDelay(15, TimeUnit.SECONDS)
                .build();
            WorkManager.getInstance(ctx.getApplicationContext())
                .enqueueUniqueWork(UNIQUE_RECOVERY_NAME, ExistingWorkPolicy.REPLACE, req);
        } catch (Throwable ignored) {
        }
    }

    public static boolean isEnabled(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_ENABLED, false);
    }

    public static long getLastHeartbeatMs(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(KEY_LAST_BEAT, 0L);
    }
}
