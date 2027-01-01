package com.posprint.sunmi;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterException;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.SunmiPrinterService;

public class MainActivity extends AppCompatActivity {

    private WebView webView;
    private volatile SunmiPrinterService sunmiPrinterService = null;

    private final InnerPrinterCallback innerPrinterCallback = new InnerPrinterCallback() {
        @Override
        protected void onConnected(SunmiPrinterService service) {
            sunmiPrinterService = service;
            runOnUiThread(() ->
                Toast.makeText(MainActivity.this, "Sunmi printer connected", Toast.LENGTH_SHORT).show()
            );
        }

        @Override
        protected void onDisconnected() {
            sunmiPrinterService = null;
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setWebViewClient(new WebViewClient());
        webView.addJavascriptInterface(new SunmiPrinterBridge(), "SunmiPrinter");

        bindSunmiPrinter();

        // Load bundled React build directly from APK assets (100% offline).
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    private void bindSunmiPrinter() {
        try {
            InnerPrinterManager.getInstance().bindService(this, innerPrinterCallback);
        } catch (InnerPrinterException e) {
            Toast.makeText(this, "Could not bind Sunmi printer: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onDestroy() {
        try {
            InnerPrinterManager.getInstance().unBindService(this, innerPrinterCallback);
        } catch (InnerPrinterException ignored) {
            // Safe to ignore if service was already unbound.
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    public class SunmiPrinterBridge {

        @JavascriptInterface
        public boolean isAvailable() {
            return sunmiPrinterService != null;
        }

        @JavascriptInterface
        public boolean printRawBase64(String base64Data) {
            SunmiPrinterService service = sunmiPrinterService;
            if (service == null) {
                bindSunmiPrinter();
                return false;
            }
            try {
                byte[] rawBytes = Base64.decode(base64Data, Base64.DEFAULT);
                service.sendRAWData(rawBytes, null);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean printText(String text) {
            SunmiPrinterService service = sunmiPrinterService;
            if (service == null) {
                bindSunmiPrinter();
                return false;
            }
            try {
                service.printText(text, null);
                service.lineWrap(3, null);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void cutPaper() {
            SunmiPrinterService service = sunmiPrinterService;
            if (service == null) return;
            try {
                service.cutPaper(null);
            } catch (Exception ignored) {
                // Models without an auto-cutter safely ignore this.
            }
        }
    }
}
