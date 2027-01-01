import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildEscPosBytes,
  buildRawBtUrl,
  bytesToBase64,
  calculateReceipt,
  formatMoney,
  formatTimestamp,
  incrementReceiptNumber,
  normalizePaperSize,
  parseNonNegative,
  roundMoney,
} from "../src/receipt.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("parseNonNegative handles valid, negative, and invalid inputs", () => {
  assert.equal(parseNonNegative("12.5"), 12.5);
  assert.equal(parseNonNegative(0), 0);
  assert.equal(parseNonNegative("-5"), 0);
  assert.equal(parseNonNegative(""), 0);
  assert.equal(parseNonNegative("abc"), 0);
  assert.equal(parseNonNegative(null), 0);
});

test("roundMoney avoids floating-point precision drift", () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney(1.005), 1.01);
});

test("calculateReceipt computes subtotal, discount, tax, and total accurately", () => {
  const result = calculateReceipt(
    [
      { name: "Coffee", qty: 2, price: 3.5 },
      { name: "Muffin", qty: 1, price: 4.25 },
      { name: "", qty: 1, price: 0 },
    ],
    { discount: 1.25, taxRate: 10 }
  );

  assert.equal(result.lines.length, 2);
  assert.equal(result.subtotal, 11.25);
  assert.equal(result.discount, 1.25);
  assert.equal(result.taxableAmount, 10);
  assert.equal(result.tax, 1);
  assert.equal(result.total, 11);
  assert.equal(result.itemCount, 3);
});

test("calculateReceipt clamps discount to subtotal and taxRate to 100", () => {
  const result = calculateReceipt([{ name: "Item", qty: 1, price: 10 }], {
    discount: 50,
    taxRate: 250,
  });

  assert.equal(result.discount, 10);
  assert.equal(result.taxableAmount, 0);
  assert.equal(result.taxRate, 100);
  assert.equal(result.tax, 0);
  assert.equal(result.total, 0);
});

test("formatMoney formats values with optional currency symbol", () => {
  assert.equal(formatMoney(12.5, "$"), "$12.50");
  assert.equal(formatMoney(0, "Rs. "), "Rs.0.00");
  assert.equal(formatMoney(7.1, ""), "7.10");
});

test("formatTimestamp returns YYYY-MM-DD HH:MM format", () => {
  const d = new Date(2027, 0, 5, 9, 4);
  assert.equal(formatTimestamp(d), "2027-01-05 09:04");
});

test("incrementReceiptNumber preserves prefixes and zero padding", () => {
  assert.equal(incrementReceiptNumber("0001"), "0002");
  assert.equal(incrementReceiptNumber("0009"), "0010");
  assert.equal(incrementReceiptNumber("REC-009"), "REC-010");
  assert.equal(incrementReceiptNumber("INV"), "INV-2");
  assert.equal(incrementReceiptNumber(""), "0001");
});

test("normalizePaperSize defaults safely to 58mm", () => {
  assert.equal(normalizePaperSize("80mm"), "80mm");
  assert.equal(normalizePaperSize("58mm"), "58mm");
  assert.equal(normalizePaperSize("A4"), "58mm");
});

test("PWA manifest in public/ is valid JSON and all referenced icons exist", () => {
  const manifestPath = path.join(rootDir, "public", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 4);
  for (const icon of manifest.icons) {
    const iconFile = path.join(rootDir, "public", icon.src.replace(/^\.\//, ""));
    assert.ok(fs.existsSync(iconFile), `Missing icon file: ${icon.src}`);
    assert.ok(fs.statSync(iconFile).size > 0, `Empty icon file: ${icon.src}`);
  }
});

test("React entry, App component, Express server, and service worker exist", () => {
  const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
  assert.ok(html.includes('rel="manifest" href="./manifest.json"'));
  assert.ok(html.includes('src="/src/main.jsx"'));
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "Avoid inline event handlers in HTML");

  const appJsx = fs.readFileSync(path.join(rootDir, "src", "App.jsx"), "utf8");
  assert.ok(appJsx.includes('id="rawbt-print-btn"'));
  assert.ok(appJsx.includes('id="print-btn"'));

  const serverJs = fs.readFileSync(path.join(rootDir, "server.js"), "utf8");
  assert.ok(serverJs.includes("express"));
  assert.ok(serverJs.includes("/api/health"));

  const swJs = fs.readFileSync(path.join(rootDir, "public", "sw.js"), "utf8");
  assert.ok(swJs.includes("pos-print-v7"));

  const sunmiJava = fs.readFileSync(
    path.join(rootDir, "android-sunmi", "app", "src", "main", "java", "com", "posprint", "sunmi", "MainActivity.java"),
    "utf8"
  );
  assert.ok(sunmiJava.includes("InnerPrinterManager"));
  assert.ok(sunmiJava.includes("sendRAWData"));
  assert.ok(sunmiJava.includes("SunmiPrinter"));

  const manifestXml = fs.readFileSync(
    path.join(rootDir, "android-sunmi", "app", "src", "main", "AndroidManifest.xml"),
    "utf8"
  );
  assert.ok(manifestXml.includes("woyou.aidlservice.jiuiv5"));
});

test("buildEscPosBytes encodes ESC/POS header, items, totals, and cut command", () => {
  const bytes = buildEscPosBytes({
    paperSize: "58mm",
    storeName: "Test Cafe",
    storeAddress: "Main Rd",
    storePhone: "12345",
    receiptNumber: "0007",
    receiptDate: "2027-01-01 11:15",
    currency: "$",
    items: [{ name: "Tea", qty: 2, price: 1.5 }],
    discount: 0.5,
    taxRate: 10,
    footerNote: "Visit again!",
  });

  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);
  assert.deepEqual([...bytes.slice(-4)], [0x1d, 0x56, 0x42, 0x00]);

  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.includes("Test Cafe"));
  assert.ok(text.includes("Tea x2"));
  assert.ok(text.includes("$3.00"));
  assert.ok(text.includes("TOTAL"));
  assert.ok(text.includes("$2.75"));
  assert.ok(text.includes("Visit again!"));
});

test("buildRawBtUrl returns valid Android Chrome RawBT intent URI", () => {
  const url = buildRawBtUrl({
    paperSize: "58mm",
    storeName: "Sunmi Shop",
    items: [{ name: "Pen", qty: 1, price: 2 }],
  });
  assert.ok(url.startsWith("intent:base64,"));
  assert.ok(url.includes("#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;"));
  assert.ok(!url.includes("play.google.com"));
  const b64 = url.slice("intent:base64,".length, url.indexOf("#Intent;"));
  const decoded = Buffer.from(b64, "base64").toString("latin1");
  assert.ok(decoded.includes("Sunmi Shop"));
  assert.ok(decoded.includes("Pen x1"));
  assert.equal(bytesToBase64(new Uint8Array([65, 66, 67])), "QUJD");
});
