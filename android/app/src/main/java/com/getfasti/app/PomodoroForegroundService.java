package com.getfasti.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/** Keeps a user-started Pomodoro visible and actionable while the app process is away. */
public final class PomodoroForegroundService extends Service {
    private static final String TAG = "FastiPomodoroService";
    private static final String ACTION_SYNC = "com.getfasti.app.pomodoro.SYNC";
    private static final int FOREGROUND_NOTIFICATION_ID = 73_020;
    private static final int COMPLETE_NOTIFICATION_ID = 73_021;
    // Notification-channel settings are retained by Android after an app update.
    // Version this id so installs that previously used the silent channel get the
    // public, actionable lock-screen channel without requiring manual settings.
    private static final String ACTIVE_CHANNEL = "fasti_pomodoro_live_controls_v3";
    private static final String COMPLETE_CHANNEL = "fasti_pomodoro_complete";
    private final Handler handler = new Handler();
    private final Runnable finishRunnable = this::finishIfNeeded;

    static void sync(Context context) {
        if (!WidgetBridgePlugin.preferences(context).getBoolean(EventLockScreenNotification.NATIVE_SURFACES_ENABLED, true)) {
            context.stopService(new Intent(context, PomodoroForegroundService.class));
            return;
        }
        JSONObject focus = FastiWidgetProvider.readSnapshot(context).optJSONObject("focus");
        String status = focus == null ? "idle" : focus.optString("status", "idle");
        Intent service = new Intent(context, PomodoroForegroundService.class).setAction(ACTION_SYNC);
        try {
            if ("running".equals(status) || "paused".equals(status)) {
                ContextCompat.startForegroundService(context, service);
            } else {
                context.stopService(service);
            }
        } catch (RuntimeException error) {
            // This should only be reached when Android blocks a background FGS start.
            // Keep a diagnostic instead of presenting a working home widget with no
            // live timer surface, which makes the failure impossible to investigate.
            Log.e(TAG, "Unable to start Pomodoro foreground service", error);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        renderCurrentState();
        // Restart from the persisted widget snapshot if Android reclaims this
        // foreground service while a focus session is still active.
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void renderCurrentState() {
        handler.removeCallbacksAndMessages(null);
        JSONObject focus = FastiWidgetProvider.readSnapshot(this).optJSONObject("focus");
        String status = focus == null ? "idle" : focus.optString("status", "idle");
        long endAt = focus == null ? 0L : focus.optLong("endAt", 0L);
        long remaining = focus == null ? 0L : Math.max(0L, focus.optLong("remainingMs", 0L));
        String phase = focus == null ? "work" : focus.optString("phase", "work");

        if (!"running".equals(status) && !"paused".equals(status)) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return;
        }

        boolean running = "running".equals(status);
        long left = running ? Math.max(0L, endAt - System.currentTimeMillis()) : remaining;
        if (running && left == 0L) {
            finishIfNeeded();
            return;
        }

        Notification notification = activeNotification(phase, running, left, endAt);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(FOREGROUND_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(FOREGROUND_NOTIFICATION_ID, notification);
        }
        if (running) handler.postDelayed(finishRunnable, Math.max(250L, left));
    }

    private void finishIfNeeded() {
        JSONObject focus = FastiWidgetProvider.readSnapshot(this).optJSONObject("focus");
        if (focus == null || !"running".equals(focus.optString("status", "idle"))) {
            renderCurrentState();
            return;
        }
        long endAt = focus.optLong("endAt", 0L);
        long now = System.currentTimeMillis();
        if (endAt > now) {
            handler.postDelayed(finishRunnable, Math.max(250L, endAt - now));
            return;
        }
        String phase = focus.optString("phase", "work");
        if (!FastiWidgetProvider.completeFocusIfDue(this, now)) {
            renderCurrentState();
            return;
        }
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.notify(COMPLETE_NOTIFICATION_ID, new NotificationCompat.Builder(this, COMPLETE_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("work".equals(phase) ? "Focus session complete" : "Break complete")
            .setContentText("work".equals(phase) ? "Nice work. Your break is ready." : "Ready for the next focus block?")
            .setContentIntent(openAppIntent())
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
            .build());
        FastiWidgetProvider.updateAll(this);
        // A completion rolls directly into the next focus/break phase. Keep
        // the foreground service and its lock-screen controls alive for it.
        renderCurrentState();
    }

    private Notification activeNotification(String phase, boolean running, long remaining, long endAt) {
        String title = "work".equals(phase) ? "Focus session" : "Break";
        String body = running ? "Tap to return to Fasti" : "Paused - ready when you are";
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, ACTIVE_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(openAppIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, running ? "Pause" : "Resume", controlIntent(FastiWidgetProvider.ACTION_TOGGLE_FOCUS, 1))
            .addAction(0, "Skip", controlIntent(FastiWidgetProvider.ACTION_SKIP_FOCUS, 2))
            .addAction(0, "Reset", controlIntent(FastiWidgetProvider.ACTION_RESET_FOCUS, 3));
        if (running && endAt > System.currentTimeMillis()) {
            long base = SystemClock.elapsedRealtime() + Math.max(0L, endAt - System.currentTimeMillis());
            builder.setWhen(base).setUsesChronometer(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) builder.setChronometerCountDown(true);
        } else {
            builder.setSubText(formatDuration(remaining));
        }
        return builder.build();
    }

    private PendingIntent controlIntent(String action, int requestCode) {
        return FastiWidgetProvider.focusActionIntent(this, 0, action, 60_000 + requestCode);
    }

    private PendingIntent openAppIntent() {
        Intent intent = new Intent(this, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("fasti://widget/pomodoro"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 75_000, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String formatDuration(long durationMs) {
        long seconds = Math.max(0L, Math.round(durationMs / 1000d));
        return String.format(java.util.Locale.US, "%d:%02d", seconds / 60L, seconds % 60L);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel active = new NotificationChannel(ACTIVE_CHANNEL, "Pomodoro timer", NotificationManager.IMPORTANCE_HIGH);
            active.setDescription("Shows the current Pomodoro timer and controls.");
            active.setShowBadge(false);
            active.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            // High importance makes the session eligible for the Lock Screen;
            // suppress sound and vibration so starting focus does not interrupt
            // the person who deliberately began a quiet timer.
            active.setSound(null, null);
            active.enableVibration(false);
            manager.createNotificationChannel(active);
            NotificationChannel complete = new NotificationChannel(COMPLETE_CHANNEL, "Pomodoro complete", NotificationManager.IMPORTANCE_HIGH);
            complete.setDescription("Alerts you when a Pomodoro session ends.");
            manager.createNotificationChannel(complete);
        }
    }
}
