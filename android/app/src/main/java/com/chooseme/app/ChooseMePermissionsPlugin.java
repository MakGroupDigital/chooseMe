package com.chooseme.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ChooseMePermissions")
public final class ChooseMePermissionsPlugin extends Plugin {
    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("chooseme_permission_history_v1", Context.MODE_PRIVATE);
    }

    private String inspect(Activity activity, String key, String permission) {
        if (ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED) {
            // This durable flag records an observed actual grant, never grants permission.
            if (!prefs().getBoolean(key, false)) prefs().edit().putBoolean(key, true).apply();
            return "granted";
        }
        if (prefs().getBoolean(key, false) || ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)) {
            return "denied";
        }
        return "prompt";
    }

    @PluginMethod
    public void status(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) { call.reject("UNAVAILABLE"); return; }
        activity.runOnUiThread(() -> {
            JSObject result = new JSObject();
            result.put("camera", inspect(activity, "camera", Manifest.permission.CAMERA));
            result.put("microphone", inspect(activity, "microphone", Manifest.permission.RECORD_AUDIO));
            // System picker: does not need a broad storage/gallery permission.
            result.put("storage", "picker");
            // ChooseMe currently does not request device location or implement native push.
            result.put("location", "unsupported");
            result.put("notifications", "unsupported");
            call.resolve(result);
        });
    }

    @PluginMethod
    public void noteAttempt(PluginCall call) {
        String type = call.getString("type");
        if (!"camera".equals(type) && !"microphone".equals(type)) { call.reject("INVALID_TYPE"); return; }
        // Called only after a user-triggered actual capture attempt. No prompt.
        prefs().edit().putBoolean(type, true).apply();
        call.resolve();
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) { call.reject("UNAVAILABLE"); return; }
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", activity.getPackageName(), null)));
                JSObject result=new JSObject(); result.put("opened",true);call.resolve(result);
            } catch (RuntimeException ignored) {
                JSObject result=new JSObject();result.put("opened",false);call.resolve(result);
            }
        });
    }
}
