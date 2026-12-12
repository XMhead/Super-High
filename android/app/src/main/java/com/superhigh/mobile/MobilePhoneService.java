package com.superhigh.mobile;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.app.ActivityOptions;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Main-screen automation, enabled only through Android's accessibility settings. */
public final class MobilePhoneService extends AccessibilityService {
    private static volatile MobilePhoneService active;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final LinkedHashMap<Integer, AccessibilityNodeInfo> nodes = new LinkedHashMap<>();
    private final LinkedHashMap<Integer, String> fingerprints = new LinkedHashMap<>();
    private String snapshotId = "";
    private int snapshotWindow = -1;

    @Override protected void onServiceConnected() {
        active = this;
        if (getSharedPreferences("mobile-native-connection",MODE_PRIVATE).contains("baseUrl")) {
            try { androidx.core.content.ContextCompat.startForegroundService(this,new Intent(this,MobileNoticeService.class)); }
            catch (RuntimeException error) { android.util.Log.w("SuperHighPhone","请打开 Super High 恢复电脑连接",error); }
        }
    }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { }
    @Override public void onDestroy() { if (active == this) active = null; releaseNodes(); super.onDestroy(); }

    static JSONObject status(Context context) throws Exception {
        DisplayMetrics size = new DisplayMetrics();
        context.getSystemService(WindowManager.class).getDefaultDisplay().getRealMetrics(size);
        String id = context.getSharedPreferences("phone-control", MODE_PRIVATE).getString("device_id", null);
        if (id == null) {
            id = UUID.randomUUID().toString();
            context.getSharedPreferences("phone-control", MODE_PRIVATE).edit().putString("device_id", id).apply();
        }
        return new JSONObject().put("device_id", id).put("model", Build.MODEL).put("sdk", Build.VERSION.SDK_INT)
            .put("enabled", active != null).put("locked", context.getSystemService(KeyguardManager.class).isKeyguardLocked())
            .put("awake", context.getSystemService(PowerManager.class).isInteractive())
            .put("screen", new JSONObject().put("width", size.widthPixels).put("height", size.heightPixels));
    }

