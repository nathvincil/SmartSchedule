package com.getfasti.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    private static final long WEBVIEW_SPLASH_TIMEOUT_MS = 7_000L;
    private volatile boolean webContentReady = false;
    private long splashDeadlineElapsed = 0L;

    private void captureWidgetAction(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"fasti".equalsIgnoreCase(data.getScheme()) || !"widget".equalsIgnoreCase(data.getHost())) return;
        String path = data.getPath();
        String action = null;
        if ("/pomodoro/start".equals(path) || "/focus/start".equals(path)) action = FastiWidgetProvider.ACTION_START_FOCUS;
        else if ("/pomodoro/toggle".equals(path) || "/focus/toggle".equals(path)) action = FastiWidgetProvider.ACTION_TOGGLE_FOCUS;
        else if ("/pomodoro/skip".equals(path) || "/focus/skip".equals(path)) action = FastiWidgetProvider.ACTION_SKIP_FOCUS;
        else if ("/pomodoro/reset".equals(path) || "/focus/reset".equals(path)) action = FastiWidgetProvider.ACTION_RESET_FOCUS;
        if (action == null) return;
        // Do this synchronously before the WebView has hydrated. Sending a
        // broadcast here can race the foreground notification and render stale
        // timer controls on the lock screen.
        FastiWidgetProvider.performPomodoroAction(this, action);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Keep Android's native splash in place until the WebView has a real page to
        // draw. A widget deep link otherwise exposes a blank activity between the
        // launcher and Fasti's own greeting/Pomodoro handoff.
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashDeadlineElapsed = SystemClock.elapsedRealtime() + WEBVIEW_SPLASH_TIMEOUT_MS;
        splashScreen.setKeepOnScreenCondition(
            () -> !webContentReady && SystemClock.elapsedRealtime() < splashDeadlineElapsed
        );
        bridgeBuilder.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                webContentReady = true;
            }

            @Override
            public void onReceivedError(WebView webView) {
                // Do not trap a user forever on the system splash if WebView reports
                // an error; Capacitor will render its own recoverable error screen.
                webContentReady = true;
            }
        });
        registerPlugin(BackgroundUploadPlugin.class);
        registerPlugin(FastiPushBridgePlugin.class);
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(ThemeIconBridgePlugin.class);
        captureWidgetAction(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        captureWidgetAction(intent);
        setIntent(intent);
        super.onNewIntent(intent);
    }
}
