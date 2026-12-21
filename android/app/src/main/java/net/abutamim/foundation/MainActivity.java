package net.abutamim.foundation;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.Gravity;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String PREFS = "at_erp_prefs";
    private static final String KEY_URL = "server_url";
    private static final int REQ_MEDIA_PERMS = 1001;
    private WebView webView;
    private long lastBackPressMs = 0L;
    private PermissionRequest pendingWebPerm = null;
    private long activeDownloadId = -1L;
    private File pendingApkFile = null;
    private String pendingApkSha256 = "";

    private final BroadcastReceiver downloadReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
            if (id != activeDownloadId || pendingApkFile == null) return;
            activeDownloadId = -1L;
            if (!pendingApkFile.exists()) {
                Toast.makeText(MainActivity.this, "تعذّر العثور على ملف التحديث المحمّل", Toast.LENGTH_LONG).show();
                return;
            }
            if (!pendingApkSha256.isEmpty() && !verifySha256(pendingApkFile, pendingApkSha256)) {
                Toast.makeText(MainActivity.this, "فشل التحقق من سلامة ملف APK (SHA-256 غير مطابق)", Toast.LENGTH_LONG).show();
                return;
            }
            installApk(pendingApkFile);
        }
    };

    private String getServerUrl() {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = sp.getString(KEY_URL, "").trim().replaceAll("/+$", "");
        return saved.isEmpty() ? BuildConfig.ERP_BASE_URL : saved;
    }

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            NetworkInfo info = cm.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Exception e) { return true; }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, filter);
        }
        buildWebShell();
        applySmartCacheMode();
        webView.loadUrl(getServerUrl() + "/erp");
        if (isNetworkAvailable()) checkForAppUpdate(false);
    }

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(downloadReceiver); } catch (Exception ignored) {}
        super.onDestroy();
    }

    private void applySmartCacheMode() {
        if (webView == null) return;
        webView.getSettings().setCacheMode(
                isNetworkAvailable() ? WebSettings.LOAD_DEFAULT : WebSettings.LOAD_CACHE_ELSE_NETWORK
        );
    }

    public class AndroidPrintBridge {
        @JavascriptInterface
        public void printPage(final String jobTitle) {
            runOnUiThread(() -> {
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (pm == null || webView == null) return;
                String name = (jobTitle != null && !jobTitle.trim().isEmpty()) ? jobTitle.trim() : "AbuTamimERP-Document";
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(name);
                pm.print(name, adapter, new PrintAttributes.Builder().build());
            });
        }
    }

    public class AndroidUpdateBridge {
        @JavascriptInterface
        public void checkForUpdates() {
            runOnUiThread(() -> checkForAppUpdate(true));
        }

        @JavascriptInterface
        public int getVersionCode() { return BuildConfig.VERSION_CODE; }

        @JavascriptInterface
        public String getVersionName() { return BuildConfig.VERSION_NAME; }
    }

    private void checkForAppUpdate(final boolean showUpToDateToast) {
        if (!isNetworkAvailable()) {
            if (showUpToDateToast) Toast.makeText(this, "لا يوجد اتصال بالإنترنت لفحص التحديثات", Toast.LENGTH_SHORT).show();
            return;
        }
        final String apiUrl = getServerUrl() + "/api/v1/mobile/version?app_id="
                + Uri.encode(BuildConfig.APPLICATION_ID) + "&version_code=" + BuildConfig.VERSION_CODE;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(apiUrl).openConnection();
                conn.setConnectTimeout(7000);
                conn.setReadTimeout(7000);
                if (conn.getResponseCode() != 200) return;
                BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                final JSONObject json = new JSONObject(sb.toString());
                final boolean available = json.optBoolean("update_available", false);
                final boolean forced = json.optBoolean("force_update", false);
                final JSONObject latest = json.optJSONObject("latest");
                runOnUiThread(() -> {
                    if (!available || latest == null) {
                        if (showUpToDateToast) Toast.makeText(MainActivity.this, "أنت على أحدث إصدار (v" + BuildConfig.VERSION_NAME + ")", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    String verName = latest.optString("version_name", "");
                    String notes = latest.optString("release_notes", "تحسينات وإصلاحات جديدة.");
                    String dlUrl = latest.optString("download_url", "").trim();
                    String sha = latest.optString("sha256", "").trim().toLowerCase();
                    AlertDialog.Builder b = new AlertDialog.Builder(MainActivity.this)
                            .setTitle("يتوفر تحديث جديد v" + verName)
                            .setMessage(notes)
                            .setCancelable(!forced);
                    if (dlUrl.startsWith("https://")) {
                        b.setPositiveButton("تحميل وتثبيت الآن", (d, w) -> startApkDownload(dlUrl, verName, sha));
                    } else {
                        b.setPositiveButton("إعادة تحميل التطبيق", (d, w) -> webView.reload());
                    }
                    if (!forced) b.setNegativeButton("لاحقاً", null);
                    b.show();
                });
            } catch (Exception e) {
                if (showUpToDateToast) runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذّر فحص التحديثات حالياً", Toast.LENGTH_SHORT).show());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void startApkDownload(String dlUrl, String verName, String sha256) {
        try {
            String fname = "abu-tamim-update-" + verName.replaceAll("[^0-9A-Za-z._-]", "") + ".apk";
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) throw new Exception("storage_unavailable");
            pendingApkFile = new File(dir, fname);
            if (pendingApkFile.exists()) pendingApkFile.delete();
            pendingApkSha256 = sha256 == null ? "" : sha256.trim().toLowerCase();
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(dlUrl));
            req.setTitle("تحديث " + "أبوتميم ERP" + " v" + verName);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fname);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) {
                activeDownloadId = dm.enqueue(req);
                Toast.makeText(this, "بدأ تنزيل التحديث في الخلفية...", Toast.LENGTH_LONG).show();
            }
        } catch (Exception e) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(dlUrl)));
        }
    }

    private boolean verifySha256(File file, String expectedHex) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            FileInputStream fis = new FileInputStream(file);
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) > 0) md.update(buf, 0, n);
            fis.close();
            byte[] digest = md.digest();
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString().equalsIgnoreCase(expectedHex.trim());
        } catch (Exception e) { return false; }
    }

    private void installApk(File apkFile) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "اسمح بتثبيت التطبيقات من هذا المصدر لإكمال التحديث", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "تعذّر فتح مثبّت التحديث", Toast.LENGTH_LONG).show();
        }
    }

    private Button makeNavBtn(String label, android.view.View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(11);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.argb(46, 255, 255, 255));
        b.setPadding(16, 6, 16, 6);
        b.setMinimumHeight(0);
        b.setMinimumWidth(0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMarginStart(8);
        b.setLayoutParams(lp);
        b.setOnClickListener(listener);
        return b;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void buildWebShell() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(android.view.View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.rgb(238, 244, 252));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(18, 10, 18, 10);
        bar.setBackgroundColor(Color.rgb(10, 37, 64));

        TextView title = new TextView(this);
        title.setText("أبوتميم v" + BuildConfig.VERSION_NAME);
        title.setTextColor(Color.WHITE);
        title.setTextSize(12);
        title.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(title);

        bar.addView(makeNavBtn("الإدارة", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl() + "/erp"); }));
        bar.addView(makeNavBtn("المتجر", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl() + "/store"); }));
        bar.addView(makeNavBtn("تحديث", v -> checkForAppUpdate(true)));
        bar.addView(makeNavBtn("الخادم", v -> promptServerUrl()));

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.addJavascriptInterface(new AndroidPrintBridge(), "AndroidPrint");
        webView.addJavascriptInterface(new AndroidUpdateBridge(), "AndroidUpdate");

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " AbuTamimFoundation/" + BuildConfig.VERSION_CODE);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean needsVideo = false, needsAudio = false;
                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) needsVideo = true;
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) needsAudio = true;
                }
                List<String> needed = new ArrayList<>();
                if (needsVideo && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.CAMERA);
                }
                if (needsAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.RECORD_AUDIO);
                }
                if (needed.isEmpty()) {
                    request.grant(request.getResources());
                } else {
                    pendingWebPerm = request;
                    requestPermissions(needed.toArray(new String[0]), REQ_MEDIA_PERMS);
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("https://wa.me/") || url.startsWith("tel:") || url.startsWith("mailto:")) {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !isNetworkAvailable()) {
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                    Toast.makeText(MainActivity.this, "وضع عدم الاتصال: يتم التحميل من قاعدة البيانات المحلية", Toast.LENGTH_SHORT).show();
                }
            }
        });

        root.addView(bar);
        root.addView(webView);
        setContentView(root);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MEDIA_PERMS && pendingWebPerm != null) {
            boolean allOk = true;
            for (int r : grantResults) if (r != PackageManager.PERMISSION_GRANTED) allOk = false;
            if (allOk) pendingWebPerm.grant(pendingWebPerm.getResources());
            else pendingWebPerm.deny();
            pendingWebPerm = null;
        }
    }

    private void promptServerUrl() {
        EditText input = new EditText(this);
        input.setText(getServerUrl());
        input.setHint("https://abu-tamim-foundation.fly.dev");
        new AlertDialog.Builder(this)
                .setTitle("رابط خادم أبوتميم (HTTPS)")
                .setView(input)
                .setPositiveButton("حفظ واتصال", (d, w) -> {
                    String u = input.getText().toString().trim().replaceAll("/+$", "");
                    if (!u.startsWith("https://")) {
                        Toast.makeText(this, "يجب أن يبدأ الرابط بـ https://", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, u).apply();
                    applySmartCacheMode();
                    webView.loadUrl(u + "/erp");
                })
                .setNegativeButton("إلغاء", null)
                .show();
    }

    private void handleExitDoublePress() {
        if (webView != null && webView.canGoBack()) { webView.goBack(); return; }
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) super.onBackPressed();
        else { lastBackPressMs = now; Toast.makeText(this, "اضغط رجوع مرة أخرى للخروج", Toast.LENGTH_SHORT).show(); }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){return window.AtErp && window.AtErp.handleBack ? window.AtErp.handleBack() : false;})()",
                    res -> { if (!"true".equals(res)) handleExitDoublePress(); }
            );
            return;
        }
        handleExitDoublePress();
    }
}
