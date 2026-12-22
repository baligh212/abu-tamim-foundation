package net.abutamim.foundation;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.Gravity;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    // الخادم ثابت وموثوق فقط؛ لا يمكن تغييره من التطبيق.
    private static final String TRUSTED_HOST = "abu-tamim-foundation.fly.dev";
    private static final String TRUSTED_ORIGIN = "https://" + TRUSTED_HOST;
    private static final int REQ_MEDIA_PERMS = 1001;
    private WebView webView;
    private ProgressBar loadingBar;
    private boolean updateChecked = false;
    private long lastBackPressMs = 0L, activeDownloadId = -1L;
    private PermissionRequest pendingWebPerm = null;
    private String[] pendingWebResources = null;
    private volatile boolean trustedPageActive = false;
    private File pendingApkFile = null;
    private String pendingApkSha256 = "";

    private final BroadcastReceiver downloadReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context ctx, Intent intent) {
            if (intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L) != activeDownloadId || pendingApkFile == null) return;
            activeDownloadId = -1L;
            if (!pendingApkFile.exists()) { Toast.makeText(MainActivity.this, "تعذّر العثور على ملف التحديث", Toast.LENGTH_LONG).show(); return; }
            if (pendingApkSha256.isEmpty() || !verifySha256(pendingApkFile, pendingApkSha256)) { Toast.makeText(MainActivity.this, "فشل التحقق SHA-256", Toast.LENGTH_LONG).show(); return; }
            installApk(pendingApkFile);
        }
    };

    private String getServerUrl() { return TRUSTED_ORIGIN; }
    private boolean isTrustedUri(Uri u) {
        return u != null && "https".equalsIgnoreCase(u.getScheme())
            && TRUSTED_HOST.equalsIgnoreCase(u.getHost())
            && (u.getPort() == -1 || u.getPort() == 443) && u.getUserInfo() == null;
    }
    private boolean isAllowedNavigation(Uri u) {
        if (!isTrustedUri(u)) return false;
        String p = u.getPath();
        if (p == null || p.isEmpty()) p = "/";
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return p.equals("/") || p.equals("/erp") || p.equals("/store") || p.equals("/print")
            || p.equals("/quote") || (p.startsWith("/quote/") && p.indexOf('/', 7) < 0);
    }
    private boolean isAboutBlank(Uri u) {
        return u != null && "about".equalsIgnoreCase(u.getScheme()) && "blank".equals(u.getSchemeSpecificPart());
    }
    private boolean isTrustedPage() { return trustedPageActive; }
    private void installBridges() {
        if (webView == null) return;
        webView.addJavascriptInterface(new AndroidPrintBridge(), "AndroidPrint");
        webView.addJavascriptInterface(new AndroidUpdateBridge(), "AndroidUpdate");
        webView.addJavascriptInterface(new AndroidBluetoothPrintBridge(), "AndroidBluetoothPrint");
        webView.addJavascriptInterface(new AndroidScannerBridge(), "AbuTamimScanner");
    }
    private void removeBridges() {
        if (webView == null) return;
        webView.removeJavascriptInterface("AndroidPrint");
        webView.removeJavascriptInterface("AndroidUpdate");
        webView.removeJavascriptInterface("AndroidBluetoothPrint");
        webView.removeJavascriptInterface("AbuTamimScanner");
    }
    private WebResourceResponse blockedResponse() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", null,
            new ByteArrayInputStream(new byte[0]));
    }
    // true = تم التعامل مع الرابط (خارجي مسموح أو محظور)، false = تنقّل داخلي مسموح
    private boolean handleNavigation(Uri u) {
        if (u == null) return true;
        if (isAllowedNavigation(u) || isAboutBlank(u)) return false;
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        boolean external = ("https".equals(scheme) && "wa.me".equalsIgnoreCase(u.getHost()))
            || (("tel".equals(scheme) || "mailto".equals(scheme))
                && u.getSchemeSpecificPart() != null && !u.getSchemeSpecificPart().trim().isEmpty());
        if (external) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
            return true;
        }
        Toast.makeText(this, "تم حظر رابط خارج النطاق الموثوق", Toast.LENGTH_SHORT).show();
        return true;
    }
    private boolean isNetworkAvailable() { try { ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE); NetworkInfo i = cm != null ? cm.getActiveNetworkInfo() : null; return i != null && i.isConnected(); } catch (Exception e) { return true; } }
    private void applySmartCacheMode() { if (webView != null) webView.getSettings().setCacheMode(isNetworkAvailable() ? WebSettings.LOAD_DEFAULT : WebSettings.LOAD_CACHE_ELSE_NETWORK); }

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) registerReceiver(downloadReceiver, f, Context.RECEIVER_EXPORTED);
        else registerReceiver(downloadReceiver, f);
        buildWebShell(); applySmartCacheMode();
        webView.loadUrl(getServerUrl() + "/erp");
    }
    @Override protected void onDestroy() { try { unregisterReceiver(downloadReceiver); } catch (Exception ignored) {} super.onDestroy(); }

    public class AndroidPrintBridge {
        @JavascriptInterface public void printPage(final String jobTitle) {
            if (!isTrustedPage()) return;
            runOnUiThread(() -> {
                if (!isTrustedPage()) return;
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE); if (pm == null || webView == null) return;
                String n = (jobTitle != null && !jobTitle.trim().isEmpty()) ? jobTitle.trim() : "AbuTamimERP-Doc";
                pm.print(n, webView.createPrintDocumentAdapter(n), new PrintAttributes.Builder().build());
            });
        }
    }
    public class AndroidUpdateBridge {
        @JavascriptInterface public void checkForUpdates() { if (isTrustedPage()) runOnUiThread(() -> { if (isTrustedPage()) checkForAppUpdate(true); }); }
        @JavascriptInterface public int getVersionCode() { return isTrustedPage() ? BuildConfig.VERSION_CODE : 0; }
        @JavascriptInterface public String getVersionName() { return isTrustedPage() ? BuildConfig.VERSION_NAME : ""; }
    }

    public class AndroidBluetoothPrintBridge {
        private final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
        @JavascriptInterface public void printEscPosText(final String targetMac, final String text) {
            if (!isTrustedPage()) return;
            new Thread(() -> {
                BluetoothSocket sock = null;
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                        runOnUiThread(() -> Toast.makeText(MainActivity.this, "فعّل إذن البلوتوث للطباعة الحرارية", Toast.LENGTH_LONG).show()); return;
                    }
                    BluetoothAdapter ad = BluetoothAdapter.getDefaultAdapter();
                    if (ad == null || !ad.isEnabled()) { runOnUiThread(() -> Toast.makeText(MainActivity.this, "شغّل البلوتوث واقترن بالطابعة أولاً", Toast.LENGTH_LONG).show()); return; }
                    BluetoothDevice dev = null; Set<BluetoothDevice> bonded = ad.getBondedDevices();
                    for (BluetoothDevice d : bonded) { if (targetMac != null && !targetMac.isEmpty() && targetMac.equalsIgnoreCase(d.getAddress())) { dev = d; break; } if (dev == null) dev = d; }
                    if (dev == null) { runOnUiThread(() -> Toast.makeText(MainActivity.this, "لا توجد طابعة بلوتوث مقترنة", Toast.LENGTH_LONG).show()); return; }
                    sock = dev.createRfcommSocketToServiceRecord(SPP_UUID); sock.connect();
                    OutputStream os = sock.getOutputStream();
                    os.write(new byte[]{0x1B, 0x40});
                    os.write((text + "\n\n\n").getBytes(StandardCharsets.UTF_8));
                    os.write(new byte[]{0x1D, 0x56, 0x41, 0x10});
                    os.flush();
                    final String nm = dev.getName();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم الإرسال للطابعة: " + nm, Toast.LENGTH_SHORT).show());
                } catch (Exception e) {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذّرت طباعة البلوتوث — استخدم زر الطباعة العادي", Toast.LENGTH_LONG).show());
                } finally { try { if (sock != null) sock.close(); } catch (Exception ignored) {} }
            }).start();
        }
    }

    public class AndroidScannerBridge {
        @JavascriptInterface public void scan(final String targetInputId) {
            if (!isTrustedPage()) return;
            runOnUiThread(() -> {
                if (!isTrustedPage() || webView == null) return;
                try {
                    GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                        .setBarcodeFormats(Barcode.FORMAT_ALL_FORMATS)
                        .enableAutoZoom()
                        .build();
                    GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(MainActivity.this, options);
                    scanner.startScan()
                        .addOnSuccessListener(barcode -> {
                            String raw = barcode == null ? "" : barcode.getRawValue();
                            if (raw == null) raw = "";
                            String js = "window.__abuNativeScanResult && window.__abuNativeScanResult("
                                + JSONObject.quote(raw) + "," + JSONObject.quote(targetInputId == null ? "" : targetInputId) + ");";
                            if (isTrustedPage() && webView != null) webView.evaluateJavascript(js, null);
                        })
                        .addOnCanceledListener(() -> { /* user cancelled: stay on page */ })
                        .addOnFailureListener(e -> {
                            String js = "window.__abuNativeScanError && window.__abuNativeScanError("
                                + JSONObject.quote("تعذّر المسح الأصلي — جرّب كاميرا الويب") + ");";
                            if (isTrustedPage() && webView != null) webView.evaluateJavascript(js, null);
                        });
                } catch (Exception e) {
                    String js = "window.__abuNativeScanError && window.__abuNativeScanError("
                        + JSONObject.quote("الماسح الأصلي غير متاح — جرّب كاميرا الويب") + ");";
                    if (isTrustedPage() && webView != null) webView.evaluateJavascript(js, null);
                }
            });
        }
    }

    private void checkForAppUpdate(final boolean showOk) {
        if (!isNetworkAvailable()) { if (showOk) Toast.makeText(this, "لا يوجد إنترنت", Toast.LENGTH_SHORT).show(); return; }
        final String apiUrl = getServerUrl() + "/api/v1/mobile/version?app_id=" + Uri.encode(BuildConfig.APPLICATION_ID) + "&version_code=" + BuildConfig.VERSION_CODE;
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(apiUrl).openConnection(); c.setConnectTimeout(7000); c.setReadTimeout(7000);
                if (c.getResponseCode() != 200) return;
                BufferedReader br = new BufferedReader(new InputStreamReader(c.getInputStream())); StringBuilder sb = new StringBuilder(); String l;
                while ((l = br.readLine()) != null) sb.append(l); br.close();
                final JSONObject j = new JSONObject(sb.toString()), latest = j.optJSONObject("latest");
                runOnUiThread(() -> {
                    if (!j.optBoolean("update_available", false) || latest == null) { if (showOk) Toast.makeText(MainActivity.this, "أنت على أحدث إصدار v" + BuildConfig.VERSION_NAME, Toast.LENGTH_SHORT).show(); return; }
                    String vn = latest.optString("version_name", ""), url = latest.optString("download_url", "").trim(), sha = latest.optString("sha256", "").trim();
                    AlertDialog.Builder b = new AlertDialog.Builder(MainActivity.this).setTitle("تحديث جديد v" + vn).setMessage(latest.optString("release_notes", "")).setCancelable(!j.optBoolean("force_update", false));
                    if (url.startsWith("https://") && sha.matches("(?i)[0-9a-f]{64}")) b.setPositiveButton("تحميل وتثبيت", (d, w) -> startApkDownload(url, vn, sha));
                    else b.setPositiveButton("إعادة تحميل", (d, w) -> webView.reload());
                    if (!j.optBoolean("force_update", false)) b.setNegativeButton("لاحقاً", null);
                    b.show();
                });
            } catch (Exception e) { if (showOk) runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذّر فحص التحديثات", Toast.LENGTH_SHORT).show()); }
            finally { if (c != null) c.disconnect(); }
        }).start();
    }
    private void startApkDownload(String dlUrl, String verName, String sha) {
        if (dlUrl == null || !dlUrl.startsWith("https://") || sha == null || !sha.trim().matches("(?i)[0-9a-f]{64}")) {
            Toast.makeText(this, "رابط تحديث غير موثّق (SHA-256 مطلوب)", Toast.LENGTH_LONG).show(); return;
        }
        try {
            String fn = "abu-tamim-" + verName.replaceAll("[^0-9A-Za-z._-]", "") + ".apk";
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS); if (dir == null) throw new Exception("no_dir");
            pendingApkFile = new File(dir, fn); if (pendingApkFile.exists()) pendingApkFile.delete();
            pendingApkSha256 = sha == null ? "" : sha.trim().toLowerCase();
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(dlUrl));
            r.setTitle("تحديث أبوتميم v" + verName).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fn);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) { activeDownloadId = dm.enqueue(r); Toast.makeText(this, "بدأ تنزيل التحديث...", Toast.LENGTH_LONG).show(); }
        } catch (Exception e) { Toast.makeText(this, "تعذّر بدء تنزيل التحديث", Toast.LENGTH_LONG).show(); }
    }
    private boolean verifySha256(File file, String exp) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256"); FileInputStream fis = new FileInputStream(file); byte[] buf = new byte[8192]; int n;
            while ((n = fis.read(buf)) > 0) md.update(buf, 0, n); fis.close();
            StringBuilder h = new StringBuilder(); for (byte b : md.digest()) h.append(String.format("%02x", b));
            return h.toString().equalsIgnoreCase(exp.trim());
        } catch (Exception e) { return false; }
    }
    private void installApk(File apk) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "اسمح بتثبيت التحديثات من هذا المصدر", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk), "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i);
        } catch (Exception e) { Toast.makeText(this, "تعذّر فتح مثبّت التحديث", Toast.LENGTH_LONG).show(); }
    }
    private Button makeNavBtn(String label, android.view.View.OnClickListener l) {
        Button b = new Button(this); b.setText(label); b.setTextSize(11); b.setTextColor(Color.WHITE); b.setBackgroundColor(Color.argb(46, 255, 255, 255));
        b.setPadding(16, 6, 16, 6); b.setMinimumHeight(0); b.setMinimumWidth(0);
        int h = (int) (36 * getResources().getDisplayMetrics().density);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, h); lp.setMarginStart(8);
        b.setLayoutParams(lp); b.setOnClickListener(l); return b;
    }
    @SuppressLint("SetJavaScriptEnabled")
    private void buildWebShell() {
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setLayoutDirection(android.view.View.LAYOUT_DIRECTION_RTL); root.setBackgroundColor(Color.rgb(238, 244, 252));
        LinearLayout bar = new LinearLayout(this); bar.setOrientation(LinearLayout.HORIZONTAL); bar.setGravity(Gravity.CENTER_VERTICAL); bar.setPadding(18, 6, 18, 6);
        bar.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, (int) (48 * getResources().getDisplayMetrics().density))); bar.setBackgroundColor(Color.rgb(10, 37, 64));
        TextView t = new TextView(this); t.setText("أبوتميم v" + BuildConfig.VERSION_NAME); t.setTextColor(Color.WHITE); t.setTextSize(12);
        t.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)); bar.addView(t);
        bar.addView(makeNavBtn("الإدارة", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl() + "/erp"); }));
        bar.addView(makeNavBtn("المتجر", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl() + "/store"); }));
        bar.addView(makeNavBtn("تحديث", v -> checkForAppUpdate(true)));
        webView = new WebView(this); webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        installBridges();
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s = webView.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true); s.setLoadWithOverviewMode(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false); s.setJavaScriptCanOpenWindowsAutomatically(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) s.setSafeBrowsingEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " AbuTamimFoundation/" + BuildConfig.VERSION_CODE);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest req) {
                // كاميرا/ميكروفون للنطاق والصفحة الموثوقين فقط، وموارد الالتقاط فقط
                if (!isTrustedUri(req.getOrigin()) || !isTrustedPage()) { req.deny(); return; }
                List<String> grantable = new ArrayList<>(), needed = new ArrayList<>();
                for (String res : req.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                        grantable.add(res);
                        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) needed.add(Manifest.permission.CAMERA);
                    } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                        grantable.add(res);
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) needed.add(Manifest.permission.RECORD_AUDIO);
                    }
                }
                if (grantable.isEmpty()) { req.deny(); return; }
                if (needed.isEmpty()) req.grant(grantable.toArray(new String[0]));
                else { pendingWebPerm = req; pendingWebResources = grantable.toArray(new String[0]); requestPermissions(needed.toArray(new String[0]), REQ_MEDIA_PERMS); }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req) {
                if (pendingWebPerm == req) { pendingWebPerm = null; pendingWebResources = null; }
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                cb.invoke(origin, false, false);
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap fav) {
                if (loadingBar != null) loadingBar.setVisibility(android.view.View.VISIBLE);
                Uri u = Uri.parse(url == null ? "" : url);
                trustedPageActive = isAllowedNavigation(u);
                if (trustedPageActive) installBridges();
                else if (!isAboutBlank(u)) {
                    // إعادة توجيه خادم لغير الموثوق: إيقاف، إزالة الجسور، عودة للرئيسية
                    removeBridges(); v.stopLoading(); v.loadUrl(getServerUrl() + "/erp");
                }
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (loadingBar != null) loadingBar.setVisibility(android.view.View.GONE);
                trustedPageActive = isAllowedNavigation(Uri.parse(url == null ? "" : url));
                if (!updateChecked && trustedPageActive && isNetworkAvailable()) { updateChecked = true; new Handler(Looper.getMainLooper()).postDelayed(() -> checkForAppUpdate(false), 4000); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return handleNavigation(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) { return handleNavigation(Uri.parse(url == null ? "" : url)); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (r.isForMainFrame()) return (isAllowedNavigation(u) || isAboutBlank(u)) ? null : blockedResponse();
                if (isTrustedUri(u)) return null;
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
                if ("data".equals(scheme) || "blob".equals(scheme) || "about".equals(scheme)) return null;
                // صور خارجية فقط (لا تنفّذ JS ولا تصل للجسور)؛ أي مورد آخر غير موثوق محظور
                Map<String, String> h = r.getRequestHeaders();
                String accept = h == null ? null : (h.get("Accept") != null ? h.get("Accept") : h.get("accept"));
                if ("https".equals(scheme) && accept != null && accept.toLowerCase(Locale.ROOT).startsWith("image/")) return null;
                return blockedResponse();
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame() && !isNetworkAvailable()) { v.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK); Toast.makeText(MainActivity.this, "وضع عدم الاتصال: التحميل من القاعدة المحلية", Toast.LENGTH_SHORT).show(); } }
        });
        FrameLayout frame = new FrameLayout(this);
        frame.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        frame.addView(webView);
        loadingBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingBar.setIndeterminate(true);
        FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, (int) (4 * getResources().getDisplayMetrics().density));
        blp.gravity = Gravity.TOP; loadingBar.setLayoutParams(blp);
        frame.addView(loadingBar);
        root.addView(bar); root.addView(frame); setContentView(root);
    }
    @Override public void onRequestPermissionsResult(int rc, String[] ps, int[] gr) {
        super.onRequestPermissionsResult(rc, ps, gr);
        if (rc == REQ_MEDIA_PERMS && pendingWebPerm != null) {
            boolean ok = gr.length > 0; for (int g : gr) if (g != PackageManager.PERMISSION_GRANTED) ok = false;
            if (ok && pendingWebResources != null && isTrustedUri(pendingWebPerm.getOrigin()) && isTrustedPage()) pendingWebPerm.grant(pendingWebResources);
            else pendingWebPerm.deny();
            pendingWebPerm = null; pendingWebResources = null;
        }
    }
    private void handleExitDoublePress() {
        if (webView != null && webView.canGoBack()) { webView.goBack(); return; }
        long now = System.currentTimeMillis(); if (now - lastBackPressMs < 2000L) super.onBackPressed();
        else { lastBackPressMs = now; Toast.makeText(this, "اضغط رجوع مرة أخرى للخروج", Toast.LENGTH_SHORT).show(); }
    }
    @Override public void onBackPressed() {
        if (webView != null && isTrustedPage()) { webView.evaluateJavascript("(function(){return window.AtErp && window.AtErp.handleBack ? window.AtErp.handleBack() : false;})()", r -> { if (!"true".equals(r)) handleExitDoublePress(); }); return; }
        handleExitDoublePress();
    }
}