    static JSONObject execute(Context context, JSONObject command) throws Exception {
        String action = command.getString("action");
        if ("status".equals(action) || "screen_status".equals(action)) return status(context);
        MobilePhoneService service = active;
        if (service == null) throw new IllegalStateException("请在 Super High 设置 → 手机控制中启用无障碍服务");
        if (context.getSystemService(KeyguardManager.class).isKeyguardLocked()) throw new IllegalStateException("手机已锁定，请先解锁");
        if (!context.getSystemService(PowerManager.class).isInteractive()) throw new IllegalStateException("手机已息屏，请先点亮屏幕");
        if ("screenshot".equals(action)) return service.capture();
        if ("tap".equals(action) || "double_tap".equals(action)) {
            service.gesture(command.getInt("x"), command.getInt("y"), command.getInt("x"), command.getInt("y"), 60);
            if ("double_tap".equals(action)) { Thread.sleep(80); service.gesture(command.getInt("x"), command.getInt("y"), command.getInt("x"), command.getInt("y"), 60); }
            return success();
        }
        if ("swipe".equals(action)) {
            service.gesture(command.getInt("start_x"),command.getInt("start_y"),command.getInt("end_x"),command.getInt("end_y"),command.optLong("duration_ms",350));
            return success();
        }
        if ("tap_element".equals(action)) {
            Rect fallback = service.onMain(() -> {
                AccessibilityNodeInfo node = service.target(command, false);
                if (node.isCheckable() && !node.isClickable()) {
                    Rect bounds=new Rect(); node.getBoundsInScreen(bounds); return bounds;
                }
                AccessibilityNodeInfo click = node;
                for (int i=0; click != null && i<10; i++,click=click.getParent()) {
                    if (click.isClickable() && click.isEnabled() && click.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return null;
                }
                Rect bounds=new Rect(); node.getBoundsInScreen(bounds); return bounds;
            });
            if (fallback != null) service.gesture(fallback.centerX(),fallback.centerY(),fallback.centerX(),fallback.centerY(),60);
            return success();
        }
        return service.onMain(() -> service.perform(command));
    }

    private JSONObject perform(JSONObject command) throws Exception {
        String action=command.getString("action");
        if ("get_ui_elements".equals(action)) return readUi(command.optBoolean("clickable_only"));
        if ("type_text".equals(action) || "clear_text".equals(action)) {
            AccessibilityNodeInfo node=target(command,true);
            String value="clear_text".equals(action) ? "" : command.getString("text");
            if (value.length()>32768) throw new IllegalArgumentException("输入内容过长");
            if (!command.optBoolean("clear_first",true)) value=String.valueOf(node.getText()==null ? "" : node.getText())+value;
            Bundle args=new Bundle(); args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value);
            if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args)) throw new IllegalStateException("当前输入框不支持系统文字输入");
            return success();
        }
        if ("back".equals(action) || "home".equals(action) || "key".equals(action)) {
            String key="key".equals(action) ? command.getString("key") : action;
            int global;
            switch (key.toLowerCase(java.util.Locale.ROOT)) {
                case "back": global=GLOBAL_ACTION_BACK; break;
                case "home": global=GLOBAL_ACTION_HOME; break;
                case "recents": global=GLOBAL_ACTION_RECENTS; break;
                case "notifications": global=GLOBAL_ACTION_NOTIFICATIONS; break;
                case "enter":
                    if (Build.VERSION.SDK_INT<30 || !target(new JSONObject(),true).performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId())) throw new IllegalStateException("当前输入框不支持提交键");
                    return success();
                default: throw new IllegalArgumentException("不支持的系统按键: "+key);
            }
            if (!performGlobalAction(global)) throw new IllegalStateException("系统按键执行失败");
            return success();
        }
        if ("open_url".equals(action)) {
            Uri url=Uri.parse(command.getString("url"));
            if (!("http".equals(url.getScheme()) || "https".equals(url.getScheme()))) throw new IllegalArgumentException("只支持 http/https 网页");
            launchOnMainDisplay(new Intent(Intent.ACTION_VIEW,url)); return success();
        }
        if ("launch_app".equals(action) || "app_status".equals(action) || "search_apps".equals(action)) {
            String packageName=command.optString("package");
            if (packageName.isEmpty()) {
                String keyword=command.optString("name",command.optString("keyword"));
                JSONArray matches=new JSONArray();
                for (var entry:getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)) {
                    String name=entry.loadLabel(getPackageManager()).toString();
                    if (("search_apps".equals(action) && (name.contains(keyword)||entry.activityInfo.packageName.contains(keyword))) || name.equals(keyword))
                        matches.put(new JSONObject().put("name",name).put("package",entry.activityInfo.packageName));
                }
                if ("search_apps".equals(action)) return new JSONObject().put("status","success").put("apps",matches);
                if (matches.length()!=1) throw new IllegalArgumentException("应用名称匹配到 "+matches.length()+" 项，请指定 package: "+matches);
                packageName=matches.getJSONObject(0).getString("package");
            }
            Intent launch=getPackageManager().getLaunchIntentForPackage(packageName);
            if ("app_status".equals(action)) return new JSONObject().put("status","success").put("package",packageName).put("installed",launch!=null).put("launchable",launch!=null);
            if (launch==null) throw new IllegalArgumentException("应用不存在或没有启动入口");
            launchOnMainDisplay(launch); return success();
        }
        throw new IllegalArgumentException("不支持的手机操作: "+action);
    }

    private void releaseNodes() { for (AccessibilityNodeInfo node:nodes.values()) node.recycle(); nodes.clear(); fingerprints.clear(); }
    private void launchOnMainDisplay(Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT>=26) startActivity(intent,ActivityOptions.makeBasic().setLaunchDisplayId(Display.DEFAULT_DISPLAY).toBundle());
        else startActivity(intent);
    }
    private AccessibilityNodeInfo activeRoot() {
        if (Build.VERSION.SDK_INT>=30) {
            var windows=getWindowsOnAllDisplays().get(Display.DEFAULT_DISPLAY);
            if (windows==null) return null;
            for (AccessibilityWindowInfo window:windows) {
                if (window.getType()!=AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY && window.getType()!=AccessibilityWindowInfo.TYPE_INPUT_METHOD
                        && (window.isActive() || window.isFocused())) {
                    AccessibilityNodeInfo root=window.getRoot(); if (root!=null) return root;
                }
            }
            for (AccessibilityWindowInfo window:windows) if (window.getType()==AccessibilityWindowInfo.TYPE_APPLICATION) {
                AccessibilityNodeInfo root=window.getRoot(); if (root!=null) return root;
            }
            return null;
        }
        return getRootInActiveWindow();
    }
    private String fingerprint(AccessibilityNodeInfo node) {
        Rect bounds=new Rect(); node.getBoundsInScreen(bounds);
        return value(node.getViewIdResourceName())+"\n"+value(node.getClassName())+"\n"+(node.isPassword() ? "" : value(node.getText()))+"\n"+value(node.getContentDescription())+"\n"+bounds.toShortString();
    }
    private JSONObject readUi(boolean clickableOnly) throws Exception {
        releaseNodes();
        AccessibilityNodeInfo root=activeRoot();
        if (root==null) throw new IllegalStateException("当前页面没有可读取的界面，请先截图确认");
        snapshotId=UUID.randomUUID().toString(); snapshotWindow=root.getWindowId();
        JSONArray elements=new JSONArray(); ArrayList<AccessibilityNodeInfo> queue=new ArrayList<>(); queue.add(root);
        for (int cursor=0;cursor<queue.size() && cursor<3000;cursor++) {
            AccessibilityNodeInfo node=queue.get(cursor); nodes.put(cursor,node);
            fingerprints.put(cursor,fingerprint(node));
            Rect rect=new Rect(); node.getBoundsInScreen(rect);
            String text=node.isPassword() ? "" : value(node.getText());
            String description=value(node.getContentDescription());
            if (node.isVisibleToUser() && !rect.isEmpty() && (!clickableOnly || node.isClickable())
                    && (!text.isEmpty() || !description.isEmpty() || node.isClickable() || node.isEditable() || node.isScrollable() || node.isCheckable())) {
                elements.put(new JSONObject().put("index",cursor).put("text",text).put("description",description)
                    .put("resource_id",value(node.getViewIdResourceName())).put("class",value(node.getClassName()))
                    .put("bounds",new JSONArray(new int[]{rect.left,rect.top,rect.right,rect.bottom}))
                    .put("clickable",node.isClickable()).put("editable",node.isEditable()).put("enabled",node.isEnabled())
                    .put("scrollable",node.isScrollable()).put("password",node.isPassword()).put("checked",node.isChecked()));
            }
            for (int child=0;child<node.getChildCount() && queue.size()<3000;child++) { AccessibilityNodeInfo next=node.getChild(child); if (next!=null) queue.add(next); }
        }
        return new JSONObject().put("status","success").put("mode","accessibility").put("snapshot_id",snapshotId)
            .put("display_id",Display.DEFAULT_DISPLAY)
            .put("app",value(root.getPackageName())).put("elements",elements).put("count",elements.length()).put("complete",queue.size()<3000);
    }

    private AccessibilityNodeInfo target(JSONObject command, boolean editable) throws Exception {
        if (command.has("index")) {
            if (command.has("snapshot_id") && !snapshotId.equals(command.getString("snapshot_id"))) throw new IllegalStateException("界面快照已过期，请重新读取");
            AccessibilityNodeInfo root=activeRoot();
            if (root==null || root.getWindowId()!=snapshotWindow) throw new IllegalStateException("窗口已变化，请重新读取");
            root.recycle();
            AccessibilityNodeInfo node=nodes.get(command.getInt("index"));
            if (node==null || !node.refresh() || !node.isVisibleToUser() || !node.isEnabled() || (editable && !node.isEditable())) throw new IllegalStateException("控件已变化，请重新读取");
            if (!fingerprint(node).equals(fingerprints.get(command.getInt("index")))) throw new IllegalStateException("控件内容或位置已变化，请重新读取");
            return node;
        }
        readUi(false);
        ArrayList<AccessibilityNodeInfo> matches=new ArrayList<>();
        String text=command.optString("text"); String resource=command.optString("resource_id");
        boolean selector=command.has("resource_id") || (!editable && command.has("text"));
        for (AccessibilityNodeInfo node:nodes.values()) {
            if (!node.isVisibleToUser() || !node.isEnabled() || (editable && !node.isEditable())) continue;
            if (selector ? (!resource.isEmpty() ? resource.equals(node.getViewIdResourceName()) : text.equals(value(node.getText())) || text.equals(value(node.getContentDescription()))) : editable && node.isFocused()) matches.add(node);
        }
        if (matches.isEmpty() && editable && !selector) for (AccessibilityNodeInfo node:nodes.values()) if (node.isVisibleToUser() && node.isEnabled() && node.isEditable()) matches.add(node);
        if (matches.size()!=1) throw new IllegalStateException("控件匹配到 "+matches.size()+" 项，请重新读取并指定 index");
        return matches.get(0);
    }

    private void gesture(int x1,int y1,int x2,int y2,long duration) throws Exception {
        JSONObject screen=status(this).getJSONObject("screen");
        if (duration<1 || duration>3000 || x1<0 || y1<0 || x2<0 || y2<0 || x1>=screen.getInt("width") || x2>=screen.getInt("width") || y1>=screen.getInt("height") || y2>=screen.getInt("height")) throw new IllegalArgumentException("手势坐标或时长超出屏幕范围");
        CompletableFuture<Boolean> done=new CompletableFuture<>();
        main.post(() -> {
            Path path=new Path(); path.moveTo(x1,y1); if (x1!=x2 || y1!=y2) path.lineTo(x2,y2);
            boolean accepted=dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path,0,duration)).build(),new GestureResultCallback() {
                @Override public void onCompleted(GestureDescription gesture) { done.complete(true); }
                @Override public void onCancelled(GestureDescription gesture) { done.complete(false); }
            },main);
            if (!accepted) done.complete(false);
        });
        if (!done.get(5,TimeUnit.SECONDS)) throw new IllegalStateException("手势被系统取消，请读取当前界面");
    }

    private JSONObject capture() throws Exception {
        if (Build.VERSION.SDK_INT<30) throw new IllegalStateException("无障碍截图需要 Android 11 或更新版本");
        CompletableFuture<JSONObject> result=new CompletableFuture<>();
        main.post(() -> takeScreenshot(Display.DEFAULT_DISPLAY,getMainExecutor(),new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult screenshot) {
                try {
                    Bitmap bitmap=Bitmap.wrapHardwareBuffer(screenshot.getHardwareBuffer(),screenshot.getColorSpace());
                    if (bitmap==null) throw new IllegalStateException("无法读取截图");
                    Bitmap copy=bitmap.copy(Bitmap.Config.ARGB_8888,false); bitmap.recycle();
                    ByteArrayOutputStream bytes=new ByteArrayOutputStream(); copy.compress(Bitmap.CompressFormat.JPEG,88,bytes);
                    JSONObject value=success().put("imageBase64",Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP)).put("width",copy.getWidth()).put("height",copy.getHeight());
                    copy.recycle(); result.complete(value);
                } catch (Exception error) { result.completeExceptionally(error); }
                finally { screenshot.getHardwareBuffer().close(); }
            }
            @Override public void onFailure(int error) { result.completeExceptionally(new IllegalStateException("系统禁止当前页面截图，错误码 "+error)); }
        }));
        return result.get(5,TimeUnit.SECONDS);
    }
    private <T> T onMain(Callable<T> action) throws Exception {
        CompletableFuture<T> result=new CompletableFuture<>();
        main.post(() -> { try { result.complete(action.call()); } catch (Exception error) { result.completeExceptionally(error); } });
        try { return result.get(7,TimeUnit.SECONDS); }
        catch (java.util.concurrent.ExecutionException error) { throw new IllegalStateException(error.getCause().getMessage(),error.getCause()); }
    }
    private static String value(CharSequence value) { return value==null ? "" : value.toString(); }
    private static JSONObject success() throws org.json.JSONException { return new JSONObject().put("status","success"); }
}
