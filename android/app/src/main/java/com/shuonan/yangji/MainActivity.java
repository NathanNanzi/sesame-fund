package com.shuonan.yangji;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    private static final int REQ_RECORD_AUDIO = 5401;
    private PermissionRequest pendingAudioPermissionRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DisplayRefreshPlugin.class);
        registerPlugin(SesameLiveActivityPlugin.class);
        registerPlugin(NativeHapticsPlugin.class);
        registerPlugin(SesameKeystorePlugin.class);
        super.onCreate(savedInstanceState);
        DisplayRefreshPlugin.applyMaxRefreshRate(this);
        SesameLiveActivityPlugin.handleLaunchIntent(getIntent());
        configureAudioCapturePermissionBridge();
    }

    private void configureAudioCapturePermissionBridge() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (request == null) return;
                String[] resources = request.getResources();
                boolean wantsAudio = false;
                if (resources != null) {
                    for (String r : resources) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                            wantsAudio = true;
                            break;
                        }
                    }
                }
                if (wantsAudio) {
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                        request.grant(resources);
                    } else {
                        pendingAudioPermissionRequest = request;
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.RECORD_AUDIO},
                            REQ_RECORD_AUDIO
                        );
                    }
                    return;
                }
                super.onPermissionRequest(request);
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_RECORD_AUDIO && pendingAudioPermissionRequest != null) {
            boolean granted = grantResults != null && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                pendingAudioPermissionRequest.grant(pendingAudioPermissionRequest.getResources());
            } else {
                pendingAudioPermissionRequest.deny();
            }
            pendingAudioPermissionRequest = null;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        SesameLiveActivityPlugin.handleLaunchIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        DisplayRefreshPlugin.applyMaxRefreshRate(this);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            DisplayRefreshPlugin.applyMaxRefreshRate(this);
        }
    }

    @Override
    public void onDestroy() {
        pendingAudioPermissionRequest = null;
        super.onDestroy();
    }
}
