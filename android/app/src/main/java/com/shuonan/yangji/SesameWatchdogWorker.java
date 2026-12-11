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
import java.util.Calendar;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * SesameWatchdogWorker — 纯端侧 WorkManager 周期兜底巡检引擎（v5.7.2 硬上限加固）
 * - 遵循 Android 16 系统最小周期限制（15 分钟），在退后台/熄屏维护窗口内执行原生轻量 P0 重大宏观快讯轮询
 * - 与 JS 侧 useProactiveStore / intelPipelineEngine.js 严格共享同一把硬上限总闸：
 *   1) 总开关与每日上限（dailyChatLimit <= 0 立即静默）
 *   2) 每日总计数与一手新闻 ≤25% 子配额双硬封顶，跨午夜（UTC+8）自动归零，并向 JS 回传增量 delta
 *   3) 夜间免打扰铁闸（默认 22:30–08:00，支持跨午夜与自定义时段）
 *   4) 最小冷却间隔与单次最多 1 条限制
 *   5) 同步 JS 侧投行/券商/外媒/消息人士发言体、假设句与谣言预告过滤，要求已落地官方事实动词
 */
public class SesameWatchdogWorker extends Worker {
    public static final String UNIQUE_PERIODIC_NAME = "sesame_watchdog_periodic_v1";
    public static final String UNIQUE_RECOVERY_NAME = "sesame_watchdog_recovery_v1";
    private static final String PREFS_NAME = "sesame_watchdog_prefs";
    private static final String KEY_ENABLED = "watchdog_enabled";
    private static final String KEY_INTEL_ENABLED = "watchdog_intel_enabled";
    private static final String KEY_DAILY_CHAT_LIMIT = "watchdog_daily_chat_limit";
    private static final String KEY_INTEL_SUB_QUOTA = "watchdog_intel_sub_quota";
    private static final String KEY_MIN_INTERVAL_MIN = "watchdog_min_interval_minutes";
    private static final String KEY_QUIET_ENABLED = "watchdog_quiet_enabled";
    private static final String KEY_QUIET_START = "watchdog_quiet_start";
    private static final String KEY_QUIET_END = "watchdog_quiet_end";
    private static final String KEY_QUOTA_DATE = "watchdog_quota_date";
    private static final String KEY_QUOTA_USED_TODAY = "watchdog_quota_used_today";
    private static final String KEY_INTEL_USED_TODAY = "watchdog_intel_used_today";
    private static final String KEY_NATIVE_USED_DELTA = "watchdog_native_used_delta";
    private static final String KEY_NATIVE_INTEL_DELTA = "watchdog_native_intel_delta";
    private static final String KEY_LAST_DELIVERED_TS = "watchdog_last_delivered_ts";
    private static final String KEY_LAST_BEAT = "watchdog_last_beat_ms";
    private static final String KEY_LAST_P0_COUNT = "watchdog_last_p0_count";
    private static final String KEY_SEEN_IDS = "watchdog_seen_p0_ids";
    private static final int P0_NOTIFICATION_BASE_ID = 52000;
    private static final TimeZone CN_TZ = TimeZone.getTimeZone("GMT+08:00");

    private static final String EM_FASTNEWS_URL =
        "https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=12";

