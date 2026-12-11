package com.shuonan.yangji;

/**
 * SesameFundActivity — 全新独立真实 Launcher 启动入口（继承 MainActivity 全部能力）
 * 使用真实 Activity（而非 activity-alias）直接承载 MAIN/LAUNCHER，确保 Android 安装器、
 * aapt2 launchable-activity 与 OPPO ColorOS 桌面 100% 识别全新入口并彻底击穿旧图标缓存。
 */
public class SesameFundActivity extends MainActivity {
}
