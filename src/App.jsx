import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildEscPosBytes,
  buildRawBtUrl,
  bytesToBase64,
  calculateReceipt,
  formatMoney,
  formatTimestamp,
  incrementReceiptNumber,
  normalizePaperSize,
} from "./receipt.js";

const STORAGE_KEY = "pos-print-settings-v1";

const DEFAULT_SETTINGS = {
  paperSize: "58mm",
  storeName: "My Shop",
  storeAddress: "",
  storePhone: "",
  currency: "$",
  receiptNumber: "0001",
  taxRate: "0",
  footerNote: "Thank you for your purchase!",
  autoIncrement: true,
};

function loadInitialSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      paperSize: normalizePaperSize(parsed?.paperSize),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function updatePrintPageStyle(size, heightMm = null) {
  const styleEl = document.getElementById("print-page-style");
  if (!styleEl) return;
  const paper = normalizePaperSize(size);
  if (heightMm && Number.isFinite(heightMm) && heightMm > 0) {
    styleEl.textContent = `@page { size: ${paper} ${Math.ceil(heightMm)}mm; margin: 0mm; }`;
  } else {
    // Explicit default roll height instead of "auto" so browsers don't fall back to A4.
    styleEl.textContent = `@page { size: ${paper} 200mm; margin: 0mm; }`;
  }
}