    private static final Pattern STRONG_EXCLUDE_RE = Pattern.compile(
        "(机构观点|分析师预计|市场猜测|早盘前瞻|日历预告|本周关注|明日将|今晚将|本周将|下周将|下周.{0,6}(?:降息|加息|降准|公布|召开)|即将公布|即将召开|问卷调查|调查显示|小作文|传闻|网传|谣言|辟谣|假消息|大V|微博.*称|预计.*维持|预测.*录得|是否会|会不会|能否.*召开|或将.*加息|或将.*降息|或将.*降准)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern COMMENTARY_SPEAKER_RE = Pattern.compile(
        "(?:(?:美银|美国银行|富国银行|花旗银行?|高盛|摩根大通|摩根士丹利|大摩|小摩|瑞银|德银|德意志银行|野村|巴克莱|汇丰|渣打|法兴|法巴|瑞穗|贝莱德|桥水|富达|先锋领航|中金|中信建投|中信|华泰|国泰君安|海通|广发|招商|兴业|天风|东吴|方正|国盛|民生|平安|银河|申万宏源|东方财富|光大|国信|长江|华创|浙商|安信|国投|国金|东兴|开源|华福|财通|西部|东北|华西|华安|中原|信达|中泰|中银|华鑫|国海|东海|国元|西南|财信|首创|万联|[\\u4e00-\\u9fa5]{1,8}(?:证券|期货|资管|投行|私募|基金公司|研究院|研究所)|[\\u4e00-\\u9fa5]{1,5}(?<!人民|中央|日本|英格兰|储备)银行|投行|券商|策略师|分析师|经济学家|首席|研究员|交易员|基金经理|业内人士|市场人士|专家|学者|评论员|机构)(?:策略师|分析师|经济学家|首席(?:经济学家|策略师)?|研报|研究|团队|宏观|固收)?|据?(?:外媒|美媒|英媒|日媒|韩媒|港媒|台媒|媒体|路透社?|彭博社?|华尔街日报|金融时报|知情人士|消息人士|相关人士|匿名人士|匿名官员|接近[\\u4e00-\\u9fa5]{1,6}人士))\\s*(?:[：:]|称|表示|认为|预计|预测|建议|指出|警告|展望|点评|快评|观点|研报|报告|押注|预期|强调|重申|透露|报道|援引|披露|获悉|消息)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern TITLE_HYPOTHETICAL_RE = Pattern.compile(
        "(?:等到|一旦|如果|假如|若是|才算|才是.*时机|将是.*时机|买入.*时机|抄底.*时机|恐慌性转向|市场押注|定价.*(?:降息|加息)|概率.*(?:升至|降至|达到)|料将|有望|落地在即|方案已起草|正在起草|计划起草|拟起草|考虑.*(?:加征|降息|加息|降准)|可能.*(?:加息|降息|降准|转向)|或将.*(?:加息|降息|降准|转向)|应该.*(?:加息|降息)|建议.*(?:买入|加仓|配置|逢低)|前瞻|预览|看点|怎么看|如何影响)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern REALIZED_FACT_RE = Pattern.compile(
        "(?:宣布|决定|公布|正式|落地|实施|维持.*(?:不变|利率)|下调|上调|加息\\s*\\d|降息\\s*\\d|降准\\s*\\d|录得|同比|环比|超预期|低于预期|高于预期|召开|部署|出台|印发|加征.*关税|触发熔断|宣布倒闭|申请破产|意外爆冷|意外飙升)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern P0_MACRO_RE = Pattern.compile(
        "((美联储|FOMC|联邦公开市场委员会|鲍威尔).{0,24}(加息|降息|利率决议|维持.{0,8}利率|基准利率|点阵图|缩表|量化紧缩|货币政策))|"
            + "((美国|美).{0,12}(CPI|核心CPI|PCE|核心PCE|非农就业|非农数据|失业率|GDP).{0,20}(超预期|低于预期|高于预期|公布|同比|环比|意外|飙升|大降|爆表))|"
            + "((中国央行|人民银行|央行).{0,20}(降准|降息|下调.*利率|上调.*利率|LPR|MLF|逆回购利率|存款准备金率|互换便利|创设.*工具))|"
            + "(中央政治局会议|国务院常务会议|国常会|中央经济工作会议|财政部.*发布会|证监会.*重大|一揽子增量政策|超长期特别国债|平准基金)|"
            + "(美国.*对华.*加征.*关税|全面关税|贸易战升级|主权债务违约|银行倒闭|熔断|紧急降息|紧急加息|日本央行.*加息|欧洲央行.*(加息|降息|利率决议))",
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
        long nowMs = System.currentTimeMillis();
        int notified = 0;

        if (canDeliverNativeP0Now(prefs, nowMs)) {
            try {
                String json = fetchFastNewsJson();
                if (json != null && !json.isEmpty()) {
                    notified = scanAndNotifyP0Macro(ctx, prefs, json, nowMs);
                }
            } catch (Throwable ignored) {
                // 弱网/断网静默跳过，等待下一轮周期窗口重试
            }
        }

        prefs.edit()
            .putLong(KEY_LAST_BEAT, nowMs)
            .putInt(KEY_LAST_P0_COUNT, notified)
            .apply();
        return Result.success();
    }

