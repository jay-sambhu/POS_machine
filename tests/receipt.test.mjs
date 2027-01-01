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
} from "../receipt.js";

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
      { name: "", qty: 1, price: 0 }, // ignored empty row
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

test("PWA manifest is valid JSON and all referenced icons exist", () => {
  const manifestPath = path.join(rootDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    const iconFile = path.join(rootDir, icon.src.replace(/^\.\//, ""));
    assert.ok(fs.existsSync(iconFile), `Missing icon file: ${icon.src}`);
    assert.ok(fs.statSync(iconFile).size > 0, `Empty icon file: ${icon.src}`);
  }
});

test("Service worker asset list only references existing files", () => {
  const swContent = fs.readFileSync(path.join(rootDir, "sw.js"), "utf8");
  const matches = [...swContent.matchAll(/"(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(matches.length >= 5, "Expected cached asset list in sw.js");
  for (const asset of matches) {
    const filePath = path.join(rootDir, asset.replace(/^\.\//, ""));
    assert.ok(fs.existsSync(filePath), `Missing SW asset: ${asset}`);
  }
});

test("index.html links manifest, stylesheet, module script, and has no inline event handlers", () => {
  const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
  assert.ok(html.includes('rel="manifest" href="./manifest.json"'));
  assert.ok(html.includes('href="./styles.css"'));
  assert.ok(html.includes('src="./app.js"'));
  assert.ok(html.includes('id="rawbt-print-btn"'));
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "Avoid inline event handlers in HTML");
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
  // Starts with ESC @ (0x1B 0x40)
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);
  // Ends with GS V 66 0 (cut)
  assert.deepEqual([...bytes.slice(-4)], [0x1d, 0x56, 0x42, 0x00]);

  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.includes("Test Cafe"));
  assert.ok(text.includes("Tea x2"));
  assert.ok(text.includes("$3.00"));
  assert.ok(text.includes("TOTAL"));
  assert.ok(text.includes("$2.75"));
  assert.ok(text.includes("Visit again!"));
});

test("buildRawBtUrl returns valid rawbt base64 URI", () => {
  const url = buildRawBtUrl({
    paperSize: "58mm",
    storeName: "Sunmi Shop",
    items: [{ name: "Pen", qty: 1, price: 2 }],
  });
  assert.ok(url.startsWith("rawbt:data:text/plain;base64,"));
  const b64 = url.replace("rawbt:data:text/plain;base64,", "");
  const decoded = Buffer.from(b64, "base64").toString("latin1");
  assert.ok(decoded.includes("Sunmi Shop"));
  assert.ok(decoded.includes("Pen x1"));
  assert.equal(bytesToBase64(new Uint8Array([65, 66, 67])), "QUJD");
});
