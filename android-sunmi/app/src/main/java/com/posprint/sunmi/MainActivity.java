package com.posprint.sunmi;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterException;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.SunmiPrinterService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_URL = "https://" + APP_HOST + "/index.html";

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

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!"https".equalsIgnoreCase(uri.getScheme()) || !APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return super.shouldInterceptRequest(view, request);
                }

                String path = uri.getPath();
                if (path == null || path.isEmpty() || "/".equals(path)) {
                    path = "/index.html";
                }
                String assetPath = "www" + path;
                try {
                    InputStream stream = getAssets().open(assetPath);
                    return new WebResourceResponse(guessMimeType(assetPath), "UTF-8", stream);
                } catch (IOException e) {
                    // Fallback to index.html for SPA routes.
                    try {
                        InputStream stream = getAssets().open("www/index.html");
                        return new WebResourceResponse("text/html", "UTF-8", stream);
                    } catch (IOException ignored) {
                        return null;
                    }
                }
            }
        });

        webView.addJavascriptInterface(new SunmiPrinterBridge(), "SunmiPrinter");

        bindSunmiPrinter();

        // Load bundled React app over a virtual HTTPS origin so ES modules
        // (<script type="module" crossorigin>) and localStorage work with zero CORS errors.
        webView.loadUrl(APP_URL);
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
        public boolean printReceiptJson(String jsonPayload) {
            SunmiPrinterService service = sunmiPrinterService;
            if (service == null) {
                bindSunmiPrinter();
                return false;
            }
            try {
                JSONObject data = new JSONObject(jsonPayload);
                String storeName = data.optString("storeName", "My Shop").trim();
                if (storeName.isEmpty()) storeName = "My Shop";
                String storeAddress = data.optString("storeAddress", "").trim();
                String storePhone = data.optString("storePhone", "").trim();
                String receiptNumber = data.optString("receiptNumber", "-").trim();
                String receiptDate = data.optString("receiptDate", "").trim();
                String subtotal = data.optString("subtotal", "0.00");
                String discount = data.optString("discount", "");
                String taxLabel = data.optString("taxLabel", "");
                String tax = data.optString("tax", "");
                String total = data.optString("total", "0.00");
                String footerNote = data.optString("footerNote", "").trim();
                JSONArray items = data.optJSONArray("items");

                float bodySize = 8f;
                // At 8f on Sunmi V3 (48mm printable width), ~48 chars fit edge-to-edge.
                String divider = "------------------------------------------------\n";

                service.printerInit(null);
                // Explicitly clear bold/underline via ESC/POS before native text calls.
                service.sendRAWData(new byte[]{0x1B, 0x2D, 0x00, 0x1B, 0x45, 0x00, 0x1D, 0x21, 0x00}, null);

                // Store header (centered, clean size)
                service.setAlignment(1, null);
                service.setFontSize(10f, null);
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x01}, null);
                service.printText(storeName + "\n", null);
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x00}, null);

                service.setFontSize(6f, null);
                if (!storeAddress.isEmpty()) service.printText(storeAddress + "\n", null);
                if (!storePhone.isEmpty()) service.printText(storePhone + "\n", null);

                // Meta (full 48-col width, no extra divider above/below)
                service.setAlignment(0, null);
                service.setFontSize(bodySize, null);
                service.printText("\n", null);
                service.printColumnsText(
                    new String[]{"Receipt:", receiptNumber},
                    new int[]{16, 32},
                    new int[]{0, 2},
                    null
                );
                service.printColumnsText(
                    new String[]{"Date:", receiptDate},
                    new int[]{12, 36},
                    new int[]{0, 2},
                    null
                );

                // Single clean divider before items
                service.printText(divider, null);

                // Items table (full 48-col width)
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x01}, null);
                service.printColumnsText(
                    new String[]{"Item", "Qty", "Amt"},
                    new int[]{26, 8, 14},
                    new int[]{0, 2, 2},
                    null
                );
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x00}, null);

                if (items == null || items.length() == 0) {
                    service.setAlignment(1, null);
                    service.printText("No items\n", null);
                    service.setAlignment(0, null);
                } else {
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject item = items.getJSONObject(i);
                        service.printColumnsText(
                            new String[]{
                                item.optString("name", "Item"),
                                item.optString("qty", "1"),
                                item.optString("amount", "0.00")
                            },
                            new int[]{26, 8, 14},
                            new int[]{0, 2, 2},
                            null
                        );
                    }
                }

                // Single clean divider before totals
                service.printText(divider, null);

                // Totals (full 48-col width)
                service.printColumnsText(
                    new String[]{"Subtotal", subtotal},
                    new int[]{26, 22},
                    new int[]{0, 2},
                    null
                );
                if (!discount.isEmpty()) {
                    service.printColumnsText(
                        new String[]{"Discount", discount},
                        new int[]{26, 22},
                        new int[]{0, 2},
                        null
                    );
                }
                if (!tax.isEmpty()) {
                    service.printColumnsText(
                        new String[]{taxLabel, tax},
                        new int[]{26, 22},
                        new int[]{0, 2},
                        null
                    );
                }

                // TOTAL at 10f (~38 chars across 48mm)
                service.setFontSize(10f, null);
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x01}, null);
                service.printColumnsText(
                    new String[]{"TOTAL", total},
                    new int[]{18, 20},
                    new int[]{0, 2},
                    null
                );
                service.sendRAWData(new byte[]{0x1B, 0x45, 0x00}, null);

                if (!footerNote.isEmpty()) {
                    service.setAlignment(1, null);
                    service.setFontSize(6f, null);
                    service.printText("\n" + footerNote + "\n", null);
                }

                service.lineWrap(4, null);
                return true;
            } catch (Exception e) {
                return false;
            }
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
                // Strip leading ESC @ (0x1B 0x40) so it does not reset setFontSize(22f).
                int offset = 0;
                if (rawBytes.length >= 2 && rawBytes[0] == 0x1B && rawBytes[1] == 0x40) {
                    offset = 2;
                }
                byte[] payload = new byte[rawBytes.length - offset];
                System.arraycopy(rawBytes, offset, payload, 0, payload.length);

                service.printerInit(null);
                // Force crisp compact 58mm thermal font (32 cols/line on Sunmi V3).
                service.setFontSize(22f, null);
                service.sendRAWData(new byte[]{0x1B, 0x2D, 0x00, 0x1D, 0x21, 0x00}, null);
                service.sendRAWData(payload, null);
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
