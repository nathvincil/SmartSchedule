package com.getfasti.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-arms boundary alarms after reboot, clock adjustment, timezone change, or app update. */
public final class EventLockScreenRestoreReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        EventLockScreenNotification.reconcile(context);
    }
}
