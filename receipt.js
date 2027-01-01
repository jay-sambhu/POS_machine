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
