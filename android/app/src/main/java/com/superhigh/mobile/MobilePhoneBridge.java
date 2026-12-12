package com.superhigh.mobile;

import android.app.Activity;
import android.content.Intent;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

final class MobilePhoneBridge {
    private final Activity activity;
    MobilePhoneBridge(Activity activity) { this.activity=activity; }
    @JavascriptInterface public String status() {
        try { return MobilePhoneService.status(activity).toString(); }
        catch (Exception error) { return "{}"; }
    }
    @JavascriptInterface public void settings() {
        activity.runOnUiThread(() -> activity.startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
    }
}
