package com.getfasti.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.content.pm.PackageManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Android's dependable lock-screen equivalent for iOS's calendar Live Activity.
 * This is an ordinary, silent ongoing notification (not a promoted Live Update):
 * scheduled calendar events are ambient and Android explicitly excludes them
 * from Live Update promotion. */
final class EventLockScreenNotification {
    static final String ACTION_REFRESH = "com.getfasti.app.event.REFRESH_LOCK_SCREEN";
    static final String ACTION_NEXT = "com.getfasti.app.event.NEXT_LOCK_SCREEN";
    static final String ACTION_PREVIOUS = "com.getfasti.app.event.PREVIOUS_LOCK_SCREEN";
    static final String ACTION_BOOT = "com.getfasti.app.event.RESTORE_LOCK_SCREEN";
    static final String NATIVE_SURFACES_ENABLED = "fasti.nativeSurfacesEnabled.v1";
    private static final String CHANNEL_ID = "fasti_event_lock_screen_v1";
    private static final int NOTIFICATION_ID = 73_010;
    private static final int ALARM_REQUEST = 73_011;
    private static final String SELECTED_ID = WidgetBridgePlugin.SELECTED_UP_NEXT_ID;

    private EventLockScreenNotification() {}

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.event_lock_screen_channel),
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription(context.getString(R.string.event_lock_screen_channel_description));
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    static void reconcile(Context context) {
        ensureChannel(context);
        cancelBoundaryAlarm(context);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        JSONObject snapshot = FastiWidgetProvider.readSnapshot(context);
        if (!WidgetBridgePlugin.preferences(context).getBoolean(NATIVE_SURFACES_ENABLED, true)
            || !cardEnabledToday(snapshot)) {
            manager.cancel(NOTIFICATION_ID);
            return;
        }
        if ((Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            || !androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            manager.cancel(NOTIFICATION_ID);
            return;
        }

        List<Event> events = events(snapshot.optJSONArray("upNextQueue"));
        long now = System.currentTimeMillis();
        scheduleNextBoundary(context, events, now);
        if (events.isEmpty()) {
            manager.cancel(NOTIFICATION_ID);
            return;
        }

        String selectedId = WidgetBridgePlugin.preferences(context).getString(SELECTED_ID, null);
        int selected = indexOf(events, selectedId);
        if (selected < 0 || events.get(selected).endAt <= now) selected = firstNotEnded(events, now);
        if (selected < 0) {
            manager.cancel(NOTIFICATION_ID);
            return;
        }
        Event event = events.get(selected);
        boolean current = event.startAt <= now && now < event.endAt;
        if (event.id != null) {
            WidgetBridgePlugin.preferences(context).edit().putString(SELECTED_ID, event.id).apply();
        }

        String title = context.getString(current ? R.string.event_lock_screen_now : R.string.event_lock_screen_up_next, event.title);
        String range = eventRange(context, event);
        String location = event.location;
        String body = location == null || location.trim().isEmpty()
            ? range
            : context.getString(R.string.event_lock_screen_location, range, location.trim());
        String timing = current
            ? context.getString(R.string.event_lock_screen_time_left)
            : context.getString(R.string.event_lock_screen_starts_in);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_my_calendar)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setSubText(timing)
            .setContentIntent(openAppIntent(context))
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setSilent(true)
            .addAction(android.R.drawable.ic_media_previous, context.getString(R.string.event_lock_screen_previous), actionIntent(context, ACTION_PREVIOUS, 1));

        if (current) {
            long leftMs = Math.max(0L, event.endAt - now);
            builder.setWhen(SystemClock.elapsedRealtime() + leftMs).setUsesChronometer(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) builder.setChronometerCountDown(true);
        } else if (event.startAt > now) {
            long untilMs = event.startAt - now;
            builder.setWhen(SystemClock.elapsedRealtime() + untilMs).setUsesChronometer(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) builder.setChronometerCountDown(true);
        }
        builder.addAction(android.R.drawable.ic_media_next, context.getString(R.string.event_lock_screen_next), actionIntent(context, ACTION_NEXT, 2));
        manager.notify(NOTIFICATION_ID, builder.build());
    }

    static void shift(Context context, int direction) {
        JSONObject snapshot = FastiWidgetProvider.readSnapshot(context);
        List<Event> events = events(snapshot.optJSONArray("upNextQueue"));
        if (events.isEmpty()) {
            reconcile(context);
            return;
        }
        String selectedId = WidgetBridgePlugin.preferences(context).getString(SELECTED_ID, null);
        int current = indexOf(events, selectedId);
        if (current < 0) current = firstNotEnded(events, System.currentTimeMillis());
        if (current < 0) current = 0;
        int next = Math.max(0, Math.min(events.size() - 1, current + (direction >= 0 ? 1 : -1)));
        String nextId = events.get(next).id;
        if (nextId != null) WidgetBridgePlugin.preferences(context).edit().putString(SELECTED_ID, nextId).apply();
        reconcile(context);
    }

    private static PendingIntent actionIntent(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, EventLockScreenReceiver.class)
            .setAction(action)
            .setData(Uri.parse("fasti://event-lock-screen/" + requestCode));
        return PendingIntent.getBroadcast(context, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent openAppIntent(Context context) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("fasti://widget"), context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 73_012, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleNextBoundary(Context context, List<Event> events, long now) {
        long boundary = Long.MAX_VALUE;
        for (Event event : events) {
            if (event.startAt > now) boundary = Math.min(boundary, event.startAt);
            if (event.endAt > now) boundary = Math.min(boundary, event.endAt);
        }
        if (boundary == Long.MAX_VALUE) return;
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        PendingIntent pending = actionIntent(context, ACTION_REFRESH, ALARM_REQUEST);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, boundary, pending);
    }

    private static void cancelBoundaryAlarm(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms != null) alarms.cancel(actionIntent(context, ACTION_REFRESH, ALARM_REQUEST));
    }

    private static boolean cardEnabledToday(JSONObject snapshot) {
        JSONObject card = snapshot.optJSONObject("lockScreenEventCard");
        if (card == null || !card.optBoolean("enabled", true)) return false;
        java.util.Calendar calendar = java.util.Calendar.getInstance();
        int day = calendar.get(java.util.Calendar.DAY_OF_WEEK);
        String key = (day == java.util.Calendar.SATURDAY || day == java.util.Calendar.SUNDAY) ? "weekends" : "weekdays";
        return card.optBoolean(key, true);
    }

    private static List<Event> events(JSONArray queue) {
        List<Event> result = new ArrayList<>();
        if (queue == null) return result;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item == null) continue;
            long start = timestamp(item, "startAt", "date", "start");
            long end = timestamp(item, "endAt", "date", "end");
            if (start <= 0L || end <= start) continue;
            Event event = new Event(
                item.optString("id", ""),
                item.optString("title", "Event"),
                item.optString("date", ""),
                item.optString("start", ""),
                item.optString("end", ""),
                item.optString("location", ""),
                start,
                end
            );
            result.add(event);
        }
        java.util.Collections.sort(result, (left, right) -> Long.compare(left.startAt, right.startAt));
        return result;
    }

    private static long timestamp(JSONObject item, String epochKey, String dateKey, String timeKey) {
        long epoch = item.optLong(epochKey, 0L);
        if (epoch > 0L) return epoch;
        String date = item.optString(dateKey, "");
        String time = item.optString(timeKey, "");
        if (date.isEmpty() || time.isEmpty()) return 0L;
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
        parser.setLenient(false);
        try { Date parsed = parser.parse(date + " " + time); return parsed == null ? 0L : parsed.getTime(); }
        catch (ParseException ignored) { return 0L; }
    }

    private static int indexOf(List<Event> events, String id) {
        if (id == null || id.isEmpty()) return -1;
        for (int i = 0; i < events.size(); i++) if (id.equals(events.get(i).id)) return i;
        return -1;
    }

    private static int firstNotEnded(List<Event> events, long now) {
        for (int i = 0; i < events.size(); i++) if (events.get(i).endAt > now) return i;
        return -1;
    }

    private static String eventRange(Context context, Event event) {
        String dateLabel = "";
        if (!event.date.isEmpty()) {
            SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            parser.setLenient(false);
            try {
                Date date = parser.parse(event.date);
                if (date != null && !android.text.format.DateUtils.isToday(date.getTime())) {
                    dateLabel = java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM).format(date) + " · ";
                }
            } catch (ParseException ignored) { /* Keep a useful time even for malformed optional dates. */ }
        }
        return dateLabel + event.start + " – " + event.end;
    }

    private static final class Event {
        final String id, title, date, start, end, location;
        final long startAt, endAt;
        Event(String id, String title, String date, String start, String end, String location, long startAt, long endAt) {
            this.id = id; this.title = title; this.date = date; this.start = start; this.end = end;
            this.location = location; this.startAt = startAt; this.endAt = endAt;
        }
    }

}
