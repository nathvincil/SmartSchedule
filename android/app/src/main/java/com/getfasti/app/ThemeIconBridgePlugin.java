package com.getfasti.app;

import android.content.ComponentName;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "ThemeIconBridge")
public class ThemeIconBridgePlugin extends Plugin {
    private static final String ALIAS_PREFIX = "com.getfasti.app.launcher.";

    @PluginMethod
    public void setIcon(PluginCall call) {
        String theme = call.getString("theme", "default");
        if (theme == null || !theme.matches("^[A-Za-z0-9]+$")) {
            call.reject("Invalid theme icon");
            return;
        }

        String alias = theme.equals("default") ? "DefaultLauncherAlias" : "Theme_" + theme;
        ComponentName target = new ComponentName(getContext().getPackageName(), ALIAS_PREFIX + alias);
        PackageManager manager = getContext().getPackageManager();

        try {
            manager.getActivityInfo(target, PackageManager.MATCH_DISABLED_COMPONENTS);
            List<ComponentName> launcherAliases = launcherAliases(manager);
            boolean alreadyEnabled = manager.getComponentEnabledSetting(target) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                    || (alias.equals("DefaultLauncherAlias") && manager.getComponentEnabledSetting(target) == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT);
            boolean anotherEnabled = launcherAliases.stream().anyMatch(component -> !component.equals(target)
                    && manager.getComponentEnabledSetting(component) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED);
            if (alreadyEnabled && !anotherEnabled) {
                resolve(call, theme, false, true);
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                List<PackageManager.ComponentEnabledSetting> changes = new ArrayList<>();
                for (ComponentName component : launcherAliases) {
                    changes.add(new PackageManager.ComponentEnabledSetting(
                            component,
                            component.equals(target) ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                            PackageManager.DONT_KILL_APP
                    ));
                }
                manager.setComponentEnabledSettings(changes);
            } else {
                manager.setComponentEnabledSetting(target, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
                for (ComponentName component : launcherAliases) {
                    if (!component.equals(target)) {
                        manager.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
                    }
                }
            }
            resolve(call, theme, true, true);
        } catch (Exception error) {
            call.reject("Could not update the app icon", error);
        }
    }

    private List<ComponentName> launcherAliases(PackageManager manager) throws PackageManager.NameNotFoundException {
        PackageInfo info = manager.getPackageInfo(getContext().getPackageName(), PackageManager.GET_ACTIVITIES | PackageManager.MATCH_DISABLED_COMPONENTS);
        List<ComponentName> aliases = new ArrayList<>();
        if (info.activities == null) return aliases;
        for (ActivityInfo activity : info.activities) {
            if (activity.name.startsWith(ALIAS_PREFIX)) aliases.add(new ComponentName(getContext().getPackageName(), activity.name));
        }
        return aliases;
    }

    private void resolve(PluginCall call, String theme, boolean changed, boolean supported) {
        JSObject result = new JSObject();
        result.put("theme", theme);
        result.put("changed", changed);
        result.put("supported", supported);
        call.resolve(result);
    }
}
