package com.getfasti.app;

import android.app.PendingIntent;
import android.app.AlarmManager;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public abstract class FastiWidgetProvider extends AppWidgetProvider {
    static final String ACTION_START_FOCUS = "com.getfasti.app.widget.START_FOCUS";
    static final String ACTION_TOGGLE_FOCUS = "com.getfasti.app.widget.TOGGLE_FOCUS";
    static final String ACTION_SKIP_FOCUS = "com.getfasti.app.widget.SKIP_FOCUS";
    static final String ACTION_RESET_FOCUS = "com.getfasti.app.widget.RESET_FOCUS";
    static final String ACTION_REFRESH_POMODORO = "com.getfasti.app.widget.REFRESH_POMODORO";
    static final String ACTION_REFRESH_UP_NEXT = "com.getfasti.app.widget.REFRESH_UP_NEXT";
    static final String ACTION_PREVIOUS_UP_NEXT = "com.getfasti.app.widget.PREVIOUS_UP_NEXT";
    static final String ACTION_NEXT_UP_NEXT = "com.getfasti.app.widget.NEXT_UP_NEXT";

    protected abstract String kind();

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        JSONObject snapshot = readSnapshot(context);
        for (int appWidgetId : appWidgetIds) {
            manager.updateAppWidget(appWidgetId, render(context, kind(), snapshot, appWidgetId));
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (performPomodoroAction(context, intent.getAction())) {
            return;
        }
        if (ACTION_REFRESH_POMODORO.equals(intent.getAction())) {
            PomodoroForegroundService.sync(context);
            updateAll(context);
            return;
        }
        if (ACTION_REFRESH_UP_NEXT.equals(intent.getAction())) {
            updateAll(context);
            EventLockScreenNotification.reconcile(context);
            return;
        }
        if (ACTION_NEXT_UP_NEXT.equals(intent.getAction())) {
            advanceUpNext(context, 1);
            updateAll(context);
            EventLockScreenNotification.reconcile(context);
            return;
        }
        if (ACTION_PREVIOUS_UP_NEXT.equals(intent.getAction())) {
            advanceUpNext(context, -1);
            updateAll(context);
            EventLockScreenNotification.reconcile(context);
            return;
        }
        super.onReceive(context, intent);
    }

    /** Every native timer control shares this mutation-before-render path. */
    static boolean performPomodoroAction(Context context, String action) {
        if (ACTION_START_FOCUS.equals(action)) {
            startFocus(context);
        } else if (ACTION_TOGGLE_FOCUS.equals(action)) {
            applyFocusAction(context, "toggleFocusPause");
        } else if (ACTION_SKIP_FOCUS.equals(action)) {
            applyFocusAction(context, "skipFocus");
        } else if (ACTION_RESET_FOCUS.equals(action)) {
            applyFocusAction(context, "resetFocus");
        } else {
            return false;
        }
        updateAll(context);
        return true;
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        updateProvider(context, manager, FastiUpNextWidget.class);
        updateProvider(context, manager, FastiTodayWidget.class);
        updateProvider(context, manager, FastiFocusWidget.class);
        updateProvider(context, manager, FastiHeadsUpWidget.class);
        updateProvider(context, manager, FastiProgressWidget.class);
    }

    private static void updateProvider(Context context, AppWidgetManager manager, Class<?> providerClass) {
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, providerClass));
        if (ids.length == 0) return;
        Intent update = new Intent(context, providerClass);
        update.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        update.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(update);
    }

    /**
     * Redraw the interactive timer synchronously from the just-committed
     * snapshot. The app and foreground service reconcile afterwards, so a
     * slow process wake-up can never leave the widget chronometer running.
     */
    private static void updateFocusNow(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, FastiFocusWidget.class));
        if (ids.length == 0) return;
        JSONObject snapshot = readSnapshot(context);
        for (int id : ids) {
            manager.updateAppWidget(id, render(context, "focus", snapshot, id));
        }
    }

    static JSONObject readSnapshot(Context context) {
        String json = WidgetBridgePlugin.preferences(context).getString(WidgetBridgePlugin.SNAPSHOT, "{}");
        try {
            return new JSONObject(json == null ? "{}" : json);
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    private static RemoteViews render(Context context, String kind, JSONObject snapshot, int widgetId) {
        boolean today = "today".equals(kind);
        RemoteViews views = new RemoteViews(context.getPackageName(), today ? R.layout.widget_today : R.layout.widget_compact);
        Palette palette = Palette.from(context, snapshot.optJSONObject("appearance"));
        views.setInt(R.id.widget_root, "setBackgroundColor", palette.background);
        setTextColor(views, palette, today);
        // Focus is deliberately exempt: its visible controls own their taps.
        // A root PendingIntent can otherwise win the hit test on some launchers
        // and turn Start into a plain app-open.
        if (!"focus".equals(kind)) {
            views.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context, widgetId, kind));
        }

        if (today) {
            renderToday(views, snapshot);
        } else {
            renderCompact(context, views, kind, snapshot, widgetId, palette);
        }
        return views;
    }

    private static void setTextColor(RemoteViews views, Palette palette, boolean today) {
        views.setTextColor(R.id.widget_label, palette.accent);
        views.setTextColor(R.id.widget_title, palette.text);
        views.setTextColor(R.id.widget_meta, palette.muted);
        if (today) {
            int[] ids = { R.id.widget_event_1, R.id.widget_event_2, R.id.widget_event_3, R.id.widget_event_4 };
            for (int id : ids) views.setTextColor(id, palette.text);
        } else {
            views.setTextColor(R.id.widget_action, palette.accent);
            views.setTextColor(R.id.widget_timer, palette.text);
            views.setTextColor(R.id.widget_timer_text, palette.text);
            int[] controls = { R.id.widget_focus_toggle, R.id.widget_focus_skip, R.id.widget_focus_reset };
            for (int id : controls) views.setInt(id, "setColorFilter", palette.text);
        }
    }

    private static void renderCompact(Context context, RemoteViews views, String kind, JSONObject snapshot, int widgetId, Palette palette) {
        views.setViewVisibility(R.id.widget_timer, View.GONE);
        views.setViewVisibility(R.id.widget_timer_text, View.GONE);
        views.setViewVisibility(R.id.widget_action, View.GONE);
        views.setViewVisibility(R.id.widget_focus_controls, View.GONE);
        views.setViewVisibility(R.id.widget_previous, View.GONE);
        views.setViewVisibility(R.id.widget_next, View.GONE);
        if ("focus".equals(kind)) {
            renderFocus(context, views, snapshot.optJSONObject("focus"), widgetId, palette);
            return;
        }
        if ("headsUp".equals(kind)) {
            JSONObject leaveBy = snapshot.optJSONObject("leaveBy");
            JSONObject easy = snapshot.optJSONObject("easyToMiss");
            views.setTextViewText(R.id.widget_label, "HEADS UP");
            if (leaveBy != null) {
                views.setTextViewText(R.id.widget_title, "Leave by " + leaveBy.optString("time", "soon"));
                views.setTextViewText(R.id.widget_meta, eventTitle(leaveBy) + " · " + leaveBy.optInt("travelMinutes", 0) + " min away");
            } else if (easy != null) {
                views.setTextViewText(R.id.widget_title, eventTitle(easy));
                views.setTextViewText(R.id.widget_meta, "Worth a quick check · " + eventTime(easy));
            } else {
                emptyState(views, "HEADS UP", "Nothing urgent", "Your schedule looks clear");
            }
            return;
        }
        if ("progress".equals(kind)) {
            JSONObject progress = snapshot.optJSONObject("progress");
            JSONObject streak = snapshot.optJSONObject("streak");
            int completed = progress == null ? 0 : progress.optInt("completedTasks", 0);
            int total = progress == null ? 0 : progress.optInt("totalTasks", 0);
            int percent = progress == null ? 0 : progress.optInt("percent", 0);
            int focus = progress == null ? 0 : progress.optInt("focusMinutes", 0);
            int streakCount = streak == null ? 0 : streak.optInt("count", 0);
            views.setTextViewText(R.id.widget_label, "DAILY PROGRESS");
            views.setTextViewText(R.id.widget_title, total > 0 ? completed + " of " + total + " complete" : percent + "% complete");
            views.setTextViewText(R.id.widget_meta, focus + " focus min · " + streakCount + " day streak");
            return;
        }

        JSONObject event = activeUpNext(context, snapshot);
        views.setTextViewText(R.id.widget_label, "UP NEXT");
        if (event == null) {
            emptyState(views, "UP NEXT", "Time is yours", "No upcoming event");
            cancelUpNextRefresh(context);
        } else {
            views.setTextViewText(R.id.widget_title, eventTitle(event));
            long now = System.currentTimeMillis();
            long endAt = eventTimestamp(event, "end");
            if (isCurrentEvent(event, now, endAt)) {
                views.setTextViewText(R.id.widget_meta, eventLocationMeta("Time remaining", event));
                views.setViewVisibility(R.id.widget_timer, View.VISIBLE);
                long base = SystemClock.elapsedRealtime() + Math.max(0L, endAt - now);
                views.setChronometer(R.id.widget_timer, base, null, true);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) views.setChronometerCountDown(R.id.widget_timer, true);
                scheduleUpNextRefresh(context, endAt);
            } else {
                views.setTextViewText(R.id.widget_meta, eventLocationMeta(event.optString("date", "") + " · " + eventTime(event), event));
                long startAt = eventTimestamp(event, "start");
                scheduleUpNextRefresh(context, startAt > now ? startAt : 0L);
            }
            if ("upNext".equals(kind)) {
                if (hasPreviousUpNext(context, snapshot)) {
                    views.setViewVisibility(R.id.widget_previous, View.VISIBLE);
                    views.setInt(R.id.widget_previous, "setColorFilter", palette.accent);
                    views.setOnClickPendingIntent(R.id.widget_previous, previousUpNextIntent(context));
                }
                if (hasNextUpNext(context, snapshot)) {
                    views.setViewVisibility(R.id.widget_next, View.VISIBLE);
                    views.setInt(R.id.widget_next, "setColorFilter", palette.accent);
                    views.setOnClickPendingIntent(R.id.widget_next, nextUpNextIntent(context));
                }
            }
        }
    }

    private static void renderFocus(Context context, RemoteViews views, JSONObject focus, int widgetId, Palette palette) {
        String status = focus == null ? "idle" : focus.optString("status", "idle");
        long remaining = focus == null ? 25 * 60_000L : Math.max(0L, focus.optLong("remainingMs", 25 * 60_000L));
        long endAt = focus == null ? 0L : focus.optLong("endAt", 0L);
        views.setTextViewText(R.id.widget_label, "POMODORO");
        if ("running".equals(status) && endAt > System.currentTimeMillis()) {
            views.setTextViewText(R.id.widget_title, focus != null && !"work".equals(focus.optString("phase", "work")) ? "Break in progress" : "Focus in progress");
            views.setTextViewText(R.id.widget_meta, "Live time remaining");
            views.setViewVisibility(R.id.widget_timer, View.VISIBLE);
            long base = SystemClock.elapsedRealtime() + (endAt - System.currentTimeMillis());
            views.setChronometer(R.id.widget_timer, base, null, true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) views.setChronometerCountDown(R.id.widget_timer, true);
            renderFocusControls(context, views, widgetId, "running", palette);
            schedulePomodoroRefresh(context, endAt);
        } else if ("paused".equals(status)) {
            views.setTextViewText(R.id.widget_title, focus != null && !"work".equals(focus.optString("phase", "work")) ? "Break paused" : "Focus paused");
            views.setTextViewText(R.id.widget_meta, "Paused");
            views.setTextViewText(R.id.widget_timer_text, formatDuration(remaining));
            views.setViewVisibility(R.id.widget_timer_text, View.VISIBLE);
            renderFocusControls(context, views, widgetId, "paused", palette);
            cancelPomodoroRefresh(context);
        } else if ("running".equals(status)) {
            views.setTextViewText(R.id.widget_title, "0:00");
            views.setTextViewText(R.id.widget_meta, "Session complete");
            views.setViewVisibility(R.id.widget_action, View.VISIBLE);
            views.setTextViewText(R.id.widget_action, "Open Pomodoro");
            views.setOnClickPendingIntent(R.id.widget_action, openAppIntent(context, widgetId, "focus"));
            renderFocusControls(context, views, widgetId, "idle", palette);
            cancelPomodoroRefresh(context);
        } else {
            int minutes = Math.max(1, Math.round(remaining / 60_000f));
            views.setTextViewText(R.id.widget_title, "Start a " + minutes + " min focus");
            views.setTextViewText(R.id.widget_meta, "Start, skip, or reset below");
            // The prominent play control starts the session. Keeping controls
            // visible while idle makes start, skip, and reset dependable from
            // every widget size instead of only after a session is active.
            views.setViewVisibility(R.id.widget_action, View.GONE);
            renderFocusControls(context, views, widgetId, "idle", palette);
            cancelPomodoroRefresh(context);
        }
    }

    private static void renderFocusControls(Context context, RemoteViews views, int widgetId, String status, Palette palette) {
        boolean running = "running".equals(status);
        boolean paused = "paused".equals(status);
        boolean starting = !running && !paused;
        views.setViewVisibility(R.id.widget_focus_controls, View.VISIBLE);
        views.setImageViewResource(R.id.widget_focus_toggle, running ? R.drawable.widget_ic_pause : R.drawable.widget_ic_play);
        views.setContentDescription(R.id.widget_focus_toggle, starting ? "Start Pomodoro" : paused ? "Resume Pomodoro" : "Pause Pomodoro");
        views.setInt(R.id.widget_focus_toggle, "setColorFilter", palette.text);
        views.setInt(R.id.widget_focus_skip, "setColorFilter", palette.text);
        views.setInt(R.id.widget_focus_reset, "setColorFilter", palette.text);
        views.setOnClickPendingIntent(R.id.widget_focus_toggle, focusActionIntent(context, widgetId, starting ? ACTION_START_FOCUS : ACTION_TOGGLE_FOCUS, 1));
        views.setOnClickPendingIntent(R.id.widget_focus_skip, focusActionIntent(context, widgetId, ACTION_SKIP_FOCUS, 2));
        views.setOnClickPendingIntent(R.id.widget_focus_reset, focusActionIntent(context, widgetId, ACTION_RESET_FOCUS, 3));
    }

    private static void renderToday(RemoteViews views, JSONObject snapshot) {
        JSONArray events = snapshot.optJSONArray("today");
        int count = events == null ? 0 : events.length();
        views.setTextViewText(R.id.widget_label, "TODAY");
        views.setTextViewText(R.id.widget_title, count == 0 ? "A clear day" : count + (count == 1 ? " event" : " events"));
        views.setTextViewText(R.id.widget_meta, count == 0 ? "Make some room for yourself" : "Your day at a glance");
        int[] ids = { R.id.widget_event_1, R.id.widget_event_2, R.id.widget_event_3, R.id.widget_event_4 };
        for (int index = 0; index < ids.length; index++) {
            if (events != null && index < events.length()) {
                JSONObject event = events.optJSONObject(index);
                views.setViewVisibility(ids[index], View.VISIBLE);
                String place = event == null ? "" : event.optString("location", "").trim();
                views.setTextViewText(ids[index], eventTime(event) + "  " + eventTitle(event) + (place.isEmpty() ? "" : " · " + place));
            } else {
                views.setViewVisibility(ids[index], View.GONE);
            }
        }
    }

    private static void emptyState(RemoteViews views, String label, String title, String meta) {
        views.setTextViewText(R.id.widget_label, label);
        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_meta, meta);
    }

    private static String eventTitle(JSONObject event) {
        if (event == null) return "Event";
        String title = event.optString("title", "Event").trim();
        return title.isEmpty() ? "Event" : title;
    }

    private static String eventTime(JSONObject event) {
        if (event == null) return "";
        if (event.optBoolean("allDay", false)) return "All day";
        String start = event.optString("start", "");
        String end = event.optString("end", "");
        return end.isEmpty() ? start : start + "–" + end;
    }

    private static String eventLocationMeta(String base, JSONObject event) {
        String location = event == null ? "" : event.optString("location", "").trim();
        return location.isEmpty() ? base : base + " · " + location;
    }

    private static long eventTimestamp(JSONObject event, String field) {
        if (event == null || event.optBoolean("allDay", false)) return -1L;
        String date = event.optString("date", "");
        String time = event.optString(field, "");
        if (date.isEmpty() || time.isEmpty()) return -1L;
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
        parser.setLenient(false);
        try {
            Date parsed = parser.parse(date + " " + time);
            return parsed == null ? -1L : parsed.getTime();
        } catch (Exception ignored) {
            return -1L;
        }
    }

    private static boolean isCurrentEvent(JSONObject event, long now, long endAt) {
        long startAt = eventTimestamp(event, "start");
        return startAt >= 0L && endAt > now && startAt <= now;
    }

    /**
     * Pick from the queue rather than trusting a stale first item. This lets
     * the widget promote the next event at the native timer boundary even when
     * the app process is suspended.
     */
    private static JSONObject activeUpNext(Context context, JSONObject snapshot) {
        long now = System.currentTimeMillis();
        JSONArray queue = snapshot.optJSONArray("upNextQueue");
        String selectedID = WidgetBridgePlugin.preferences(context).getString(WidgetBridgePlugin.SELECTED_UP_NEXT_ID, null);
        JSONObject firstUpcoming = null;
        if (queue != null) {
            for (int index = 0; index < queue.length(); index++) {
                JSONObject event = queue.optJSONObject(index);
                if (event == null) continue;
                long startAt = eventTimestamp(event, "start");
                long endAt = eventTimestamp(event, "end");
                if (selectedID != null && selectedID.equals(event.optString("id", ""))) {
                    if (endAt > now || (startAt < 0L && endAt < 0L)) return event;
                }
                if (isCurrentEvent(event, now, endAt)) return event;
                if (startAt > now && firstUpcoming == null) firstUpcoming = event;
            }
        }
        if (firstUpcoming != null) return firstUpcoming;
        JSONObject fallback = snapshot.optJSONObject("upNext");
        if (fallback == null) return null;
        long endAt = eventTimestamp(fallback, "end");
        long startAt = eventTimestamp(fallback, "start");
        return (endAt > now || startAt > now || (startAt < 0L && endAt < 0L)) ? fallback : null;
    }

    private static boolean hasNextUpNext(Context context, JSONObject snapshot) {
        JSONArray queue = snapshot.optJSONArray("upNextQueue");
        if (queue == null || queue.length() < 2) return false;
        String selectedID = WidgetBridgePlugin.preferences(context).getString(WidgetBridgePlugin.SELECTED_UP_NEXT_ID, null);
        int index = -1;
        for (int i = 0; i < queue.length(); i++) {
            if (selectedID != null && selectedID.equals(queue.optJSONObject(i).optString("id", ""))) {
                index = i;
                break;
            }
        }
        return index < 0 || index + 1 < queue.length();
    }

    private static boolean hasPreviousUpNext(Context context, JSONObject snapshot) {
        JSONArray queue = snapshot.optJSONArray("upNextQueue");
        if (queue == null || queue.length() < 2) return false;
        String selectedID = WidgetBridgePlugin.preferences(context).getString(WidgetBridgePlugin.SELECTED_UP_NEXT_ID, null);
        if (selectedID == null) return false;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject event = queue.optJSONObject(i);
            if (event != null && selectedID.equals(event.optString("id", ""))) return i > 0;
        }
        return false;
    }

    private static void advanceUpNext(Context context, int direction) {
        JSONObject snapshot = readSnapshot(context);
        JSONArray queue = snapshot.optJSONArray("upNextQueue");
        if (queue == null || queue.length() == 0) {
            WidgetBridgePlugin.preferences(context).edit().remove(WidgetBridgePlugin.SELECTED_UP_NEXT_ID).apply();
            return;
        }
        String selectedID = WidgetBridgePlugin.preferences(context).getString(WidgetBridgePlugin.SELECTED_UP_NEXT_ID, null);
        int current = -1;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject candidate = queue.optJSONObject(i);
            if (candidate != null && selectedID != null && selectedID.equals(candidate.optString("id", ""))) {
                current = i;
                break;
            }
        }
        if (current < 0) current = 0;
        int next = Math.max(0, Math.min(queue.length() - 1, current + (direction >= 0 ? 1 : -1)));
        JSONObject event = queue.optJSONObject(next);
        if (event != null) {
            WidgetBridgePlugin.preferences(context).edit()
                .putString(WidgetBridgePlugin.SELECTED_UP_NEXT_ID, event.optString("id", ""))
                .apply();
        }
    }

    private static PendingIntent nextUpNextIntent(Context context) {
        Intent intent = new Intent(context, FastiUpNextWidget.class)
            .setAction(ACTION_NEXT_UP_NEXT)
            .setData(Uri.parse("fasti://widget/up-next-next"));
        return PendingIntent.getBroadcast(
            context,
            52_002,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent previousUpNextIntent(Context context) {
        Intent intent = new Intent(context, FastiUpNextWidget.class)
            .setAction(ACTION_PREVIOUS_UP_NEXT)
            .setData(Uri.parse("fasti://widget/up-next-previous"));
        return PendingIntent.getBroadcast(
            context,
            52_003,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent upNextRefreshIntent(Context context) {
        Intent intent = new Intent(context, FastiUpNextWidget.class)
            .setAction(ACTION_REFRESH_UP_NEXT)
            .setData(Uri.parse("fasti://widget/up-next-refresh"));
        return PendingIntent.getBroadcast(
            context,
            52_001,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void scheduleUpNextRefresh(Context context, long at) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null || at <= System.currentTimeMillis()) return;
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, upNextRefreshIntent(context));
    }

    private static void cancelUpNextRefresh(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms != null) alarms.cancel(upNextRefreshIntent(context));
    }

    private static PendingIntent openAppIntent(Context context, int requestCode, String kind) {
        String destination = "focus".equals(kind) ? "fasti://widget/pomodoro" : "fasti://widget";
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(destination), context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 10_000 + requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Android identifies PendingIntents by action, data, component, and request
     * code. Make every widget control unique so a stale pause/reset intent can
     * never be reused as a Start action after a widget redraw.
     */
    static PendingIntent focusActionIntent(Context context, int widgetId, String action, int offset) {
        Intent intent = new Intent(context, FastiFocusWidget.class)
            .setAction(action)
            .setComponent(new ComponentName(context, FastiFocusWidget.class))
            .setPackage(context.getPackageName())
            .setData(Uri.parse("fasti://widget/action/" + widgetId + "/" + action))
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        return PendingIntent.getBroadcast(
            context,
            40_000 + widgetId * 10 + offset,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static void startFocus(Context context) {
        long now = System.currentTimeMillis();
        JSONObject snapshot = readSnapshot(context);
        JSONObject focus = snapshot.optJSONObject("focus");
        if (focus == null) focus = new JSONObject();
        long duration = Math.max(1L, focusDuration(focus, "work"));
        long endAt = focus.optLong("endAt", 0L);
        if ("running".equals(focus.optString("status", "idle")) && endAt > now) {
            updateFocusNow(context);
            WidgetBridgePlugin.queueAction(context, "startFocus", Math.max(1L, endAt - focus.optLong("durationMs", duration)));
            schedulePomodoroRefresh(context, endAt);
            PomodoroForegroundService.sync(context);
            return;
        }
        try {
            focus.put("status", "running");
            focus.put("phase", "work");
            focus.put("durationMs", duration);
            focus.put("remainingMs", duration);
            focus.put("endAt", now + duration);
            focus.put("completedWorkCycles", 0);
            focus.put("updatedAt", now);
            snapshot.put("focus", focus);
        } catch (JSONException ignored) {
            return;
        }
        WidgetBridgePlugin.preferences(context).edit()
            .putString(WidgetBridgePlugin.SNAPSHOT, snapshot.toString())
            .commit();
        updateFocusNow(context);
        WidgetBridgePlugin.queueAction(context, "startFocus", now);
        schedulePomodoroRefresh(context, now + duration);
        PomodoroForegroundService.sync(context);
    }

    /**
     * The foreground service owns the native timer boundary while the app is
     * asleep. Move to the next phase before re-rendering so RemoteViews never
     * leaves its Chronometer counting below zero.
     */
    static boolean completeFocusIfDue(Context context, long now) {
        JSONObject snapshot = readSnapshot(context);
        JSONObject focus = snapshot.optJSONObject("focus");
        if (focus == null || !"running".equals(focus.optString("status", "idle"))) return false;

        long endAt = focus.optLong("endAt", 0L);
        if (endAt <= 0L || endAt > now) return false;

        String phase = focus.optString("phase", "work");
        boolean completedWork = "work".equals(phase);
        int completedCycles = Math.max(0, focus.optInt("completedWorkCycles", 0));
        if (completedWork) completedCycles++;
        int cyclesBeforeLongBreak = Math.max(1, focus.optInt("cyclesBeforeLongBreak", 4));
        String nextPhase;
        if (completedWork) {
            nextPhase = completedCycles % cyclesBeforeLongBreak == 0 ? "longBreak" : "shortBreak";
        } else {
            nextPhase = "work";
        }
        long duration = focusDuration(focus, nextPhase);

        try {
            focus.put("status", "running");
            focus.put("phase", nextPhase);
            focus.put("completedWorkCycles", completedCycles);
            focus.put("durationMs", duration);
            focus.put("remainingMs", duration);
            focus.put("endAt", now + duration);
            focus.put("updatedAt", endAt);
            snapshot.put("focus", focus);
        } catch (JSONException ignored) {
            return false;
        }

        WidgetBridgePlugin.preferences(context).edit()
            .putString(WidgetBridgePlugin.SNAPSHOT, snapshot.toString())
            .commit();
        // Queue the precise old boundary; widgetActions.ts replays it via the
        // same Pomodoro tick function used by the main app.
        WidgetBridgePlugin.queueAction(context, "completeFocus", endAt);
        schedulePomodoroRefresh(context, now + duration);
        return true;
    }

    private static void applyFocusAction(Context context, String action) {
        long now = System.currentTimeMillis();
        JSONObject snapshot = readSnapshot(context);
        JSONObject focus = snapshot.optJSONObject("focus");
        if (focus == null) focus = new JSONObject();

        String status = focus.optString("status", "idle");
        String phase = focus.optString("phase", "work");
        long endAt = focus.optLong("endAt", 0L);
        long fallbackDuration = focusDuration(focus, phase);
        long remaining = "running".equals(status) && endAt > now
            ? endAt - now
            : Math.max(0L, focus.optLong("remainingMs", focus.optLong("durationMs", fallbackDuration)));

        try {
            if ("toggleFocusPause".equals(action)) {
                if ("running".equals(status) && remaining > 0L) {
                    focus.put("status", "paused");
                    focus.put("durationMs", remaining);
                    focus.put("remainingMs", remaining);
                    focus.remove("endAt");
                    cancelPomodoroRefresh(context);
                } else if ("paused".equals(status) && remaining > 0L) {
                    focus.put("status", "running");
                    focus.put("durationMs", remaining);
                    focus.put("remainingMs", remaining);
                    focus.put("endAt", now + remaining);
                    schedulePomodoroRefresh(context, now + remaining);
                }
            } else if ("skipFocus".equals(action)) {
                int completedCycles = Math.max(0, focus.optInt("completedWorkCycles", 0));
                int cyclesBeforeLongBreak = Math.max(1, focus.optInt("cyclesBeforeLongBreak", 4));
                String nextPhase;
                if ("idle".equals(status)) {
                    nextPhase = "work";
                } else if ("work".equals(phase)) {
                    nextPhase = completedCycles > 0 && completedCycles % cyclesBeforeLongBreak == 0
                        ? "longBreak"
                        : "shortBreak";
                } else {
                    nextPhase = "work";
                }
                long duration = focusDuration(focus, nextPhase);
                focus.put("status", "running");
                focus.put("phase", nextPhase);
                focus.put("completedWorkCycles", completedCycles);
                focus.put("durationMs", duration);
                focus.put("remainingMs", duration);
                focus.put("endAt", now + duration);
                schedulePomodoroRefresh(context, now + duration);
            } else if ("resetFocus".equals(action)) {
                long duration = focusDuration(focus, "work");
                focus.put("status", "idle");
                focus.put("phase", "work");
                focus.put("completedWorkCycles", 0);
                focus.put("durationMs", duration);
                focus.put("remainingMs", duration);
                focus.remove("endAt");
                cancelPomodoroRefresh(context);
            }
            focus.put("updatedAt", now);
            snapshot.put("focus", focus);
            WidgetBridgePlugin.preferences(context).edit()
                .putString(WidgetBridgePlugin.SNAPSHOT, snapshot.toString())
                // RemoteViews rereads this record immediately below. Commit
                // synchronously so every control can redraw before app/service
                // reconciliation starts.
                .commit();
        } catch (JSONException ignored) {
            // Queue the action even if the cached widget snapshot is malformed. The app can still reconcile it.
        }
        updateFocusNow(context);
        WidgetBridgePlugin.queueAction(context, action, now);
        PomodoroForegroundService.sync(context);
    }

    private static long focusDuration(JSONObject focus, String phase) {
        long seconds;
        if ("shortBreak".equals(phase)) {
            seconds = focus.has("shortBreakSeconds") ? focus.optLong("shortBreakSeconds", 300L) : focus.optLong("shortBreakMinutes", 5L) * 60L;
        } else if ("longBreak".equals(phase)) {
            seconds = focus.has("longBreakSeconds") ? focus.optLong("longBreakSeconds", 900L) : focus.optLong("longBreakMinutes", 15L) * 60L;
        } else {
            seconds = focus.has("workSeconds") ? focus.optLong("workSeconds", 1_500L) : focus.optLong("workMinutes", 25L) * 60L;
        }
        return Math.max(1L, seconds) * 1_000L;
    }

    private static String formatDuration(long durationMs) {
        long totalSeconds = Math.max(0L, durationMs) / 1_000L;
        return String.format(Locale.US, "%d:%02d", totalSeconds / 60L, totalSeconds % 60L);
    }

    private static void schedulePomodoroRefresh(Context context, long endAt) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null || endAt <= System.currentTimeMillis()) return;
        Intent refresh = new Intent(context, FastiFocusWidget.class);
        refresh.setAction(ACTION_REFRESH_POMODORO);
        PendingIntent pending = PendingIntent.getBroadcast(
            context,
            30_001,
            refresh,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAt + 500L, pending);
    }

    private static void cancelPomodoroRefresh(Context context) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        Intent refresh = new Intent(context, FastiFocusWidget.class);
        refresh.setAction(ACTION_REFRESH_POMODORO);
        PendingIntent pending = PendingIntent.getBroadcast(
            context,
            30_001,
            refresh,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        manager.cancel(pending);
        pending.cancel();
    }

    private static int parseColor(String value, int fallback) {
        try {
            return Color.parseColor(value);
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private static final class Palette {
        final int background;
        final int text;
        final int muted;
        final int accent;

        private Palette(int background, int text, int muted, int accent) {
            this.background = background;
            this.text = text;
            this.muted = muted;
            this.accent = accent;
        }

        static Palette from(Context context, JSONObject appearance) {
            String mode = appearance == null ? "system" : appearance.optString("mode", "system");
            boolean dark = "dark".equals(mode) || ("system".equals(mode)
                && (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
            int background = parseColor(appearance == null ? null : appearance.optString(dark ? "darkBackground" : "lightBackground"), dark ? 0xFF101016 : 0xFFF8F8FC);
            int text = parseColor(appearance == null ? null : appearance.optString(dark ? "darkText" : "lightText"), dark ? Color.WHITE : 0xFF171720);
            int muted = parseColor(appearance == null ? null : appearance.optString(dark ? "darkMuted" : "lightMuted"), dark ? 0xFFAAAAB8 : 0xFF686876);
            int accent = parseColor(appearance == null ? null : appearance.optString("accentStart"), 0xFF7761FF);
            return new Palette(background, text, muted, accent);
        }
    }
}
