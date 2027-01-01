/**
 * Pure receipt calculation and formatting helpers.
 * Safe to import in both browser ES modules and Node.js tests.
 */

/**
 * Parse a finite non-negative number from user input.
 * @param {unknown} value
 * @returns {number}
 */
export function parseNonNegative(value) {
  const num = Number.parseFloat(String(value ?? "").trim());
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
}

/**
 * Round a currency value to 2 decimal places accurately.
 * @param {number} value
 * @returns {number}
 */
export function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Compute receipt totals from line items, optional discount, and optional tax %.
 * @param {Array<{name?: string, qty?: number|string, price?: number|string}>} items
 * @param {{discount?: number|string, taxRate?: number|string}} [options]
 * @returns {{
 *   lines: Array<{name: string, qty: number, price: number, total: number}>,
 *   subtotal: number,
 *   discount: number,
 *   taxableAmount: number,
 *   taxRate: number,
 *   tax: number,
 *   total: number,
 *   itemCount: number
 * }}
 */
export function calculateReceipt(items, options = {}) {
  const rawItems = Array.isArray(items) ? items : [];
  const lines = rawItems.map((item) => {
    const name = String(item?.name ?? "").trim();
    const qty = parseNonNegative(item?.qty);
    const price = parseNonNegative(item?.price);
    const total = roundMoney(qty * price);
    return { name, qty, price, total };
  });

  const activeLines = lines.filter((line) => line.name.length > 0 || line.total > 0);
  const subtotal = roundMoney(activeLines.reduce((sum, line) => sum + line.total, 0));

  const requestedDiscount = roundMoney(parseNonNegative(options.discount));
  const discount = Math.min(requestedDiscount, subtotal);

  const taxableAmount = roundMoney(Math.max(0, subtotal - discount));
  const taxRate = Math.min(100, parseNonNegative(options.taxRate));
  const tax = roundMoney(taxableAmount * (taxRate / 100));
  const total = roundMoney(taxableAmount + tax);
  const itemCount = activeLines.reduce((sum, line) => sum + line.qty, 0);

  return {
    lines: activeLines,
    subtotal,
    discount,
    taxableAmount,
    taxRate,
    tax,
    total,
    itemCount: roundMoney(itemCount),
  };
}

/**
 * Format a numeric value as a currency string.
 * @param {number} amount
 * @param {string} [currency="$"]
 * @returns {string}
 */
export function formatMoney(amount, currency = "$") {
  const safeCurrency = String(currency ?? "").trim();
  const formatted = roundMoney(Number.isFinite(amount) ? amount : 0).toFixed(2);
  return safeCurrency ? `${safeCurrency}${formatted}` : formatted;
}

/**
 * Format a Date object into a concise receipt timestamp.
 * @param {Date} [date]
 * @returns {string}
 */
export function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

/**
 * Increment a receipt number string (e.g. "0001" -> "0002", "REC-009" -> "REC-010").
 * @param {string} current
 * @returns {string}
 */
export function incrementReceiptNumber(current) {
  const str = String(current ?? "").trim();
  if (!str) return "0001";
  const match = str.match(/^(.*?)(\d+)$/);
  if (!match) return `${str}-2`;
  const prefix = match[1];
  const digits = match[2];
  const next = String(Number.parseInt(digits, 10) + 1).padStart(digits.length, "0");
  return `${prefix}${next}`;
}

/**
 * Normalize paper width to supported thermal receipt widths.
 * @param {string} value
 * @returns {"58mm" | "80mm"}
 */
export function normalizePaperSize(value) {
  return value === "80mm" ? "80mm" : "58mm";
}

function padTwoColumn(left, right, width) {
  const safeLeft = String(left ?? "");
  const safeRight = String(right ?? "");
  const space = Math.max(1, width - safeLeft.length - safeRight.length);
  if (safeLeft.length + 1 + safeRight.length <= width) {
    return safeLeft + " ".repeat(space) + safeRight;
  }
  const maxLeft = Math.max(1, width - safeRight.length - 1);
  return `${safeLeft.slice(0, maxLeft)} ${safeRight}`;
}

function encodeAsciiLine(text) {
  // Strip non-ASCII chars for universal ESC/POS compatibility across thermal printers.
  const clean = String(text ?? "").replace(/[^\x20-\x7E]/g, " ");
  return Array.from(`${clean}\n`, (ch) => ch.charCodeAt(0));
}

