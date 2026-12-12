package com.superhigh.mobile;

import android.content.Context;
import org.json.JSONObject;

/** Serial polling preserves command order; a lost result is retried, never the action. */
final class MobilePhoneClient {
    private JSONObject pending;
    private long generation=-1;
    private String lastError="";
    private String installedHash;
    private String announcedHash;
    private static final int APK_NOTIFICATION = -47035;

    private void updateNotice(Context context, JSONObject offer) throws org.json.JSONException {
        String hash = offer == null ? "" : offer.optString("sha256");
        if (hash.isEmpty() || hash.equals(installedHash)) {
            if (announcedHash != null) {
                androidx.core.app.NotificationManagerCompat.from(context).cancel("cli-notice", APK_NOTIFICATION);
                announcedHash = null;
            }
        } else if (!hash.equals(announcedHash)) {
            JSONObject notice = new JSONObject().put("id", APK_NOTIFICATION)
                .put("title", "Super High 手机更新 · " + offer.optString("version"))
                .put("body", "已配对的电脑提供了安装包，点击打开应用并确认更新");
            MobileNoticeBridge.show(context, notice.toString());
            announcedHash = hash;
        }
    }

    void poll(Context context, long current) {
        if (current!=generation) { generation=current; pending=null; }
        try {
            String[] connection=MobileNoticeService.connection(current);
            if (connection==null) return;
            JSONObject request=MobilePhoneService.status(context);
            if (installedHash == null) {
                try { installedHash = UsbApkInstaller.installedHash(context); }
                catch (Exception ignored) { installedHash = ""; }
            }
            if (!installedHash.isEmpty()) request.put("installedApkSha256", installedHash);
            if (pending!=null) request.put("result",pending);
            JSONObject response=MobileNoticeClient.request("/api/mobile/phone/poll",request,connection);
            lastError="";
            if (!MobileNoticeService.current(current)) return;
            pending=null;
            updateNotice(context, response.optJSONObject("apkUpdate"));
            JSONObject next=response.optJSONObject("command");
            if (next==null) return;
            pending=new JSONObject().put("id",next.getString("id"));
            try { pending.put("value",MobilePhoneService.execute(context,next.getJSONObject("command"))).put("ok",true); }
            catch (Exception error) { pending.put("ok",false).put("error",error.getMessage()==null ? error.getClass().getSimpleName() : error.getMessage()); }
        } catch (Exception error) {
            // Ordinary connection loss leaves the result queued for the same paired Host.
            String detail=error.getClass().getSimpleName()+": "+error.getMessage();
            if (!detail.equals(lastError)) android.util.Log.w("SuperHighPhone",detail);
            lastError=detail;
        }
    }
}
