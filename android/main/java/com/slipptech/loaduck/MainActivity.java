package com.slipptech.loaduck;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONObject;

public class MainActivity extends Activity {

    WebView webView;
    private Bridge bridge;
    private boolean pageLoaded = false;
    private String pendingUrl = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window w = getWindow();
        WindowCompat.setDecorFitsSystemWindows(w, false);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.rgb(11, 14, 21));
        if (Build.VERSION.SDK_INT >= 29) {
            w.setNavigationBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
        c.setAppearanceLightStatusBars(false);
        c.setAppearanceLightNavigationBars(false);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.rgb(11, 14, 21));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " LOADUCK/1.6.1");

        bridge = new Bridge(this);
        webView.addJavascriptInterface(bridge, "Android");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String u = request.getUrl().toString();
                if (u.startsWith("file://")) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (Throwable ignored) {}
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith("file://")) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)));
                } catch (Throwable ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                applySafeArea();
                String pending = takePendingUrl();
                if (!pending.isEmpty()) deliverIntake(pending);
            }
        });

        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, insets) -> {
            updateInsets(insets);
            return insets;
        });

        LoaduckApp.setEngineListener((ready, error, version) -> runOnUiThread(() -> {
            JSONObject o = new JSONObject();
            try {
                o.put("ready", ready);
                o.put("error", error == null ? "" : error);
                o.put("version", version == null ? "" : version);
            } catch (Exception ignored) {}
            js("window.LU&&window.LU.event&&window.LU.event('engine'," + JSONObject.quote(o.toString()) + ")");
        }));

        handleIntent(getIntent());
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    private void updateInsets(WindowInsetsCompat insets) {
        float d = getResources().getDisplayMetrics().density;
        int top = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top;
        int bottom = Math.max(insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom,
                insets.getInsets(WindowInsetsCompat.Type.systemGestures()).bottom);
        int ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
        String js = "document.documentElement.style.setProperty('--safe-top','" + (top / d) + "px');"
                + "document.documentElement.style.setProperty('--safe-bottom','" + (bottom / d) + "px');"
                + "document.documentElement.style.setProperty('--ime','" + (ime / d) + "px');";
        js(js);
    }

    private void applySafeArea() {
        View decor = getWindow().getDecorView();
        WindowInsets wi = decor.getRootWindowInsets();
        if (wi != null) {
            if (Build.VERSION.SDK_INT >= 30) {
                float d = getResources().getDisplayMetrics().density;
                int top = wi.getInsets(WindowInsets.Type.statusBars()).top;
                int bottom = wi.getInsets(WindowInsets.Type.navigationBars()).bottom;
                String code = "document.documentElement.style.setProperty('--safe-top','" + (top / d) + "px');"
                        + "document.documentElement.style.setProperty('--safe-bottom','" + (bottom / d) + "px');";
                js(code);
            }
        }
        js("document.documentElement.style.setProperty('--native','1');");
    }

    private void js(String code) {
        if (webView == null) return;
        webView.post(() -> {
            try {
                webView.evaluateJavascript(code, null);
            } catch (Throwable ignored) {}
        });
    }

    // ── Link intake (share sheet) ───────────────────────────────────────

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text == null) return;
            String raw = text.toString();
            String url = Util.extractUrl(raw);
            if (url.isEmpty()) url = Util.cleanUrl(raw);
            if (url.isEmpty()) return;
            if (pageLoaded) deliverIntake(url);
            else pendingUrl = url;
        }
    }

    private void deliverIntake(String url) {
        js("window.LU&&window.LU.intake&&window.LU.intake(" + JSONObject.quote(url) + ")");
    }

    synchronized String takePendingUrl() {
        String u = pendingUrl;
        pendingUrl = "";
        return u;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (bridge != null) bridge.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onResume() {
        super.onResume();
        js("window.LU&&window.LU.event&&window.LU.event('resume','{}')");
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("window.LU&&window.LU.onBack?String(window.LU.onBack()):'false'", value -> {
            String v = value == null ? "" : value.replace("\"", "");
            if (!"true".equals(v)) {
                moveTaskToBack(true);
            }
        });
    }
}