/**
 * Build raw ESC/POS bytes for 58mm (32 cols) or 80mm (48 cols) thermal printers.
 * Works cleanly on Sunmi V3 built-in 58mm printer via RawBT.
 * @param {{
 *   paperSize?: string,
 *   storeName?: string,
 *   storeAddress?: string,
 *   storePhone?: string,
 *   receiptNumber?: string,
 *   receiptDate?: string,
 *   currency?: string,
 *   footerNote?: string,
 *   items?: Array<{name?: string, qty?: number|string, price?: number|string}>,
 *   discount?: number|string,
 *   taxRate?: number|string,
 * }} data
 * @returns {Uint8Array}
 */
export function buildEscPosBytes(data = {}) {
  const paper = normalizePaperSize(data.paperSize);
  const cols = paper === "80mm" ? 48 : 32;
  const currency = String(data.currency ?? "$").trim();
  const divider = "-".repeat(cols);
  const calc = calculateReceipt(data.items, {
    discount: data.discount,
    taxRate: data.taxRate,
  });

  const out = [];
  const push = (...bytes) => out.push(...bytes);
  const line = (text = "") => push(...encodeAsciiLine(text));

  // ESC @ - Initialize printer
  push(0x1b, 0x40);
  // ESC a 1 - Align center
  push(0x1b, 0x61, 0x01);
  // Bold on + Double height/width off for clean 58mm fit (double height only)
  push(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  line(String(data.storeName ?? "").trim() || "My Shop");
  // Normal size + Bold off
  push(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  const address = String(data.storeAddress ?? "").trim();
  const phone = String(data.storePhone ?? "").trim();
  if (address) line(address);
  if (phone) line(phone);

  // Align left
  push(0x1b, 0x61, 0x00);
  line(divider);
  const recNo = String(data.receiptNumber ?? "").trim();
  line(padTwoColumn("Receipt:", recNo ? `#${recNo}` : "-", cols));
  line(padTwoColumn("Date:", String(data.receiptDate ?? "").trim() || formatTimestamp(new Date()), cols));
  line(divider);

  // Items header
  line(padTwoColumn("Item (Qty)", "Amt", cols));
  line(divider);

  if (calc.lines.length === 0) {
    push(0x1b, 0x61, 0x01);
    line("No items");
    push(0x1b, 0x61, 0x00);
  } else {
    for (const item of calc.lines) {
      const label = `${item.name || "Item"} x${item.qty}`;
      line(padTwoColumn(label, formatMoney(item.total, currency), cols));
    }
  }

  line(divider);
  line(padTwoColumn("Subtotal", formatMoney(calc.subtotal, currency), cols));
  if (calc.discount > 0) {
    line(padTwoColumn("Discount", `-${formatMoney(calc.discount, currency)}`, cols));
  }
  if (calc.taxRate > 0) {
    line(padTwoColumn(`Tax (${calc.taxRate}%)`, formatMoney(calc.tax, currency), cols));
  }

  // Bold TOTAL
  push(0x1b, 0x45, 0x01);
  line(padTwoColumn("TOTAL", formatMoney(calc.total, currency), cols));
  push(0x1b, 0x45, 0x00);

  line(divider);
  const footer = String(data.footerNote ?? "").trim();
  if (footer) {
    push(0x1b, 0x61, 0x01);
    for (const fLine of footer.split(/\r?\n/)) {
      line(fLine);
    }
  }

  // Feed paper for Sunmi tear-off & partial cut (ignored safely if no cutter)
  line("");
  line("");
  line("");
  push(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(out);
}

/**
 * Convert a Uint8Array to Base64 in both browser and Node.js.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Build an Android Chrome Intent URI for direct ESC/POS printing via RawBT on Sunmi V3.
 * Uses the official Chrome intent format with explicit package name for reliability.
 * @param {Parameters<typeof buildEscPosBytes>[0]} data
 * @returns {string}
 */
export function buildRawBtUrl(data) {
  const base64 = bytesToBase64(buildEscPosBytes(data));
  const fallback = encodeURIComponent(
    "https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter"
  );
  return `intent:base64,${base64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;S.browser_fallback_url=${fallback};end;`;
}