export default function App() {
  const [settings, setSettings] = useState(loadInitialSettings);
  const [receiptDate, setReceiptDate] = useState(() => formatTimestamp(new Date()));
  const [discount, setDiscount] = useState("0");
  const [items, setItems] = useState([{ id: 1, name: "", qty: "1", price: "" }]);
  const nextItemIdRef = useRef(2);
  const receiptRef = useRef(null);
  const itemInputRefs = useRef(new Map());
  const toastTimerRef = useRef(null);

  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [toast, setToast] = useState("");

  const showToast = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 2600);
  }, []);

  const updateSetting = useCallback((key, value) => {
    setSettings((prev) => ({
      ...prev,
      [key]: key === "paperSize" ? normalizePaperSize(value) : value,
    }));
  }, []);

  // Persist store settings whenever they change.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors in restricted browsing modes.
    }
  }, [settings]);

  // Keep @page rule synchronized with selected thermal paper width.
  useEffect(() => {
    updatePrintPageStyle(settings.paperSize);
  }, [settings.paperSize]);

  // Online/offline status & PWA install prompt handlers.
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      showToast("POS Print installed on device");
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [showToast]);

  const advanceReceiptNumberIfEnabled = useCallback(() => {
    setSettings((prev) => {
      if (!prev.autoIncrement) return prev;
      const nextNo = incrementReceiptNumber(prev.receiptNumber);
      setReceiptDate(formatTimestamp(new Date()));
      showToast(`Next receipt: #${nextNo}`);
      return { ...prev, receiptNumber: nextNo };
    });
  }, [showToast]);

  useEffect(() => {
    window.addEventListener("afterprint", advanceReceiptNumberIfEnabled);
    return () => window.removeEventListener("afterprint", advanceReceiptNumberIfEnabled);
  }, [advanceReceiptNumberIfEnabled]);

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  const calc = useMemo(
    () =>
      calculateReceipt(items, {
        discount,
        taxRate: settings.taxRate,
      }),
    [items, discount, settings.taxRate]
  );

  const currency = settings.currency.trim();
  const paper = normalizePaperSize(settings.paperSize);

  const addItem = () => {
    const id = nextItemIdRef.current++;
    setItems((prev) => [...prev, { id, name: "", qty: "1", price: "" }]);
    requestAnimationFrame(() => {
      itemInputRefs.current.get(id)?.focus();
    });
  };

  const updateItem = (id, field, value) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  const removeItem = (id) => {
    setItems((prev) => {
      const remaining = prev.filter((item) => item.id !== id);
      if (remaining.length === 0) {
        const newId = nextItemIdRef.current++;
        return [{ id: newId, name: "", qty: "1", price: "" }];
      }
      return remaining;
    });
  };

  const resetReceipt = () => {
    const id = nextItemIdRef.current++;
    setItems([{ id, name: "", qty: "1", price: "" }]);
    setDiscount("0");
    setReceiptDate(formatTimestamp(new Date()));
    showToast("Started a new receipt");
    requestAnimationFrame(() => {
      itemInputRefs.current.get(id)?.focus();
    });
  };

  const hasSunmiBridge =
    typeof window !== "undefined" &&
    typeof window.SunmiPrinter === "object" &&
    window.SunmiPrinter !== null &&
    typeof window.SunmiPrinter.printRawBase64 === "function";

  const buildCurrentReceiptPayload = useCallback(
    () => ({
      paperSize: paper,
      storeName: settings.storeName,
      storeAddress: settings.storeAddress,
      storePhone: settings.storePhone,
      receiptNumber: settings.receiptNumber,
      receiptDate: receiptDate.trim() || formatTimestamp(new Date()),
      currency: settings.currency,
      footerNote: settings.footerNote,
      items,
      discount,
      taxRate: settings.taxRate,
    }),
    [
      paper,
      settings.storeName,
      settings.storeAddress,
      settings.storePhone,
      settings.receiptNumber,
      settings.currency,
      settings.footerNote,
      settings.taxRate,
      receiptDate,
      items,
      discount,
    ]
  );

  const handlePrint = (event) => {
    event.preventDefault();
    if (!receiptDate.trim()) {
      setReceiptDate(formatTimestamp(new Date()));
    }

    // Inside the Sunmi Android wrapper APK, print directly via native InnerPrinterManager.
    if (hasSunmiBridge) {
      try {
        let ok = false;
        if (typeof window.SunmiPrinter.printReceiptJson === "function") {
          const payload = {
            storeName: settings.storeName.trim() || "My Shop",
            storeAddress: settings.storeAddress.trim(),
            storePhone: settings.storePhone.trim(),
            receiptNumber: settings.receiptNumber.trim() ? `#${settings.receiptNumber.trim()}` : "-",
            receiptDate: receiptDate.trim() || formatTimestamp(new Date()),
            items: calc.lines.map((line) => ({
              name: line.name || "Item",
              qty: String(line.qty),
              amount: formatMoney(line.total, currency),
            })),
            subtotal: formatMoney(calc.subtotal, currency),
            discount: calc.discount > 0 ? `-${formatMoney(calc.discount, currency)}` : "",
            taxLabel: calc.taxRate > 0 ? `Tax (${calc.taxRate}%)` : "",
            tax: calc.taxRate > 0 ? formatMoney(calc.tax, currency) : "",
            total: formatMoney(calc.total, currency),
            footerNote: settings.footerNote.trim(),
          };
          ok = window.SunmiPrinter.printReceiptJson(JSON.stringify(payload));
        } else {
          const bytes = buildEscPosBytes(buildCurrentReceiptPayload());
          ok = window.SunmiPrinter.printRawBase64(bytesToBase64(bytes));
        }
        if (ok) {
          showToast("Printed on Sunmi internal printer");
          advanceReceiptNumberIfEnabled();
          return;
        }
        showToast("Sunmi printer not ready — check paper & service");
        return;
      } catch (err) {
        showToast(`Sunmi print error: ${err?.message || "unknown"}`);
        return;
      }
    }

    const rect = receiptRef.current?.getBoundingClientRect();
    if (rect) {
      const heightMm = Math.max(80, (rect.height * 25.4) / 96 + 12);
      updatePrintPageStyle(paper, heightMm);
    }
    window.print();
  };

  const handleRawBtPrint = () => {
    if (!receiptDate.trim()) {
      setReceiptDate(formatTimestamp(new Date()));
    }
    showToast("Opening RawBT / Sunmi printer...");
    setTimeout(advanceReceiptNumberIfEnabled, 800);
  };

  const rawBtUrl = useMemo(() => buildRawBtUrl(buildCurrentReceiptPayload()), [buildCurrentReceiptPayload]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const displayStoreName = settings.storeName.trim() || "My Shop";
  const displayAddress = settings.storeAddress.trim();
  const displayPhone = settings.storePhone.trim();
  const displayRecNo = settings.receiptNumber.trim();
  const displayDate = receiptDate.trim() || formatTimestamp(new Date());
  const displayFooter = settings.footerNote.trim();

  return (
    <>
      <header className="app-header no-print">
        <div className="brand">
          <img src="./icons/icon.svg" alt="" width="32" height="32" className="brand-icon" />
          <div>
            <h1>POS Print</h1>
            <p className="subtitle">Thermal Receipt Printer</p>
          </div>
        </div>

        <div className="header-actions">
          <span
            id="connection-status"
            className={`status-badge${isOnline ? "" : " offline"}`}
            role="status"
            aria-live="polite"
          >
            {isOnline ? "Online" : "Offline Ready"}
          </span>
          {installPrompt && (
            <button type="button" id="install-btn" className="btn btn-secondary" onClick={handleInstall}>
              Install App
            </button>
          )}
        </div>
      </header>

      <main className="workspace">
        <section className="editor-panel no-print" aria-labelledby="editor-heading">
          <h2 id="editor-heading" className="visually-hidden">
            Receipt Editor
          </h2>

          <form id="receipt-form" onSubmit={handlePrint} noValidate>
            <fieldset className="card paper-fieldset">
              <legend>Paper Size</legend>
              <div className="radio-group">
                <label className="radio-pill" htmlFor="paper-58">
                  <input
                    type="radio"
                    id="paper-58"
                    name="paperSize"
                    value="58mm"
                    checked={paper === "58mm"}
                    onChange={() => updateSetting("paperSize", "58mm")}
                  />
                  <span>58mm (Compact)</span>
                </label>
                <label className="radio-pill" htmlFor="paper-80">
                  <input
                    type="radio"
                    id="paper-80"
                    name="paperSize"
                    value="80mm"
                    checked={paper === "80mm"}
                    onChange={() => updateSetting("paperSize", "80mm")}
                  />
                  <span>80mm (Standard)</span>
                </label>
              </div>
            </fieldset>

            <fieldset className="card">
              <legend>Store Header</legend>
              <div className="field-grid">
                <div className="field field-full">
                  <label htmlFor="store-name">Store Name</label>
                  <input
                    type="text"
                    id="store-name"
                    name="storeName"
                    placeholder="My Shop"
                    maxLength={60}
                    autoComplete="organization"
                    value={settings.storeName}
                    onChange={(e) => updateSetting("storeName", e.target.value)}
                  />
                </div>

                <div className="field field-full">
                  <label htmlFor="store-address">Address</label>
                  <input
                    type="text"
                    id="store-address"
                    name="storeAddress"
                    placeholder="123 Main Street"
                    maxLength={120}
                    autoComplete="street-address"
                    value={settings.storeAddress}
                    onChange={(e) => updateSetting("storeAddress", e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="store-phone">Phone</label>
                  <input
                    type="tel"
                    id="store-phone"
                    name="storePhone"
                    placeholder="+977 9800000000"
                    maxLength={30}
                    autoComplete="tel"
                    value={settings.storePhone}
                    onChange={(e) => updateSetting("storePhone", e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="currency">Currency</label>
                  <input
                    type="text"
                    id="currency"
                    name="currency"
                    maxLength={6}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={settings.currency}
                    onChange={(e) => updateSetting("currency", e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="receipt-number">Receipt #</label>
                  <input
                    type="text"
                    id="receipt-number"
                    name="receiptNumber"
                    maxLength={24}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={settings.receiptNumber}
                    onChange={(e) => updateSetting("receiptNumber", e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="receipt-date">Date &amp; Time</label>
                  <input
                    type="text"
                    id="receipt-date"
                    name="receiptDate"
                    maxLength={24}
                    placeholder="YYYY-MM-DD HH:MM"
                    value={receiptDate}
                    onChange={(e) => setReceiptDate(e.target.value)}
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="card">
              <legend>Items</legend>
              <div className="items-head" aria-hidden="true">
                <span>Item Name</span>
                <span>Qty</span>
                <span>Price</span>
                <span>Total</span>
                <span />
              </div>

              <div className="items-container">
                {items.map((item) => {
                  const qty = Number.parseFloat(item.qty);
                  const price = Number.parseFloat(item.price);
                  const lineVal =
                    Number.isFinite(qty) && Number.isFinite(price) && qty > 0 && price > 0 ? qty * price : 0;
                  return (
                    <div className="item-row" key={item.id}>
                      <input
                        ref={(el) => {
                          if (el) itemInputRefs.current.set(item.id, el);
                          else itemInputRefs.current.delete(item.id);
                        }}
                        type="text"
                        placeholder="Item name"
                        aria-label="Item name"
                        maxLength={60}
                        value={item.name}
                        onChange={(e) => updateItem(item.id, "name", e.target.value)}
                      />
                      <input
                        type="number"
                        placeholder="Qty"
                        aria-label="Quantity"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        value={item.qty}
                        onChange={(e) => updateItem(item.id, "qty", e.target.value)}
                      />
                      <input
                        type="number"
                        placeholder="Price"
                        aria-label="Unit price"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={item.price}
                        onChange={(e) => updateItem(item.id, "price", e.target.value)}
                      />
                      <span className="item-line-total">{formatMoney(lineVal, currency)}</span>
                      <button
                        type="button"
                        className="btn btn-icon-danger"
                        aria-label="Remove item"
                        onClick={() => removeItem(item.id)}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>

              <button type="button" id="add-item-btn" className="btn btn-secondary btn-block" onClick={addItem}>
                + Add Item
              </button>
            </fieldset>

            <fieldset className="card">
              <legend>Totals &amp; Footer</legend>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="discount-input">Discount (Amount)</label>
                  <input
                    type="number"
                    id="discount-input"
                    name="discount"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="tax-rate-input">Tax (%)</label>
                  <input
                    type="number"
                    id="tax-rate-input"
                    name="taxRate"
                    min="0"
                    max="100"
                    step="0.1"
                    inputMode="decimal"
                    value={settings.taxRate}
                    onChange={(e) => updateSetting("taxRate", e.target.value)}
                  />
                </div>

                <div className="field field-full">
                  <label htmlFor="footer-note">Footer Message</label>
                  <textarea
                    id="footer-note"
                    name="footerNote"
                    rows={2}
                    maxLength={200}
                    placeholder="Thank you for your purchase!"
                    value={settings.footerNote}
                    onChange={(e) => updateSetting("footerNote", e.target.value)}
                  />
                </div>
              </div>

              <div className="checkbox-row">
                <label className="checkbox-label" htmlFor="auto-increment">
                  <input
                    type="checkbox"
                    id="auto-increment"
                    name="autoIncrement"
                    checked={Boolean(settings.autoIncrement)}
                    onChange={(e) => updateSetting("autoIncrement", e.target.checked)}
                  />
                  <span>Auto-increment receipt # after printing</span>
                </label>
              </div>
            </fieldset>

            <div className="action-bar">
              <button type="submit" id="print-btn" className="btn btn-primary btn-lg">
                {hasSunmiBridge ? "Print (Sunmi Internal)" : "Print Receipt"}
              </button>
              {!hasSunmiBridge && (
                <a
                  href={rawBtUrl}
                  id="rawbt-print-btn"
                  className="btn btn-secondary btn-lg"
                  onClick={handleRawBtPrint}
                >
                  Direct Print (Sunmi / RawBT)
                </a>
              )}
              <button type="button" id="clear-items-btn" className="btn btn-ghost" onClick={resetReceipt}>
                New Receipt
              </button>
            </div>
          </form>
        </section>

        <section className="preview-panel" aria-labelledby="preview-heading">
          <div className="preview-header no-print">
            <h2 id="preview-heading">Live Preview</h2>
            <span className="width-badge">{paper}</span>
          </div>

          <div className="receipt-stage">
            <article
              ref={receiptRef}
              id="receipt-preview"
              className={`receipt paper-${paper === "80mm" ? "80" : "58"}`}
              aria-label="Printable thermal receipt"
            >
              <div className="r-center">
                <p className="r-store-name">{displayStoreName}</p>
                {displayAddress && <p className="r-muted">{displayAddress}</p>}
                {displayPhone && <p className="r-muted">{displayPhone}</p>}
              </div>

              <hr className="r-divider" />

              <div className="r-meta">
                <div className="r-row">
                  <span>Receipt:</span>
                  <span>{displayRecNo ? `#${displayRecNo}` : "-"}</span>
                </div>
                <div className="r-row">
                  <span>Date:</span>
                  <span>{displayDate}</span>
                </div>
              </div>

              <hr className="r-divider" />

              <div className="r-table-head">
                <span className="col-item">Item</span>
                <span className="col-qty">Qty</span>
                <span className="col-total">Amt</span>
              </div>

              <div className="r-items">
                {calc.lines.length === 0 ? (
                  <p className="r-item-empty">No items added</p>
                ) : (
                  calc.lines.map((line, idx) => (
                    <div className="r-item-row" key={`${line.name}-${idx}`}>
                      <span className="r-item-name">{line.name || "Item"}</span>
                      <span className="col-qty">{line.qty}</span>
                      <span className="col-total">{formatMoney(line.total, currency)}</span>
                    </div>
                  ))
                )}
              </div>

              <hr className="r-divider" />

              <div className="r-totals">
                <div className="r-row">
                  <span>Subtotal</span>
                  <span>{formatMoney(calc.subtotal, currency)}</span>
                </div>
                {calc.discount > 0 && (
                  <div className="r-row">
                    <span>Discount</span>
                    <span>-{formatMoney(calc.discount, currency)}</span>
                  </div>
                )}
                {calc.taxRate > 0 && (
                  <div className="r-row">
                    <span>Tax ({calc.taxRate}%)</span>
                    <span>{formatMoney(calc.tax, currency)}</span>
                  </div>
                )}
                <div className="r-row r-grand-total">
                  <span>TOTAL</span>
                  <span>{formatMoney(calc.total, currency)}</span>
                </div>
              </div>

              <hr className="r-divider" />

              {displayFooter && <p className="r-center r-footer">{displayFooter}</p>}
            </article>
          </div>
        </section>
      </main>

      {toast && (
        <div id="toast" className="toast no-print" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