    static String todayKeyCn(long nowMs) {
        Calendar cal = Calendar.getInstance(CN_TZ);
        cal.setTimeInMillis(nowMs);
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    static int parseHHMM(String str, int fallbackMinutes) {
        if (str == null) return fallbackMinutes;
        String[] parts = str.trim().split(":");
        if (parts.length != 2) return fallbackMinutes;
        try {
            int hh = Math.max(0, Math.min(23, Integer.parseInt(parts[0])));
            int mm = Math.max(0, Math.min(59, Integer.parseInt(parts[1])));
            return hh * 60 + mm;
        } catch (Throwable ignored) {
            return fallbackMinutes;
        }
    }

    static boolean isWithinQuietHoursCn(long nowMs, boolean enabled, String startStr, String endStr) {
        if (!enabled) return false;
        int startMin = parseHHMM(startStr, 22 * 60 + 30);
        int endMin = parseHHMM(endStr, 8 * 60);
        if (startMin == endMin) return false;

        Calendar cal = Calendar.getInstance(CN_TZ);
        cal.setTimeInMillis(nowMs);
        int curMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        if (startMin > endMin) {
            return curMin >= startMin || curMin < endMin;
        }
        return curMin >= startMin && curMin < endMin;
    }

    static boolean canDeliverNativeP0Now(SharedPreferences prefs, long nowMs) {
        if (prefs == null) return false;
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
        boolean intelEnabled = prefs.getBoolean(KEY_INTEL_ENABLED, enabled);
        int dailyLimit = prefs.getInt(KEY_DAILY_CHAT_LIMIT, 6);
        int intelSubQuota = prefs.getInt(KEY_INTEL_SUB_QUOTA, deriveIntelSubQuota(dailyLimit));
        if (!enabled || !intelEnabled || dailyLimit <= 0 || intelSubQuota <= 0) {
            return false;
        }

        boolean quietEnabled = prefs.getBoolean(KEY_QUIET_ENABLED, true);
        String quietStart = prefs.getString(KEY_QUIET_START, "22:30");
        String quietEnd = prefs.getString(KEY_QUIET_END, "08:00");
        if (isWithinQuietHoursCn(nowMs, quietEnabled, quietStart, quietEnd)) {
            return false;
        }

        String today = todayKeyCn(nowMs);
        String storedDate = prefs.getString(KEY_QUOTA_DATE, "");
        int usedToday = today.equals(storedDate) ? Math.max(0, prefs.getInt(KEY_QUOTA_USED_TODAY, 0)) : 0;
        int intelUsedToday = today.equals(storedDate) ? Math.max(0, prefs.getInt(KEY_INTEL_USED_TODAY, 0)) : 0;
        if (usedToday >= dailyLimit || intelUsedToday >= intelSubQuota) {
            return false;
        }

        int minIntervalMin = Math.max(0, prefs.getInt(KEY_MIN_INTERVAL_MIN, 35));
        long lastDeliveredTs = prefs.getLong(KEY_LAST_DELIVERED_TS, 0L);
        if (lastDeliveredTs > 0L && minIntervalMin > 0) {
            long minGapMs = minIntervalMin * 60_000L;
            if (nowMs - lastDeliveredTs < minGapMs) {
                return false;
            }
        }
        return true;
    }

    static int deriveIntelSubQuota(int dailyLimit) {
        int clamped = Math.min(100, Math.max(0, dailyLimit));
        if (clamped <= 0) return 0;
        if (clamped <= 3) return 1;
        return Math.max(1, Math.min((int) Math.floor(clamped * 0.25), clamped - 1));
    }

    static boolean isRealOfficialP0(String title, String summary) {
        String cleanTitle = title == null ? "" : title.trim();
        String cleanSummary = summary == null ? "" : summary.trim();
        if (cleanTitle.isEmpty() && cleanSummary.isEmpty()) return false;

        if (!cleanTitle.isEmpty()) {
            if (STRONG_EXCLUDE_RE.matcher(cleanTitle).find()
                || COMMENTARY_SPEAKER_RE.matcher(cleanTitle).find()
                || TITLE_HYPOTHETICAL_RE.matcher(cleanTitle).find()
                || cleanTitle.endsWith("?")
                || cleanTitle.endsWith("？")) {
                return false;
            }
        }

        if (STRONG_EXCLUDE_RE.matcher(cleanSummary).find()) {
            return false;
        }

        StringBuilder factualSummary = new StringBuilder();
        if (!cleanSummary.isEmpty()) {
            String[] segs = cleanSummary.split("[。！？!?\\n；;]+");
            for (String seg : segs) {
                String trimmed = seg.trim();
                if (trimmed.isEmpty()) continue;
                if (COMMENTARY_SPEAKER_RE.matcher(trimmed).find()
                    || STRONG_EXCLUDE_RE.matcher(trimmed).find()
                    || TITLE_HYPOTHETICAL_RE.matcher(trimmed).find()) {
                    continue;
                }
                if (factualSummary.length() > 0) factualSummary.append(' ');
                factualSummary.append(trimmed);
            }
        }

        String factualText = (cleanTitle + " " + factualSummary).trim();
        if (factualText.isEmpty()) return false;
        if (!REALIZED_FACT_RE.matcher(factualText).find()) return false;
        return P0_MACRO_RE.matcher(factualText).find();
    }

    private String fetchFastNewsJson() throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(EM_FASTNEWS_URL + "&req_trace=" + System.currentTimeMillis());
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(7000);
            conn.setReadTimeout(7000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 16) SesameFund/5.7");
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

    private int scanAndNotifyP0Macro(Context ctx, SharedPreferences prefs, String rawJson, long nowMs) {
        int pushedCount = 0;
        try {
            if (!canDeliverNativeP0Now(prefs, nowMs)) return 0;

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

            // 单次后台巡检最多推送 1 条，与 JS 侧硬门控严格一致
            for (int i = 0; i < list.length() && pushedCount < 1; i++) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                String code = item.optString("code", "").trim();
                String title = item.optString("title", "").replaceAll("<[^>]+>", "").trim();
                String summary = item.optString("summary", "").replaceAll("<[^>]+>", "").trim();
                if (title.isEmpty() && summary.isEmpty()) continue;
                String eventId = code.isEmpty() ? String.valueOf(title.hashCode()) : code;
                if (seenSet.contains(eventId)) continue;

                String checkTitle = title.isEmpty() ? summary : title;
                if (!isRealOfficialP0(checkTitle, summary)) {
                    continue;
                }

                if (!canDeliverNativeP0Now(prefs, nowMs)) {
                    break;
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
                    recordNativeQuotaConsumed(prefs, nowMs);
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

    private static void recordNativeQuotaConsumed(SharedPreferences prefs, long nowMs) {
        String today = todayKeyCn(nowMs);
        String storedDate = prefs.getString(KEY_QUOTA_DATE, "");
        boolean sameDay = today.equals(storedDate);
        int prevUsed = sameDay ? Math.max(0, prefs.getInt(KEY_QUOTA_USED_TODAY, 0)) : 0;
        int prevIntel = sameDay ? Math.max(0, prefs.getInt(KEY_INTEL_USED_TODAY, 0)) : 0;
        int prevDelta = sameDay ? Math.max(0, prefs.getInt(KEY_NATIVE_USED_DELTA, 0)) : 0;
        int prevIntelDelta = sameDay ? Math.max(0, prefs.getInt(KEY_NATIVE_INTEL_DELTA, 0)) : 0;

        prefs.edit()
            .putString(KEY_QUOTA_DATE, today)
            .putInt(KEY_QUOTA_USED_TODAY, prevUsed + 1)
            .putInt(KEY_INTEL_USED_TODAY, prevIntel + 1)
            .putInt(KEY_NATIVE_USED_DELTA, prevDelta + 1)
            .putInt(KEY_NATIVE_INTEL_DELTA, prevIntelDelta + 1)
            .putLong(KEY_LAST_DELIVERED_TS, nowMs)
            .apply();
    }

    public static void syncPolicyAndQuota(
        Context ctx,
        boolean enabled,
        boolean intelEnabled,
        int dailyChatLimit,
        int intelSubQuota,
        int minIntervalMinutes,
        boolean quietHoursEnabled,
        String quietHoursStart,
        String quietHoursEnd,
        String quotaDate,
        int jsUsedToday,
        int jsIntelUsedToday,
        long jsLastDeliveredTs,
        int intervalMinutes
    ) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String today = (quotaDate != null && !quotaDate.isEmpty()) ? quotaDate : todayKeyCn(System.currentTimeMillis());
        String storedDate = prefs.getString(KEY_QUOTA_DATE, "");
        boolean sameDay = today.equals(storedDate);
        int existingUsed = sameDay ? Math.max(0, prefs.getInt(KEY_QUOTA_USED_TODAY, 0)) : 0;
        int existingIntel = sameDay ? Math.max(0, prefs.getInt(KEY_INTEL_USED_TODAY, 0)) : 0;
        long existingTs = prefs.getLong(KEY_LAST_DELIVERED_TS, 0L);

        int clampedLimit = Math.min(100, Math.max(0, dailyChatLimit));
        int effectiveIntelQuota = intelSubQuota >= 0 ? intelSubQuota : deriveIntelSubQuota(clampedLimit);
        boolean effectiveEnabled = enabled && intelEnabled && clampedLimit > 0 && effectiveIntelQuota > 0;

        SharedPreferences.Editor editor = prefs.edit()
            .putBoolean(KEY_ENABLED, effectiveEnabled)
            .putBoolean(KEY_INTEL_ENABLED, intelEnabled)
            .putInt(KEY_DAILY_CHAT_LIMIT, clampedLimit)
            .putInt(KEY_INTEL_SUB_QUOTA, effectiveIntelQuota)
            .putInt(KEY_MIN_INTERVAL_MIN, Math.max(0, minIntervalMinutes))
            .putBoolean(KEY_QUIET_ENABLED, quietHoursEnabled)
            .putString(KEY_QUIET_START, quietHoursStart != null ? quietHoursStart : "22:30")
            .putString(KEY_QUIET_END, quietHoursEnd != null ? quietHoursEnd : "08:00")
            .putString(KEY_QUOTA_DATE, today)
            .putInt(KEY_QUOTA_USED_TODAY, Math.max(existingUsed, Math.max(0, jsUsedToday)))
            .putInt(KEY_INTEL_USED_TODAY, Math.max(existingIntel, Math.max(0, jsIntelUsedToday)))
            .putLong(KEY_LAST_DELIVERED_TS, Math.max(existingTs, Math.max(0L, jsLastDeliveredTs)));
        if (!sameDay) {
            editor.putInt(KEY_NATIVE_USED_DELTA, 0).putInt(KEY_NATIVE_INTEL_DELTA, 0);
        }
        editor.apply();

        schedulePeriodic(ctx, effectiveEnabled, intervalMinutes);
    }

    public static JSONObject consumeNativeQuotaDelta(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String today = todayKeyCn(System.currentTimeMillis());
        String storedDate = prefs.getString(KEY_QUOTA_DATE, "");
        boolean sameDay = today.equals(storedDate);
        int usedDelta = sameDay ? Math.max(0, prefs.getInt(KEY_NATIVE_USED_DELTA, 0)) : 0;
        int intelDelta = sameDay ? Math.max(0, prefs.getInt(KEY_NATIVE_INTEL_DELTA, 0)) : 0;
        long lastTs = sameDay ? prefs.getLong(KEY_LAST_DELIVERED_TS, 0L) : 0L;

        if (usedDelta > 0 || intelDelta > 0) {
            prefs.edit()
                .putInt(KEY_NATIVE_USED_DELTA, 0)
                .putInt(KEY_NATIVE_INTEL_DELTA, 0)
                .apply();
        }

        JSONObject obj = new JSONObject();
        try {
            obj.put("quotaDate", today);
            obj.put("usedDelta", usedDelta);
            obj.put("intelUsedDelta", intelDelta);
            obj.put("lastDeliveredTs", lastTs);
        } catch (Throwable ignored) {
        }
        return obj;
    }

    public static void schedulePeriodic(Context ctx, boolean enabled, int intervalMinutes) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int dailyLimit = prefs.getInt(KEY_DAILY_CHAT_LIMIT, 6);
        boolean effectiveEnabled = enabled && dailyLimit > 0;
        prefs.edit().putBoolean(KEY_ENABLED, effectiveEnabled).apply();

        WorkManager wm = WorkManager.getInstance(ctx.getApplicationContext());
        if (!effectiveEnabled) {
            wm.cancelUniqueWork(UNIQUE_PERIODIC_NAME);
            wm.cancelUniqueWork(UNIQUE_RECOVERY_NAME);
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
            if (!isEnabled(ctx)) return;
            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SesameWatchdogWorker.class)
                .setInitialDelay(15, TimeUnit.SECONDS)
                .build();
            WorkManager.getInstance(ctx.getApplicationContext())
                .enqueueUniqueWork(UNIQUE_RECOVERY_NAME, ExistingWorkPolicy.REPLACE, req);
        } catch (Throwable ignored) {
        }
    }

    public static boolean isEnabled(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_ENABLED, false) && prefs.getInt(KEY_DAILY_CHAT_LIMIT, 6) > 0;
    }

    public static long getLastHeartbeatMs(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(KEY_LAST_BEAT, 0L);
    }
}
