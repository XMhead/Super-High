package com.superhigh.mobile;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.content.Intent;
import android.speech.RecognizerIntent;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import org.json.JSONObject;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;
import java.util.ArrayList;
import java.util.Locale;
import android.database.ContentObserver;
import android.os.Handler;
import android.os.Looper;

public class MainActivity extends BridgeActivity {
    private ContentObserver usbObserver;
    private MobilePairingBridge pairingBridge;
    private final ActivityResultLauncher<ScanOptions> pairingScanner =
        registerForActivityResult(new ScanContract(), result -> {
            if (pairingBridge != null) pairingBridge.scanResult(result.getContents());
        });

    void launchPairingScanner() {
        pairingScanner.launch(new ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setOrientationLocked(false)
            .setBeepEnabled(false)
            .setPrompt("扫描电脑上的 Super High 配对二维码"));
    }

    protected boolean isDebugSession() { return false; }

    static boolean sameOrigin(Uri page, String address) {
        Uri base = Uri.parse(address);
        return java.util.Objects.equals(base.getScheme(), page.getScheme())
            && java.util.Objects.equals(base.getAuthority(), page.getAuthority());
    }

    private void openLocalConnection(WebView view, JSONObject saved, String lanUrl) throws org.json.JSONException {
        String adbUrl = saved.getString("baseUrl");
        String fragment = "baseUrl=" + Uri.encode(lanUrl.isEmpty() ? adbUrl : lanUrl)
            + "&token=" + Uri.encode(saved.getString("token")) + "&recovery=1";
        if (!lanUrl.isEmpty()) fragment += "&fallbackUrl=" + Uri.encode(adbUrl);
        String url = bridge.getLocalUrl() + "/?connection=" + Uri.encode(saved.optString("generation")) + "#" + fragment;
        view.post(() -> {
            if (!isDestroyed()) view.loadUrl(url);
        });
    }

    private void recoverConnection(WebView view, Uri failedUrl) {
        if (pairingBridge != null && pairingBridge.recover(failedUrl)) return;
        // Local assets stay available when ADB reverse or the computer disappears.
        // Only recover our saved Host page, never failed assets or unrelated navigation.
        try {
            android.os.Bundle response = getContentResolver().call(
                Uri.parse("content://com.superhigh.mobile.usb"), "connection", null, null);
            JSONObject saved = new JSONObject(response.getString("connection", "{}"));
            String lanUrl = saved.isNull("lanUrl") ? "" : saved.getString("lanUrl");
            if (failedUrl.getPath() == null || !failedUrl.getPath().startsWith("/mobile/")) return;
            if (!sameOrigin(failedUrl, saved.getString("baseUrl"))
                    && (lanUrl.isEmpty() || !sameOrigin(failedUrl, lanUrl))) return;
            openLocalConnection(view, saved, lanUrl);
        } catch (Exception ignored) { /* Leave unrelated navigation to Capacitor. */ }
    }

    private void loadUsbConnection() {
        if (bridge == null || isDestroyed()) return;
        if (pairingBridge != null && pairingBridge.hasPairing()) return;
        try {
            android.os.Bundle response = getContentResolver().call(
                Uri.parse("content://com.superhigh.mobile.usb"), "connection", null, null);
            JSONObject saved = new JSONObject(response.getString("connection", "{}"));
            String lanUrl = saved.isNull("lanUrl") ? "" : saved.getString("lanUrl");
            if (!lanUrl.isEmpty()) {
                openLocalConnection(bridge.getWebView(), saved, lanUrl);
                return;
            }
            String url = saved.getString("baseUrl") + "/mobile/#" +
                "token=" + Uri.encode(saved.getString("token"));
            bridge.getWebView().loadUrl(url);
        } catch (Exception ignored) { /* The ordinary LAN connection remains available. */ }
    }
    private static final int VOICE_REQUEST = 47031;
    private int voiceActivityCode = VOICE_REQUEST;
    private String voiceRequestId;
    private String voicePageUrl;
    private ValueCallback<Uri[]> pendingFileCallback;
    private MobileApkUpdater apkUpdater;
    private MobileNoticeBridge noticeBridge;
    private MobileMediaShare mediaShare;

