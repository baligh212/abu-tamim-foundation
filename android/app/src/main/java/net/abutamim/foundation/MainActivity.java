package net.abutamim.foundation;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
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

public class MainActivity extends Activity {
    private static final String PREFS = "at_erp_prefs";
    private static final String KEY_URL = "server_url";
    private WebView webView;
    private long lastBackPressMs = 0L;

    private String getServerUrl() {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = sp.getString(KEY_URL, "").trim();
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
        buildWebShell();
        applySmartCacheMode();
        webView.loadUrl(getServerUrl() + "/erp");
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

    private Button makeNavBtn(String label, android.view.View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(12);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.argb(46, 255, 255, 255));
        b.setPadding(18, 6, 18, 6);
        b.setMinimumHeight(0);
        b.setMinimumWidth(0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMarginStart(10);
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
        bar.setPadding(20, 10, 20, 10);
        bar.setBackgroundColor(Color.rgb(10, 37, 64));

        TextView title = new TextView(this);
        title.setText("أبوتميم v" + BuildConfig.VERSION_NAME);
        title.setTextColor(Color.WHITE);
        title.setTextSize(13);
        title.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(title);

        bar.addView(makeNavBtn("الإدارة", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl().replaceAll("/+$", "") + "/erp"); }));
        bar.addView(makeNavBtn("المتجر", v -> { applySmartCacheMode(); webView.loadUrl(getServerUrl().replaceAll("/+$", "") + "/store"); }));
        bar.addView(makeNavBtn("الخادم", v -> promptServerUrl()));

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.addJavascriptInterface(new AndroidPrintBridge(), "AndroidPrint");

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
            public void onPermissionRequest(PermissionRequest request) { request.grant(request.getResources()); }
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

    private void promptServerUrl() {
        EditText input = new EditText(this);
        input.setText(getServerUrl());
        input.setHint("https://abu-tamim-foundation.fly.dev");
        new AlertDialog.Builder(this)
                .setTitle("رابط خادم أبوتميم ERP (HTTPS)")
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
