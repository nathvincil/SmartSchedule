package com.getfasti.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "WidgetBridge")
public class WidgetBridgePlugin extends Plugin {
    static final String PREFERENCES = "fasti_home_widgets";
    static final String SNAPSHOT = "fasti.widgetSnapshot.v1";
    static final String PENDING_FOCUS_AT = "pending_focus_at";
    static final String PENDING_FOCUS_ACTIONS = "pending_focus_actions_v1";
    static final String SELECTED_UP_NEXT_ID = "selected_up_next_id";

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    static synchronized void queueAction(Context context, String type, long at) {
        SharedPreferences prefs = preferences(context);
        JSONArray actions = readActions(prefs.getString(PENDING_FOCUS_ACTIONS, "[]"));
        long legacyAt = prefs.getLong(PENDING_FOCUS_AT, 0L);
        try {
            if (legacyAt > 0L) {
                JSONObject legacy = new JSONObject();
                legacy.put("type", "startFocus");
                legacy.put("at", legacyAt);
                actions.put(legacy);
            }
            JSONObject action = new JSONObject();
            action.put("type", type);
            action.put("at", at);
            actions.put(action);
        } catch (JSONException ignored) {
            return;
        }

        JSONArray capped = new JSONArray();
        int start = Math.max(0, actions.length() - 20);
        for (int index = start; index < actions.length(); index++) {
            JSONObject action = actions.optJSONObject(index);
            if (action != null) capped.put(action);
        }
        prefs.edit()
            .putString(PENDING_FOCUS_ACTIONS, capped.toString())
            .remove(PENDING_FOCUS_AT)
            .apply();
    }

    private static synchronized JSONArray takePendingActions(Context context) {
        SharedPreferences prefs = preferences(context);
        JSONArray actions = readActions(prefs.getString(PENDING_FOCUS_ACTIONS, "[]"));
        long legacyAt = prefs.getLong(PENDING_FOCUS_AT, 0L);
        if (legacyAt > 0L) {
            JSONObject legacy = new JSONObject();
            try {
                legacy.put("type", "startFocus");
                legacy.put("at", legacyAt);
                actions.put(legacy);
            } catch (JSONException ignored) {
                // Keep any already-queued controls consumable.
            }
        }
        prefs.edit().remove(PENDING_FOCUS_ACTIONS).remove(PENDING_FOCUS_AT).apply();
        return actions;
    }

    private static JSONArray readActions(String json) {
        try {
            return new JSONArray(json == null ? "[]" : json);
        } catch (JSONException ignored) {
            return new JSONArray();
        }
    }

    /**
     * A widget action can happen while Capacitor still holds an older snapshot.
     * Preserve the native focus state whenever it was modified more recently.
     */
    private static String mergePreservingNewerFocus(Context context, String incoming) {
        try {
            JSONObject incomingRoot = new JSONObject(incoming);
            String existing = preferences(context).getString(SNAPSHOT, null);
            if (existing == null || existing.isEmpty()) return incoming;
            JSONObject storedRoot = new JSONObject(existing);
            JSONObject storedFocus = storedRoot.optJSONObject("focus");
            JSONObject incomingFocus = incomingRoot.optJSONObject("focus");
            // A remote-widget action can start, pause, skip, or reset a timer
            // before Capacitor has consumed the matching native action. While
            // that hand-off is pending, the native snapshot is authoritative:
            // otherwise an older web export can revive a timer that was just
            // reset and leave the lock-screen notification running.
            boolean nativeActionAwaitingImport = storedFocus != null
                && hasPendingActions(context);
            if (nativeActionAwaitingImport || focusUpdatedAt(storedFocus) > focusUpdatedAt(incomingFocus)) {
                incomingRoot.put("focus", storedFocus);
            }
            return incomingRoot.toString();
        } catch (JSONException ignored) {
            return incoming;
        }
    }

    private static long focusUpdatedAt(JSONObject focus) {
        return focus == null ? 0L : focus.optLong("updatedAt", 0L);
    }

    private static boolean isActiveFocus(JSONObject focus) {
        if (focus == null) return false;
        String status = focus.optString("status", "idle");
        return "running".equals(status) || "paused".equals(status);
    }

    private static boolean hasPendingActions(Context context) {
        SharedPreferences prefs = preferences(context);
        return prefs.getLong(PENDING_FOCUS_AT, 0L) > 0L
            || readActions(prefs.getString(PENDING_FOCUS_ACTIONS, "[]")).length() > 0;
    }

    @PluginMethod
    public void setSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.isEmpty()) {
            call.reject("Missing widget snapshot");
            return;
        }
        String merged = mergePreservingNewerFocus(getContext(), json);
        preferences(getContext()).edit().putString(SNAPSHOT, merged).apply();
        PomodoroForegroundService.sync(getContext());
        FastiWidgetProvider.updateAll(getContext());
        EventLockScreenNotification.reconcile(getContext());
        call.resolve();
    }

    @PluginMethod
    public void reload(PluginCall call) {
        PomodoroForegroundService.sync(getContext());
        FastiWidgetProvider.updateAll(getContext());
        EventLockScreenNotification.reconcile(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setLockScreenWidgetsEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing enabled state");
            return;
        }
        preferences(getContext()).edit()
            .putBoolean(EventLockScreenNotification.NATIVE_SURFACES_ENABLED, enabled)
            .apply();
        if (enabled) {
            PomodoroForegroundService.sync(getContext());
            FastiWidgetProvider.updateAll(getContext());
        } else {
            stopService(getContext(), PomodoroForegroundService.class);
        }
        EventLockScreenNotification.reconcile(getContext());
        call.resolve();
    }

    private static void stopService(Context context, Class<?> service) {
        context.stopService(new android.content.Intent(context, service));
    }

    @PluginMethod
    public void getPendingActions(PluginCall call) {
        JSONArray pending = takePendingActions(getContext());
        JSArray actions = new JSArray();
        for (int index = 0; index < pending.length(); index++) {
            JSONObject pendingAction = pending.optJSONObject(index);
            if (pendingAction == null) continue;
            JSObject action = new JSObject();
            action.put("type", pendingAction.optString("type", ""));
            action.put("at", pendingAction.optLong("at", 0L));
            actions.put(action);
        }
        JSObject result = new JSObject();
        result.put("actions", actions);
        call.resolve(result);
    }
}
