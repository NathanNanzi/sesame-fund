package com.shuonan.yangji;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.HapticFeedbackConstants;
import android.view.View;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * NativeHapticsPlugin — 专为 OPPO Find X8s / ColorOS O-Haptics 与主流安卓线性马达调校
 *
 * 解决 v5.2.1 在 OPPO Find X8s 上无震感的根因：
 * 1. ColorOS 上 4~6ms createOneShot 低于马达阶跃启动门槛会被忽略，且 PRIMITIVE_TICK + USAGE_TOUCH
 *    在部分 O-Haptics HAL 策略下会被静默吞掉；
 * 2. 默认采用「系统 O-Haptics（View.performHapticFeedback UI 线程直通）」—— 100% 必响，
 *    同时把底栏从原本发闷的 SEGMENT_TICK 改为干脆利落的 KEYBOARD_TAP / CLOCK_TICK / VIRTUAL_KEY；
 * 3. 额外提供「硬件清脆预设（createPredefined EFFECT_TICK/CLICK/HEAVY_CLICK）」与
 *    「自定义振幅（14~26ms 有效线性脉冲）」两套可选引擎，均在 UI 线程执行并自带 O-Haptics 兜底。
 */
@CapacitorPlugin(name = "NativeHaptics")
public class NativeHapticsPlugin extends Plugin {

