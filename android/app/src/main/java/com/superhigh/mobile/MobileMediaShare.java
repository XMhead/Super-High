package com.superhigh.mobile;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.Objects;
import org.json.JSONObject;

final class MobileMediaShare {
    private static final String BRIDGE = "SuperHighMediaShare";
    private final MainActivity activity;
    private final WebView webView;
    private final File cache;
    private boolean busy;

    MobileMediaShare(MainActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        cache = new File(activity.getCacheDir(), "shared-media");
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, BRIDGE, Collections.singleton("*"), this::receive);
        }
    }

    void close() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(webView, BRIDGE);
        }
    }

    private void receive(WebView view, WebMessageCompat message, Uri origin, boolean mainFrame,
                         JavaScriptReplyProxy reply) {
        String pageUrl = view.getUrl();
        if (!mainFrame || pageUrl == null || message.getType() != WebMessageCompat.TYPE_STRING) return;
        Uri page = Uri.parse(pageUrl);
        if (!Objects.equals(origin.getScheme(), page.getScheme()) || !Objects.equals(origin.getAuthority(), page.getAuthority())
                || !"/mobile/".equals(page.getPath())) return;
        String id = "";
        try {
            JSONObject request = new JSONObject(message.getData());
            id = request.getString("id");
            String name = request.getString("name");
            String token = request.getString("token");
            URL url = new URL(request.getString("url"));
            if (!id.matches("[0-9-]{1,24}") || name.isEmpty() || name.equals(".") || name.equals("..")
                    || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0
                    || !url.getProtocol().equals(page.getScheme()) || !url.getHost().equalsIgnoreCase(page.getHost())
                    || url.getUserInfo() != null || !"/api/mobile/files/media".equals(url.getPath()) || token.isEmpty()) {
                throw new IOException("Invalid media share request");
            }
            // Workspaces may use another Host port on the same computer.
            if (busy) {
                respond(reply, id, "正在准备上一个文件，请稍后重试");
                return;
            }
            busy = true;
            String requestId = id;
            new Thread(() -> prepareShare(pageUrl, url, token, name, requestId, reply), "SuperHigh-MediaShare").start();
        } catch (Exception e) {
            respond(reply, id, "无法准备分享文件");
        }
    }

    private void prepareShare(String pageUrl, URL url, String token, String name, String id, JavaScriptReplyProxy reply) {
        File destination = null;
        String mime = null;
        boolean complete = false;
        try {
            if (!cache.isDirectory() && !cache.mkdirs()) throw new IOException("Share cache unavailable");
            pruneCache();
            File folder = new File(cache, java.util.UUID.randomUUID().toString());
            if (!folder.mkdir()) throw new IOException("Unable to stage media");
            destination = new File(folder, name);
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("Authorization", "Bearer " + token);
                mime = connection.getContentType();
                if (connection.getResponseCode() != 200 || mime == null
                        || !(mime.startsWith("image/") || mime.startsWith("video/"))) throw new IOException("Media unavailable");
                try (var input = connection.getInputStream(); var output = new FileOutputStream(destination)) {
                    byte[] buffer = new byte[64 * 1024];
                    long written = 0;
                    for (int count; (count = input.read(buffer)) != -1; written += count) {
                        output.write(buffer, 0, count);
                    }
                    long expected = connection.getHeaderFieldLong("Content-Length", -1);
                    if (expected >= 0 && written != expected) throw new IOException("Incomplete media");
                }
                complete = true;
            } finally {
                connection.disconnect();
            }
        } catch (Exception ignored) {
            // Reply without exposing the Host address, authorization, or local path.
        }
        if (!complete && destination != null) {
            destination.delete();
            destination.getParentFile().delete();
        }
        File staged = complete ? destination : null;
        String type = mime;
        activity.runOnUiThread(() -> {
            busy = false;
            if (activity.isDestroyed() || !pageUrl.equals(webView.getUrl())) {
                if (staged != null) {
                    staged.delete();
                    staged.getParentFile().delete();
                }
                return;
            }
            String error = "";
            try {
                if (staged == null) throw new IOException("Media unavailable");
                Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", staged);
                Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newUri(activity.getContentResolver(), name, uri));
                activity.startActivity(Intent.createChooser(send, null));
            } catch (Exception ignored) {
                error = "无法打开分享面板，请重试";
            }
            respond(reply, id, error);
        });
    }

    private void pruneCache() {
        File[] folders = cache.listFiles();
        if (folders == null) return;
        long cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L;
        for (File folder : folders) {
            if (folder.lastModified() >= cutoff) continue;
            File[] files = folder.listFiles();
            if (files != null) for (File file : files) file.delete();
            folder.delete();
        }
    }

    private static void respond(JavaScriptReplyProxy reply, String id, String error) {
        try {
            reply.postMessage(new JSONObject().put("id", id).put("error", error).toString());
        } catch (Exception ignored) { /* The frame may have been disconnected. */ }
    }
}