    @Override
    protected void load() {
        // BridgeActivity has inflated the WebView; register before Bridge loads its first page.
        WebView webView = findViewById(com.getcapacitor.android.R.id.webview);
        webView.getSettings().setJavaScriptEnabled(true);
        // The mobile workspace is loaded from the paired computer, beyond Capacitor's initial origin.
        webView.addJavascriptInterface(new MobileVoiceBridge(), "SuperHighVoice");
        pairingBridge = new MobilePairingBridge(this, webView, isDebugSession());
        webView.addJavascriptInterface(pairingBridge, "SuperHighPairing");
        apkUpdater = new MobileApkUpdater(this, webView);
        webView.addJavascriptInterface(apkUpdater, "SuperHighApkUpdate");
        mediaShare = new MobileMediaShare(this, webView);
        if (!isDebugSession()) webView.addJavascriptInterface(new MobilePhoneBridge(this), "SuperHighPhone");
        if (!isDebugSession()) {
            noticeBridge = new MobileNoticeBridge(this);
            webView.addJavascriptInterface(noticeBridge, "SuperHighNotify");
            noticeBridge.requestPermission();
        }
        super.load();
        // The local connection page and the computer-hosted workspace share this WebView.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean pending;

            @Override public void handleOnBackPressed() {
                if (pending) return;
                pending = true;
                webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('superhigh:back', { cancelable: true }))",
                    result -> {
                        pending = false;
                        if ("false".equals(result) || isFinishing() || isDestroyed()) return;
                        // At the chat root, let Android perform its normal back action.
                        setEnabled(false);
                        try {
                            getOnBackPressedDispatcher().onBackPressed();
                        } finally {
                            setEnabled(true);
                        }
                    });
            }
        });
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) recoverConnection(view, request.getUrl());
            }
        });
        if (isDebugSession()) WebView.setWebContentsDebuggingEnabled(true);
        usbObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override public void onChange(boolean selfChange) { loadUsbConnection(); }
        };
        getContentResolver().registerContentObserver(Uri.parse("content://com.superhigh.mobile.usb/connection"), false, usbObserver);
        webView.post(this::loadUsbConnection);
        webView.post(this::hideStatusBar);
        bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = callback;
                String pageUrl = view.getUrl();
                return super.onShowFileChooser(view, result -> {
                    if (pendingFileCallback != callback) return;
                    pendingFileCallback = null;
                    callback.onReceiveValue(!isDestroyed() && pageUrl != null && pageUrl.equals(view.getUrl()) ? result : null);
                }, params);
            }
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (noticeBridge == null || intent == null) return;
        String noticeId = intent.getStringExtra(MobileNoticeBridge.OPEN_SESSION);
        if (noticeId == null || noticeId.isEmpty()) return;
        intent.removeExtra(MobileNoticeBridge.OPEN_SESSION);
        noticeBridge.requestSession(noticeId);
        bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('superhigh:open-notice-session'))", null);
    }

    private void hideStatusBar() {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.statusBars());
    }

    @Override
    public void onResume() {
        super.onResume();
        getWindow().getDecorView().post(this::hideStatusBar);
        if (bridge != null && !isDebugSession()) bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('superhigh:phone-status'))", null);
    }

    private Intent voiceIntent() {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Super High 语音输入");
    }

    private class MobileVoiceBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return voiceIntent().resolveActivity(getPackageManager()) != null;
        }

        @JavascriptInterface
        public void start(String requestId) {
            runOnUiThread(() -> {
                if (voiceRequestId != null || requestId == null || requestId.length() > 100) return;
                voiceRequestId = requestId;
                voicePageUrl = bridge.getWebView().getUrl();
                voiceActivityCode = voiceActivityCode < VOICE_REQUEST + 1000 ? voiceActivityCode + 1 : VOICE_REQUEST;
                try {
                    startActivityForResult(voiceIntent(), voiceActivityCode);
                } catch (Exception error) {
                    finishVoice("error", "", "无法启动系统语音识别，请检查手机是否已启用语音识别服务");
                }
            });
        }

        @JavascriptInterface
        public void cancel(String requestId) {
            runOnUiThread(() -> {
                if (requestId == null || !requestId.equals(voiceRequestId)) return;
                finishActivity(voiceActivityCode);
                finishVoice("cancelled", "", "");
            });
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == MobileApkUpdater.INSTALL_PERMISSION_REQUEST) {
            if (apkUpdater != null) apkUpdater.permissionResult();
            return;
        }
        if (requestCode < VOICE_REQUEST || requestCode > VOICE_REQUEST + 1000) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (requestCode != voiceActivityCode) return;
        if (resultCode != RESULT_OK) {
            finishVoice("cancelled", "", "");
            return;
        }
        ArrayList<String> results = data == null ? null : data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (results == null || results.isEmpty() || results.get(0).trim().isEmpty()) {
            finishVoice("error", "", "没有识别到语音，请重试");
        } else {
            finishVoice("result", results.get(0), "");
        }
    }

    private void finishVoice(String state, String text, String error) {
        if (voiceRequestId == null) return;
        String requestId = voiceRequestId;
        String pageUrl = voicePageUrl;
        voiceRequestId = null;
        voicePageUrl = null;
        if (bridge == null || pageUrl == null || !pageUrl.equals(bridge.getWebView().getUrl())) return;
        try {
            JSONObject detail = new JSONObject();
            detail.put("requestId", requestId);
            detail.put("state", state);
            detail.put("text", text);
            detail.put("error", error);
            bridge.getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('superhigh:voice-result',{detail:" + detail + "}));", null);
        } catch (org.json.JSONException ignored) {
            // All values are plain strings.
        }
    }

    @Override
    public void onDestroy() {
        if (usbObserver != null) getContentResolver().unregisterContentObserver(usbObserver);
        if (pairingBridge != null) pairingBridge.close();
        if (apkUpdater != null) apkUpdater.close();
        if (mediaShare != null) mediaShare.close();
        voiceRequestId = null;
        voicePageUrl = null;
        if (pendingFileCallback != null) { pendingFileCallback.onReceiveValue(null); pendingFileCallback = null; }
        if (bridge != null) bridge.getWebView().removeJavascriptInterface("SuperHighVoice");
        if (bridge != null) bridge.getWebView().removeJavascriptInterface("SuperHighApkUpdate");
        if (bridge != null) bridge.getWebView().removeJavascriptInterface("SuperHighNotify");
        if (bridge != null) bridge.getWebView().removeJavascriptInterface("SuperHighPairing");
        if (bridge != null) bridge.getWebView().removeJavascriptInterface("SuperHighPhone");
        super.onDestroy();
    }
}
