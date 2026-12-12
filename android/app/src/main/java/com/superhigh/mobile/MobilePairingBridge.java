package com.superhigh.mobile;

import android.content.SharedPreferences;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayDeque;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Camera and DNS-SD for the bundled connection page. Device credentials stay in that page. */
final class MobilePairingBridge {
    private static final String LOCAL_URL = "http://localhost/";
    private final MainActivity activity;
    private final WebView view;
    private final SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Discovery discovery;
    private String scanId;

    MobilePairingBridge(MainActivity activity, WebView view, boolean debug) {
        this.activity = activity;
        this.view = view;
        prefs = activity.getSharedPreferences(debug ? "mobile-pairing-debug" : "mobile-pairing", 0);
    }

    boolean hasPairing() {
        return prefs.contains("address");
    }

    boolean recover(Uri failed) {
        String address = prefs.getString("address", null);
        if (address == null || failed.getPath() == null || !failed.getPath().startsWith("/mobile/")) return false;
        String host = Uri.parse(address).getHost();
        // Other desktop windows may serve the same workspace API on another port.
        if (!java.util.Objects.equals(host, failed.getHost())) return false;
        view.post(() -> {
            if (!activity.isDestroyed()) view.loadUrl(LOCAL_URL + "?recover=" + System.nanoTime());
        });
        return true;
    }

    private boolean localPage() {
        String url = view.getUrl();
        return !activity.isDestroyed() && url != null && url.startsWith(LOCAL_URL)
            && "/".equals(Uri.parse(url).getPath());
    }

    @JavascriptInterface public void scan(String id) {
        ui.post(() -> {
            if (!localPage() || scanId != null) return;
            scanId = id;
            try {
                activity.launchPairingScanner();
            } catch (RuntimeException error) {
                scanResult(null);
            }
        });
    }

    void scanResult(String code) {
        String id = scanId;
        scanId = null;
        if (id != null) reply(id, code);
    }

    @JavascriptInterface public void remember(String id, String address) {
        ui.post(() -> {
            if (!localPage()) return;
            Uri endpoint = Uri.parse(address);
            String scheme = endpoint.getScheme();
            boolean valid = ("http".equals(scheme) || "https".equals(scheme))
                && endpoint.getHost() != null && endpoint.getUserInfo() == null;
            reply(id, valid && prefs.edit().putString("address", address).commit());
        });
    }

    @JavascriptInterface public void forget() {
        ui.post(() -> {
            if (localPage()) prefs.edit().remove("address").apply();
        });
    }

    @JavascriptInterface public void discover(String id, String hostId) {
        ui.post(() -> {
            if (!localPage() || !hostId.matches("[a-f0-9]{32}")) return;
            if (discovery != null) discovery.finish();
            discovery = new Discovery(id, hostId);
            discovery.start();
        });
    }

    private void reply(String id, Object value) {
        if (!localPage()) return;
        view.evaluateJavascript("window.dispatchEvent(new CustomEvent('superhigh:pairing-result',{detail:"
            + new JSONArray().put(id).put(value == null ? JSONObject.NULL : value) + "}))", null);
    }

    void close() {
        scanId = null;
        if (discovery != null) discovery.finish();
    }

    private final class Discovery implements NsdManager.DiscoveryListener {
        private final String id;
        private final String instancePrefix;
        private final NsdManager nsd = activity.getSystemService(NsdManager.class);
        private final ArrayDeque<NsdServiceInfo> pending = new ArrayDeque<>();
        private final Runnable timeout = this::finish;
        private final JSONArray addresses = new JSONArray();
        private WifiManager.MulticastLock multicast;
        private boolean resolving;
        private boolean started;
        private boolean finished;

        Discovery(String id, String hostId) {
            this.id = id;
            instancePrefix = "SuperHigh-" + hostId + "-";
        }

        void start() {
            try {
                WifiManager wifi = activity.getApplicationContext().getSystemService(WifiManager.class);
                if (wifi != null && Build.VERSION.SDK_INT < 34) {
                    multicast = wifi.createMulticastLock("superhigh-mobile-pairing");
                    multicast.acquire();
                }
                nsd.discoverServices("_superhigh._tcp.", NsdManager.PROTOCOL_DNS_SD, this);
                started = true;
                ui.postDelayed(timeout, 2400);
            } catch (RuntimeException error) {
                finish();
            }
        }

        @Override public void onDiscoveryStarted(String type) {}
        @Override public void onStartDiscoveryFailed(String type, int code) { ui.post(this::finish); }
        @Override public void onStopDiscoveryFailed(String type, int code) {}
        @Override public void onDiscoveryStopped(String type) {}
        @Override public void onServiceLost(NsdServiceInfo info) {}

        @Override public void onServiceFound(NsdServiceInfo info) {
            if (!info.getServiceName().startsWith(instancePrefix)) return;
            ui.post(() -> {
                if (finished || pending.size() >= 4) return;
                pending.add(info);
                resolveNext();
            });
        }

        private void resolveNext() {
            if (finished || resolving || pending.isEmpty()) return;
            resolving = true;
            try {
                nsd.resolveService(pending.remove(), new NsdManager.ResolveListener() {
                    @Override public void onResolveFailed(NsdServiceInfo info, int code) {
                        ui.post(() -> { resolving = false; resolveNext(); });
                    }

                    @Override public void onServiceResolved(NsdServiceInfo info) {
                        ui.post(() -> {
                            if (finished) return;
                            List<InetAddress> hosts = Build.VERSION.SDK_INT >= 34
                                ? info.getHostAddresses() : java.util.Collections.singletonList(info.getHost());
                            for (InetAddress host : hosts) {
                                if (host instanceof Inet4Address && !host.isLoopbackAddress() && info.getPort() > 0) {
                                    addresses.put("http://" + host.getHostAddress() + ":" + info.getPort());
                                }
                            }
                            if (addresses.length() > 0) finish();
                            else { resolving = false; resolveNext(); }
                        });
                    }
                });
            } catch (RuntimeException error) {
                finish();
            }
        }

        void finish() {
            if (finished) return;
            finished = true;
            ui.removeCallbacks(timeout);
            if (started) {
                try { nsd.stopServiceDiscovery(this); } catch (IllegalArgumentException ignored) {}
            }
            if (multicast != null && multicast.isHeld()) multicast.release();
            if (discovery == this) discovery = null;
            try {
                var saved = activity.getContentResolver().call(
                    Uri.parse("content://com.superhigh.mobile.usb"), "connection", null, null);
                String adb = new JSONObject(saved.getString("connection", "{}")).optString("baseUrl");
                if (adb.startsWith("http://127.0.0.1:")) addresses.put(adb);
            } catch (Exception ignored) { /* ADB bootstrap is optional. */ }
            reply(id, addresses);
        }
    }
}
