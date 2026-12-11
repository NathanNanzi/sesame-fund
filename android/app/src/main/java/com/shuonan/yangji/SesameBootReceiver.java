package com.shuonan.yangji;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * SesameBootReceiver — 设备重启或覆盖安装后自动恢复已开启的端侧 WorkManager 兜底调度
 */
public class SesameBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            if (SesameWatchdogWorker.isEnabled(context)) {
                SesameWatchdogWorker.schedulePeriodic(context, true, 15);
            }
        }
    }
}
