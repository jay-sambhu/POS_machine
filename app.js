import {
  buildRawBtUrl,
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

/** @type {Array<{id: number, name: string, qty: string, price: string}>} */
let items = [];
let nextItemId = 1;
let deferredInstallPrompt = null;
let toastTimer = null;

const form = document.getElementById("receipt-form");
const printPageStyle = document.getElementById("print-page-style");
const itemsContainer = document.getElementById("items-container");
const addItemBtn = document.getElementById("add-item-btn");
const rawBtPrintBtn = document.getElementById("rawbt-print-btn");
const clearItemsBtn = document.getElementById("clear-items-btn");
const installBtn = document.getElementById("install-btn");
const connectionStatus = document.getElementById("connection-status");
const toastEl = document.getElementById("toast");

const fields = {
  paper58: document.getElementById("paper-58"),
  paper80: document.getElementById("paper-80"),
  storeName: document.getElementById("store-name"),
  storeAddress: document.getElementById("store-address"),
  storePhone: document.getElementById("store-phone"),
  currency: document.getElementById("currency"),
  receiptNumber: document.getElementById("receipt-number"),
  receiptDate: document.getElementById("receipt-date"),
  discount: document.getElementById("discount-input"),
  taxRate: document.getElementById("tax-rate-input"),
  footerNote: document.getElementById("footer-note"),
  autoIncrement: document.getElementById("auto-increment"),
};

const preview = {
  root: document.getElementById("receipt-preview"),
  widthLabel: document.getElementById("preview-width-label"),
  storeName: document.getElementById("r-store-name"),
  storeAddress: document.getElementById("r-store-address"),
  storePhone: document.getElementById("r-store-phone"),
  receiptNumber: document.getElementById("r-receipt-number"),
  receiptDate: document.getElementById("r-receipt-date"),
  itemsList: document.getElementById("r-items-list"),
  subtotal: document.getElementById("r-subtotal"),
  discountRow: document.getElementById("r-discount-row"),
  discount: document.getElementById("r-discount"),
  taxRow: document.getElementById("r-tax-row"),
  taxLabel: document.getElementById("r-tax-label"),
  tax: document.getElementById("r-tax"),
  total: document.getElementById("r-total"),
  footer: document.getElementById("r-footer"),
};

function showToast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

function loadSettings() {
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

function saveSettings() {
  const settings = {
    paperSize: getSelectedPaperSize(),
    storeName: fields.storeName.value,
    storeAddress: fields.storeAddress.value,
    storePhone: fields.storePhone.value,
    currency: fields.currency.value,
    receiptNumber: fields.receiptNumber.value,
    taxRate: fields.taxRate.value,
    footerNote: fields.footerNote.value,
    autoIncrement: fields.autoIncrement.checked,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function getSelectedPaperSize() {
  return fields.paper80.checked ? "80mm" : "58mm";
}

function updatePrintPageSize(size, heightMm = null) {
  const paper = normalizePaperSize(size);
  if (heightMm && Number.isFinite(heightMm) && heightMm > 0) {
    printPageStyle.textContent = `@page { size: ${paper} ${Math.ceil(heightMm)}mm; margin: 0mm; }`;
  } else {
    // Use an explicit default roll length instead of "auto" because some browsers
    // fall back to A4 when height is "auto".
    printPageStyle.textContent = `@page { size: ${paper} 200mm; margin: 0mm; }`;
  }
}

function applyPaperSize(size) {
  const paper = normalizePaperSize(size);
  fields.paper58.checked = paper === "58mm";
  fields.paper80.checked = paper === "80mm";

  preview.root.classList.toggle("paper-58", paper === "58mm");
  preview.root.classList.toggle("paper-80", paper === "80mm");
  preview.widthLabel.textContent = paper;
  updatePrintPageSize(paper);
}

function createItemRow(item) {
  const row = document.createElement("div");
  row.className = "item-row";
  row.dataset.id = String(item.id);

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.placeholder = "Item name";
  nameInput.value = item.name;
  nameInput.setAttribute("aria-label", "Item name");
  nameInput.maxLength = 60;

  const qtyInput = document.createElement("input");
  qtyInput.type = "number";
  qtyInput.placeholder = "Qty";
  qtyInput.value = item.qty;
  qtyInput.min = "0";
  qtyInput.step = "any";
  qtyInput.inputMode = "decimal";
  qtyInput.setAttribute("aria-label", "Quantity");

  const priceInput = document.createElement("input");
  priceInput.type = "number";
  priceInput.placeholder = "Price";
  priceInput.value = item.price;
  priceInput.min = "0";
  priceInput.step = "0.01";
  priceInput.inputMode = "decimal";
  priceInput.setAttribute("aria-label", "Unit price");

  const lineTotal = document.createElement("span");
  lineTotal.className = "item-line-total";
  lineTotal.textContent = formatMoney(0, fields.currency.value);

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn btn-icon-danger";
  removeBtn.setAttribute("aria-label", "Remove item");
  removeBtn.textContent = "×";

  const onUpdate = () => {
    item.name = nameInput.value;
    item.qty = qtyInput.value;
    item.price = priceInput.value;
    renderPreview();
  };

  nameInput.addEventListener("input", onUpdate);
  qtyInput.addEventListener("input", onUpdate);
  priceInput.addEventListener("input", onUpdate);

  removeBtn.addEventListener("click", () => {
    items = items.filter((entry) => entry.id !== item.id);
    if (items.length === 0) {
      addNewItem("", "1", "", false);
    } else {
      row.remove();
      renderPreview();
    }
  });

  row.append(nameInput, qtyInput, priceInput, lineTotal, removeBtn);
  return row;
}

function addNewItem(name = "", qty = "1", price = "", shouldFocus = true) {
  const item = { id: nextItemId++, name, qty, price };
  items.push(item);
  const row = createItemRow(item);
  itemsContainer.appendChild(row);
  renderPreview();
  if (shouldFocus) {
    const input = row.querySelector("input");
    if (input) input.focus();
  }
}

function resetItems() {
  items = [];
  itemsContainer.replaceChildren();
  addNewItem("", "1", "", true);
  fields.discount.value = "0";
  fields.receiptDate.value = formatTimestamp(new Date());
  renderPreview();
}

function renderPreview() {
  const currency = fields.currency.value.trim();
  const calc = calculateReceipt(items, {
    discount: fields.discount.value,
    taxRate: fields.taxRate.value,
  });

  // Update per-row totals in editor
  items.forEach((item) => {
    const rowEl = itemsContainer.querySelector(`.item-row[data-id="${item.id}"]`);
    if (!rowEl) return;
    const totalEl = rowEl.querySelector(".item-line-total");
    const qty = Number.parseFloat(item.qty);
    const price = Number.parseFloat(item.price);
    const val = Number.isFinite(qty) && Number.isFinite(price) && qty > 0 && price > 0 ? qty * price : 0;
    totalEl.textContent = formatMoney(val, currency);
  });

  // Store header
  const storeName = fields.storeName.value.trim() || "My Shop";
  const storeAddress = fields.storeAddress.value.trim();
  const storePhone = fields.storePhone.value.trim();

  preview.storeName.textContent = storeName;
  preview.storeAddress.textContent = storeAddress;
  preview.storeAddress.hidden = storeAddress.length === 0;
  preview.storePhone.textContent = storePhone;
  preview.storePhone.hidden = storePhone.length === 0;

  // Meta
  const recNo = fields.receiptNumber.value.trim();
  preview.receiptNumber.textContent = recNo ? `#${recNo}` : "-";
  preview.receiptDate.textContent = fields.receiptDate.value.trim() || formatTimestamp(new Date());

  // Receipt line items (safe DOM nodes, no innerHTML)
  preview.itemsList.replaceChildren();
  if (calc.lines.length === 0) {
    const empty = document.createElement("p");
    empty.className = "r-item-empty";
    empty.textContent = "No items added";
    preview.itemsList.appendChild(empty);
  } else {
    calc.lines.forEach((line) => {
      const row = document.createElement("div");
      row.className = "r-item-row";

      const nameEl = document.createElement("span");
      nameEl.className = "r-item-name";
      nameEl.textContent = line.name || "Item";

      const qtyEl = document.createElement("span");
      qtyEl.className = "col-qty";
      qtyEl.textContent = String(line.qty);

      const amtEl = document.createElement("span");
      amtEl.className = "col-total";
      amtEl.textContent = formatMoney(line.total, currency);

      row.append(nameEl, qtyEl, amtEl);
      preview.itemsList.appendChild(row);
    });
  }

  // Totals
  preview.subtotal.textContent = formatMoney(calc.subtotal, currency);

  if (calc.discount > 0) {
    preview.discountRow.hidden = false;
    preview.discount.textContent = `-${formatMoney(calc.discount, currency)}`;
  } else {
    preview.discountRow.hidden = true;
  }

  if (calc.taxRate > 0) {
    preview.taxRow.hidden = false;
    preview.taxLabel.textContent = `Tax (${calc.taxRate}%)`;
    preview.tax.textContent = formatMoney(calc.tax, currency);
  } else {
    preview.taxRow.hidden = true;
  }

  preview.total.textContent = formatMoney(calc.total, currency);

  // Footer
  const footerText = fields.footerNote.value.trim();
  preview.footer.textContent = footerText;
  preview.footer.hidden = footerText.length === 0;
}

function triggerPrint() {
  if (!fields.receiptDate.value.trim()) {
    fields.receiptDate.value = formatTimestamp(new Date());
  }
  renderPreview();
  saveSettings();
  const rect = preview.root.getBoundingClientRect();
  // Convert rendered px height to mm (96px = 25.4mm) and add feed buffer so
  // browsers that ignore "@page { size: 58mm auto }" don't fall back to A4.
  const heightMm = Math.max(80, (rect.height * 25.4) / 96 + 12);
  updatePrintPageSize(getSelectedPaperSize(), heightMm);
  window.print();
}

function advanceReceiptNumberIfEnabled() {
  if (fields.autoIncrement.checked) {
    fields.receiptNumber.value = incrementReceiptNumber(fields.receiptNumber.value);
    fields.receiptDate.value = formatTimestamp(new Date());
    saveSettings();
    renderPreview();
    showToast(`Next receipt: #${fields.receiptNumber.value}`);
  }
}

function triggerRawBtPrint() {
  if (!fields.receiptDate.value.trim()) {
    fields.receiptDate.value = formatTimestamp(new Date());
  }
  renderPreview();
  saveSettings();

  const url = buildRawBtUrl({
    paperSize: getSelectedPaperSize(),
    storeName: fields.storeName.value,
    storeAddress: fields.storeAddress.value,
    storePhone: fields.storePhone.value,
    receiptNumber: fields.receiptNumber.value,
    receiptDate: fields.receiptDate.value,
    currency: fields.currency.value,
    footerNote: fields.footerNote.value,
    items,
    discount: fields.discount.value,
    taxRate: fields.taxRate.value,
  });

  window.location.href = url;
  showToast("Sending to RawBT / Sunmi printer...");
  setTimeout(advanceReceiptNumberIfEnabled, 800);
}

function updateConnectionStatus() {
  const online = navigator.onLine;
  connectionStatus.textContent = online ? "Online" : "Offline Ready";
  connectionStatus.classList.toggle("offline", !online);
}

function initPWA() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Service worker registration requires HTTPS or localhost.
      });
    });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.hidden = false;
  });

  installBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.hidden = true;
  });

  window.addEventListener("appinstalled", () => {
    installBtn.hidden = true;
    deferredInstallPrompt = null;
    showToast("POS Print installed on device");
  });

  window.addEventListener("online", updateConnectionStatus);
  window.addEventListener("offline", updateConnectionStatus);
  updateConnectionStatus();
}

