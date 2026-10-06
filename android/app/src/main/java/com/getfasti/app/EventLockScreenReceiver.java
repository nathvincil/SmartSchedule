package com.getfasti.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Handles event boundary refreshes, lock-screen arrow actions, and alarm restore. */
public final class EventLockScreenReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (EventLockScreenNotification.ACTION_NEXT.equals(action)) {
            EventLockScreenNotification.shift(context, 1);
        } else if (EventLockScreenNotification.ACTION_PREVIOUS.equals(action)) {
            EventLockScreenNotification.shift(context, -1);
        } else if (EventLockScreenNotification.ACTION_REFRESH.equals(action)) {
            EventLockScreenNotification.reconcile(context);
        }
    }
}