    private Vibrator resolveVibrator() {
        Context ctx = getContext();
        if (ctx == null) return null;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                return vm != null ? vm.getDefaultVibrator() : null;
            }
            @SuppressWarnings("deprecation")
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            return v;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private View resolveFeedbackView() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            return getBridge().getWebView();
        }
        if (getActivity() != null && getActivity().getWindow() != null) {
            return getActivity().getWindow().getDecorView();
        }
        return null;
    }

    private float clampFloat(float v, float min, float max) {
        if (Float.isNaN(v)) return min;
        return Math.max(min, Math.min(max, v));
    }

    /**
     * 引擎 1（默认）：系统 O-Haptics 清脆常量映射（UI 线程直通，绝不哑火，按幅度分轻盈/清脆/扎实三档）
     */
    private boolean performOHaptics(View view, String type, float intensity) {
        if (view == null) return false;
        // 显式开启 view 自身触感允许位，并附带 FLAG_IGNORE_VIEW_SETTING 防 WebView 内部屏蔽
        try {
            if (!view.isHapticFeedbackEnabled()) {
                view.setHapticFeedbackEnabled(true);
            }
        } catch (Throwable ignored) {
            // ignore
        }

        final int flags = HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING;
        final boolean isSoft = intensity <= 0.45f;
        final boolean isFirm = intensity >= 0.82f;

        int constant;
        switch (type) {
            case "nav":
            case "selection":
                if (isSoft) {
                    constant = HapticFeedbackConstants.CLOCK_TICK;
                } else if (isFirm) {
                    constant = HapticFeedbackConstants.VIRTUAL_KEY;
                } else {
                    // Find X8s 清脆键盘“哒”感，彻底替代原本发闷的 SEGMENT_TICK
                    constant = HapticFeedbackConstants.KEYBOARD_TAP;
                }
                break;

            case "detent":
                constant = isFirm
                        ? HapticFeedbackConstants.KEYBOARD_TAP
                        : HapticFeedbackConstants.CLOCK_TICK;
                break;

            case "light":
                constant = isSoft
                        ? HapticFeedbackConstants.CLOCK_TICK
                        : HapticFeedbackConstants.KEYBOARD_TAP;
                break;

            case "medium":
                constant = isFirm
                        ? HapticFeedbackConstants.CONTEXT_CLICK
                        : HapticFeedbackConstants.VIRTUAL_KEY;
                break;

            case "heavy":
                constant = HapticFeedbackConstants.LONG_PRESS;
                break;

            case "success":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    constant = HapticFeedbackConstants.CONFIRM;
                } else {
                    constant = HapticFeedbackConstants.VIRTUAL_KEY;
                }
                break;

            case "warning":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    constant = HapticFeedbackConstants.REJECT;
                } else {
                    constant = HapticFeedbackConstants.LONG_PRESS;
                }
                break;

            case "error":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    constant = HapticFeedbackConstants.REJECT;
                } else {
                    constant = HapticFeedbackConstants.LONG_PRESS;
                }
                break;

            default:
                constant = HapticFeedbackConstants.KEYBOARD_TAP;
                break;
        }

        try {
            return view.performHapticFeedback(constant, flags);
        } catch (Throwable ignored) {
            return false;
        }
    }

    /**
     * 引擎 2：硬件清脆预设（Android 10+ VibrationEffect.createPredefined，ColorOS 原生过驱优化）
     */
    private boolean performPredefined(Vibrator vibrator, String type, float intensity) {
        if (vibrator == null || !vibrator.hasVibrator() || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return false;
        }
        final boolean isSoft = intensity <= 0.45f;
        final boolean isFirm = intensity >= 0.82f;

        int effectId;
        switch (type) {
            case "nav":
            case "selection":
                if (isSoft) {
                    effectId = VibrationEffect.EFFECT_TICK;
                } else if (isFirm) {
                    effectId = VibrationEffect.EFFECT_HEAVY_CLICK;
                } else {
                    effectId = VibrationEffect.EFFECT_CLICK;
                }
                break;
            case "detent":
            case "light":
                effectId = isFirm ? VibrationEffect.EFFECT_CLICK : VibrationEffect.EFFECT_TICK;
                break;
            case "medium":
                effectId = isFirm ? VibrationEffect.EFFECT_HEAVY_CLICK : VibrationEffect.EFFECT_CLICK;
                break;
            case "heavy":
                effectId = VibrationEffect.EFFECT_HEAVY_CLICK;
                break;
            case "success":
                effectId = VibrationEffect.EFFECT_DOUBLE_CLICK;
                break;
            case "warning":
            case "error":
                effectId = VibrationEffect.EFFECT_HEAVY_CLICK;
                break;
            default:
                effectId = VibrationEffect.EFFECT_CLICK;
                break;
        }

        try {
            vibrator.vibrate(VibrationEffect.createPredefined(effectId));
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /**
     * 引擎 3：自定义线性振幅（14~28ms 有效启振脉宽，跨过 LRA 最低启振阈值，无级随滑块调节幅度）
     */
    private boolean performCustomPulse(Vibrator vibrator, String type, float intensity) {
        if (vibrator == null || !vibrator.hasVibrator()) return false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                boolean hasAmp = vibrator.hasAmplitudeControl();
                int amp = hasAmp
                        ? Math.max(40, Math.min(255, Math.round(55 + intensity * 200)))
                        : VibrationEffect.DEFAULT_AMPLITUDE;
                int softAmp = hasAmp
                        ? Math.max(32, Math.min(255, Math.round(42 + intensity * 165)))
                        : VibrationEffect.DEFAULT_AMPLITUDE;

                VibrationEffect effect;
                switch (type) {
                    case "nav":
                    case "selection":
                        effect = VibrationEffect.createOneShot(14L, amp);
                        break;
                    case "detent":
                    case "light":
                        effect = VibrationEffect.createOneShot(12L, softAmp);
                        break;
                    case "medium":
                        effect = VibrationEffect.createOneShot(18L, amp);
                        break;
                    case "heavy":
                        effect = VibrationEffect.createOneShot(26L, amp);
                        break;
                    case "success":
                        effect = VibrationEffect.createWaveform(
                                new long[]{0, 12, 42, 18},
                                new int[]{0, softAmp, 0, amp},
                                -1
                        );
                        break;
                    case "warning":
                        effect = VibrationEffect.createWaveform(
                                new long[]{0, 16, 48, 22},
                                new int[]{0, amp, 0, amp},
                                -1
                        );
                        break;
                    case "error":
                        effect = VibrationEffect.createWaveform(
                                new long[]{0, 16, 38, 18, 38, 14},
                                new int[]{0, amp, 0, amp, 0, softAmp},
                                -1
                        );
                        break;
                    default:
                        effect = VibrationEffect.createOneShot(14L, amp);
                        break;
                }
                vibrator.vibrate(effect);
                return true;
            } else {
                @SuppressWarnings("deprecation")
                long ms = "heavy".equals(type) ? 24L : 15L;
                vibrator.vibrate(ms);
                return true;
            }
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        Vibrator vibrator = resolveVibrator();
        boolean hasVib = false;
        boolean hasAmp = false;
        try {
            if (vibrator != null) {
                hasVib = vibrator.hasVibrator();
                if (hasVib && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    hasAmp = vibrator.hasAmplitudeControl();
                }
            }
        } catch (Throwable ignored) {
            // ignore
        }

        JSObject ret = new JSObject();
        ret.put("hasVibrator", hasVib);
        ret.put("hasAmplitude", hasAmp);
        ret.put("supportsPredefined", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        ret.put("androidSdk", Build.VERSION.SDK_INT);
        ret.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        ret.put("model", Build.MODEL != null ? Build.MODEL : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void trigger(PluginCall call) {
        final String rawType = call.getString("type", "light");
        final String type = rawType == null ? "light" : rawType.trim().toLowerCase();
        final String rawEngine = call.getString("engine", "ohaptics");
        final String engine = rawEngine == null ? "ohaptics" : rawEngine.trim().toLowerCase();
        final double rawIntensity = call.getDouble("intensity", 0.68);
        final float intensity = clampFloat((float) rawIntensity, 0.20f, 1.0f);

        if (getActivity() == null) {
            call.resolve();
            return;
        }

        getActivity().runOnUiThread(() -> {
            View view = resolveFeedbackView();
            Vibrator vibrator = resolveVibrator();
            boolean ok = false;
            String actualEngine = engine;

            if ("predefined".equals(engine)) {
                ok = performPredefined(vibrator, type, intensity);
                if (!ok) {
                    ok = performOHaptics(view, type, intensity);
                    actualEngine = "ohaptics_fallback";
                }
            } else if ("pulse".equals(engine)) {
                ok = performCustomPulse(vibrator, type, intensity);
                if (!ok) {
                    ok = performOHaptics(view, type, intensity);
                    actualEngine = "ohaptics_fallback";
                }
            } else {
                // 默认：系统 O-Haptics 直通（ColorOS Find X8s 最稳必响，且支持清脆键盘/虚拟按键档位）
                ok = performOHaptics(view, type, intensity);
                if (!ok) {
                    ok = performPredefined(vibrator, type, intensity);
                    actualEngine = "predefined_fallback";
                }
                if (!ok) {
                    ok = performCustomPulse(vibrator, type, intensity);
                    actualEngine = "pulse_fallback";
                }
            }

            JSObject ret = new JSObject();
            ret.put("ok", ok);
            ret.put("engine", actualEngine);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null) rawUrl = "";
        String url = rawUrl.trim();
        if (!url.startsWith("https://") && !url.startsWith("http://")) {
            call.reject("Only http/https URLs are allowed");
            return;
        }
        Context ctx = getActivity() != null ? getActivity() : getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable err) {
            call.reject("Unable to open URL: " + err.getMessage());
        }
    }
}