function init() {
  const settings = loadSettings();
  fields.storeName.value = settings.storeName;
  fields.storeAddress.value = settings.storeAddress;
  fields.storePhone.value = settings.storePhone;
  fields.currency.value = settings.currency;
  fields.receiptNumber.value = settings.receiptNumber;
  fields.taxRate.value = settings.taxRate;
  fields.footerNote.value = settings.footerNote;
  fields.autoIncrement.checked = Boolean(settings.autoIncrement);
  fields.receiptDate.value = formatTimestamp(new Date());

  applyPaperSize(settings.paperSize);

  // Bind live updates & persistence
  [fields.paper58, fields.paper80].forEach((radio) => {
    radio.addEventListener("change", () => {
      applyPaperSize(getSelectedPaperSize());
      saveSettings();
    });
  });

  [
    fields.storeName,
    fields.storeAddress,
    fields.storePhone,
    fields.currency,
    fields.receiptNumber,
    fields.receiptDate,
    fields.discount,
    fields.taxRate,
    fields.footerNote,
    fields.autoIncrement,
  ].forEach((el) => {
    el.addEventListener("input", () => {
      renderPreview();
      saveSettings();
    });
    el.addEventListener("change", () => {
      renderPreview();
      saveSettings();
    });
  });

  addItemBtn.addEventListener("click", () => addNewItem("", "1", "", true));

  rawBtPrintBtn.addEventListener("click", () => {
    triggerRawBtPrint();
  });

  clearItemsBtn.addEventListener("click", () => {
    resetItems();
    showToast("Started a new receipt");
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    triggerPrint();
  });

  window.addEventListener("afterprint", advanceReceiptNumberIfEnabled);

  // Start with one blank item row ready for fast entry
  addNewItem("", "1", "", false);
  initPWA();
}

init();
