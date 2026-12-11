package com.shuonan.yangji;

import android.os.Build;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.reflect.Method;

@CapacitorPlugin(name = "DisplayRefresh")
public class DisplayRefreshPlugin extends Plugin {

    private Display resolveDisplay() {
        if (getActivity() == null) return null;
        Display display = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            display = getActivity().getDisplay();
        }
        if (display == null) {
            WindowManager wm = getActivity().getWindowManager();
            if (wm != null) {
                display = wm.getDefaultDisplay();
            }
        }
        return display;
    }

    static float applyMaxRefreshRate(MainActivity activity) {
        if (activity == null) return 60f;
        Window window = activity.getWindow();
        if (window == null) return 60f;

        window.addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);

        Display display = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            display = activity.getDisplay();
        }
        if (display == null) {
            WindowManager wm = activity.getWindowManager();
            if (wm != null) display = wm.getDefaultDisplay();
        }
        if (display == null) return 60f;

        float targetHz = display.getRefreshRate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Display.Mode currentMode = display.getMode();
            Display.Mode[] supportedModes = display.getSupportedModes();
            Display.Mode bestMode = currentMode;

            for (Display.Mode mode : supportedModes) {
                if (mode.getPhysicalWidth() == currentMode.getPhysicalWidth()
                        && mode.getPhysicalHeight() == currentMode.getPhysicalHeight()
                        && mode.getRefreshRate() > bestMode.getRefreshRate()) {
                    bestMode = mode;
                }
            }

            targetHz = bestMode.getRefreshRate();
            WindowManager.LayoutParams params = window.getAttributes();
            params.preferredDisplayModeId = bestMode.getModeId();
            params.preferredRefreshRate = targetHz;
            window.setAttributes(params);
        }

        // Android 14+ (API 34+) View.setRequestedFrameRate(float) 投票接口，主动通知 SurfaceFlinger / LTPO 保持高刷
        applyViewFrameRateVote(window.getDecorView(), targetHz);
        if (activity.getBridge() != null) {
            WebView webView = activity.getBridge().getWebView();
            if (webView != null) {
                // 严禁在 WebView 上调用 LAYER_TYPE_HARDWARE（会强制全屏离屏 FBO 纹理拷贝导致暴降帧率！）
                webView.setLayerType(View.LAYER_TYPE_NONE, null);
                applyViewFrameRateVote(webView, targetHz);
            }
        }
        return targetHz;
    }

    private static void applyViewFrameRateVote(View view, float targetHz) {
        if (view == null || Build.VERSION.SDK_INT < 34) return;
        try {
            Method m = View.class.getMethod("setRequestedFrameRate", float.class);
            m.invoke(view, targetHz);
        } catch (Throwable ignored) {
            // 非 API 34+ 或厂商定制 ROM 未开放时安全忽略
        }
    }

    @PluginMethod
    public void getRefreshInfo(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Activity unavailable");
            return;
        }
        getActivity().runOnUiThread(() -> {
            Display display = resolveDisplay();
            JSObject ret = new JSObject();
            ret.put("androidSdk", Build.VERSION.SDK_INT);
            ret.put("manufacturer", Build.MANUFACTURER);
            ret.put("model", Build.MODEL);

            if (display == null) {
                ret.put("currentHz", 60);
                ret.put("maxSupportedHz", 60);
                call.resolve(ret);
                return;
            }

            float currentHz = display.getRefreshRate();
            float maxHz = currentHz;
            JSArray modesArr = new JSArray();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Display.Mode currentMode = display.getMode();
                currentHz = currentMode.getRefreshRate();
                for (Display.Mode m : display.getSupportedModes()) {
                    if (m.getPhysicalWidth() == currentMode.getPhysicalWidth()
                            && m.getPhysicalHeight() == currentMode.getPhysicalHeight()) {
                        float hz = m.getRefreshRate();
                        modesArr.put(Math.round(hz));
                        if (hz > maxHz) maxHz = hz;
                    }
                }
            }

            ret.put("currentHz", Math.round(currentHz));
            ret.put("maxSupportedHz", Math.round(maxHz));
            ret.put("supportedHzList", modesArr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void requestMaxRefreshRate(PluginCall call) {
        if (!(getActivity() instanceof MainActivity)) {
            call.reject("MainActivity unavailable");
            return;
        }
        MainActivity act = (MainActivity) getActivity();
        act.runOnUiThread(() -> {
            float targetHz = applyMaxRefreshRate(act);
            JSObject ret = new JSObject();
            ret.put("requestedHz", Math.round(targetHz));
            call.resolve(ret);
        });
    }
}
