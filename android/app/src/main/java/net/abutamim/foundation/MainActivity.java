package net.abutamim.foundation;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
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

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        buildWebShell();
        webView.loadUrl(getServerUrl() + "/erp");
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

    @SuppressLint("SetJavaScriptEnabled")
    private void buildWebShell() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(android.view.View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.rgb(242, 247, 253));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(24, 16, 24, 16);
        bar.setBackgroundColor(Color.rgb(21, 68, 152));

        TextView title = new TextView(this);
        title.setText("أبوتميم ERP v" + BuildConfig.VERSION_NAME);
        title.setTextColor(Color.WHITE);
        title.setTextSize(15);
        title.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(title);

        Button btnErp = new Button(this);
        btnErp.setText("الإدارة");
        btnErp.setOnClickListener(v -> webView.loadUrl(getServerUrl().replaceAll("/+$", "") + "/erp"));
        bar.addView(btnErp);

        Button btnStore = new Button(this);
        btnStore.setText("المتجر");
        btnStore.setOnClickListener(v -> webView.loadUrl(getServerUrl().replaceAll("/+$", "") + "/store"));
        bar.addView(btnStore);

        Button btnCfg = new Button(this);
        btnCfg.setText("الخادم");
        btnCfg.setOnClickListener(v -> promptServerUrl());
        bar.addView(btnCfg);

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        webView.addJavascriptInterface(new AndroidPrintBridge(), "AndroidPrint");

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        webView.clearCache(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " AbuTamimFoundation/" + BuildConfig.VERSION_CODE);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.grant(request.getResources());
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
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "تعذّر الاتصال بالخادم — اضغط (الخادم) للتحقق من الرابط", Toast.LENGTH_LONG).show();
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
                    webView.loadUrl(u + "/erp");
                })
                .setNegativeButton("إلغاء", null)
                .show();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressMs = now;
            Toast.makeText(this, "اضغط رجوع مرة أخرى للخروج", Toast.LENGTH_SHORT).show();
        }
    }
}
