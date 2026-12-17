// =====================================================================
// car.js — Lesson 4: the Car tab
// Maintenance records with the same columns as your Excel file,
// yearly totals, add/edit form, and Excel import/export.
//
// Each record looks like this:
// { id, date: "2025-03-10", cost: 120.00, type: "wear", description: "Oil change",
//   km: 100000, invoice: "INV-0001", workshop: "", photo: Blob|null }   (made-up example)
// =====================================================================


// ----- 1. Settings that match your Excel file -----------------------

// Your "CATEGORÍA" column. The screen shows English, the Excel keeps Spanish.
const CAR_TYPES = {
  wear: { label: "Wear",       excel: "USO" },
  age:  { label: "Age",        excel: "ANTIGÜEDAD" },
  both: { label: "Wear + Age", excel: "USO/ANTIGÜEDAD" },
};

// Column order and headers of the exported Excel = the same as your file,
// plus TALLER (workshop) at the end.
const EXCEL_COLUMNS = [
  { header: "FECHA",       key: "date",        width: 12 },
  { header: "COSTE",       key: "cost",        width: 12 },
  { header: "CATEGORÍA",   key: "type",        width: 17 },
  { header: "DESCRIPCIÓN", key: "description", width: 55 },
  { header: "KMs",         key: "km",          width: 10 },
  { header: "FACTURA",     key: "invoice",     width: 24 },
  { header: "TALLER",      key: "workshop",    width: 22 },
];

const EXCEL_SHEET_NAME = "REPARACIONES";

// useGrouping "always" so 1300 shows as 1.300 (Spanish style skips the dot for 4 digits)
const money = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: "always" });
const kmFormat = new Intl.NumberFormat("es-ES", { useGrouping: "always" });


// ----- 2. Small helpers ---------------------------------------------

// Records store dates as "YYYY-MM-DD" text: no time zones to worry about
function formatCarDate(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function sortedRecords() {
  // Newest first
  return [...carRecords].sort((a, b) => b.date.localeCompare(a.date));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}


// ----- 3. Statistics -------------------------------------------------

function carStats() {
  const total = carRecords.reduce((sum, r) => sum + (r.cost || 0), 0);

  const byYear = {};
  for (const r of carRecords) {
    const year = r.date.slice(0, 4);
    byYear[year] = (byYear[year] || 0) + (r.cost || 0);
  }

  const thisYear = byYear[String(new Date().getFullYear())] || 0;

  // Most recent record that has a mileage
  const withKm = sortedRecords().find((r) => r.km);

  return { total, byYear, thisYear, lastKm: withKm ? withKm.km : null, lastKmDate: withKm ? withKm.date : null };
}


// ----- 4. Draw the Car tab -------------------------------------------

function renderCarView(container) {
  const stats = carStats();

  // --- action buttons
  const actions = el("div", "car-actions");
  const addBtn = el("button", "btn-primary", "+ Add repair");
  addBtn.type = "button";
  addBtn.addEventListener("click", () => openCarDialog(null));

  const exportBtn = el("button", "btn-secondary", "⬇ Export Excel");
  exportBtn.type = "button";
  exportBtn.disabled = carRecords.length === 0;
  exportBtn.addEventListener("click", exportCarExcel);

  const importBtn = el("button", "btn-secondary", "⬆ Import Excel");
  importBtn.type = "button";
  importBtn.addEventListener("click", () => carImportInput.click());

  actions.append(addBtn, exportBtn, importBtn);
  container.appendChild(actions);

  if (carRecords.length === 0) {
    container.appendChild(el("p", "empty-state",
      "No repairs yet.\nImport your Excel file to bring in your history,\nor add your first repair."));
    return;
  }

  // --- summary cards
  const summary = el("div", "car-summary");
  summary.append(
    statCard("Total spent", money.format(stats.total), `${carRecords.length} records`),
    statCard(`This year`, money.format(stats.thisYear), String(new Date().getFullYear())),
    statCard("Last mileage", stats.lastKm ? `${kmFormat.format(stats.lastKm)} km` : "—",
      stats.lastKmDate ? formatCarDate(stats.lastKmDate) : "")
  );
  container.appendChild(summary);

  // --- spending per year (horizontal bars)
  const yearsBox = el("div", "car-card");
  yearsBox.appendChild(el("h3", "car-card-title", "Spending per year"));
  const years = Object.keys(stats.byYear).sort().reverse();
  const max = Math.max(...Object.values(stats.byYear), 1);
  for (const year of years) {
    const row = el("div", "year-row");
    const bar = el("div", "year-bar");
    const fill = el("div", "year-bar-fill");
    fill.style.width = `${(stats.byYear[year] / max) * 100}%`;
    bar.appendChild(fill);
    row.append(el("span", "year-label", year), bar, el("span", "year-amount", money.format(stats.byYear[year])));
    yearsBox.appendChild(row);
  }
  container.appendChild(yearsBox);

  // --- the records, newest first
  container.appendChild(el("h3", "car-section-title", "History"));
  for (const record of sortedRecords()) {
    container.appendChild(createCarRecordCard(record));
  }
}

function statCard(label, value, sub) {
  const card = el("div", "stat-card");
  card.append(el("span", "stat-label", label), el("span", "stat-value", value), el("span", "stat-sub", sub));
  return card;
}

function createCarRecordCard(record) {
  const card = el("button", "car-record");
  card.type = "button";
  card.addEventListener("click", () => openCarDialog(record));

  const main = el("div", "car-record-main");
  const top = el("div", "car-record-top");
  top.append(
    el("span", "car-record-date", formatCarDate(record.date)),
    el("span", "car-record-cost", record.cost != null ? money.format(record.cost) : "—")
  );
  main.appendChild(top);
  main.appendChild(el("p", "car-record-desc", record.description || "No description"));

  const tags = el("div", "car-record-tags");
  if (record.type && CAR_TYPES[record.type]) tags.appendChild(el("span", "mini-tag", CAR_TYPES[record.type].label));
  if (record.km) tags.appendChild(el("span", "mini-tag", `${kmFormat.format(record.km)} km`));
  if (record.workshop) tags.appendChild(el("span", "mini-tag", record.workshop));
  if (record.invoice) tags.appendChild(el("span", "mini-tag subtle", `#${record.invoice}`));
  if (tags.children.length) main.appendChild(tags);

  card.appendChild(main);

  if (record.photo) {
    const url = URL.createObjectURL(record.photo);
    photoUrls.push(url); // freed on the next redraw (see app.js)
    const thumb = el("img", "car-record-thumb");
    thumb.src = url;
    thumb.alt = "Invoice";
    thumb.addEventListener("click", (event) => {
      event.stopPropagation(); // open the photo, not the edit form
      openLightbox(url);
    });
    card.appendChild(thumb);
  }

  return card;
}


// ----- 5. Add / edit form (a <dialog>) -------------------------------

const carDialog = document.getElementById("car-dialog");
const carForm = document.getElementById("car-form");
const carDialogTitle = document.getElementById("car-dialog-title");
const carDeleteBtn = document.getElementById("car-delete");
const carCancelBtn = document.getElementById("car-cancel");
const carPhotoInput = document.getElementById("car-photo-input");
const carPhotoPreview = document.getElementById("car-photo-preview");
const carPhotoRemove = document.getElementById("car-photo-remove");
const carImportInput = document.getElementById("car-import-input");

let editingRecord = null;   // null = new record
let carFormPhoto = null;    // photo currently in the form

// Fill the "Type" menu from CAR_TYPES
for (const [key, type] of Object.entries(CAR_TYPES)) {
  const option = document.createElement("option");
  option.value = key;
  option.textContent = type.label;
  carForm.elements.type.appendChild(option);
}

function openCarDialog(record) {
  editingRecord = record;
  carForm.reset();
  carDialogTitle.textContent = record ? "Edit repair" : "New repair";
  carDeleteBtn.hidden = !record;

  const f = carForm.elements;
  f.date.value = record ? record.date : todayISO();
  f.cost.value = record?.cost ?? "";
  f.type.value = record?.type ?? "";
  f.description.value = record?.description ?? "";
  f.km.value = record?.km ?? "";
  f.invoice.value = record?.invoice ?? "";
  f.workshop.value = record?.workshop ?? "";

  carFormPhoto = record?.photo ?? null;
  showCarPhotoPreview();

  carDialog.showModal();
}

function showCarPhotoPreview() {
  if (carPhotoPreview.src) URL.revokeObjectURL(carPhotoPreview.src);
  if (carFormPhoto) {
    carPhotoPreview.src = URL.createObjectURL(carFormPhoto);
    carPhotoPreview.hidden = false;
    carPhotoRemove.hidden = false;
  } else {
    carPhotoPreview.removeAttribute("src");
    carPhotoPreview.hidden = true;
    carPhotoRemove.hidden = true;
  }
}

carPhotoInput.addEventListener("change", async () => {
  const file = carPhotoInput.files[0];
  carPhotoInput.value = "";
  if (!file) return;
  try {
    carFormPhoto = await shrinkImage(file); // same function as chat photos
    showCarPhotoPreview();
  } catch {
    showToast("That image type isn't supported");
  }
});

carPhotoRemove.addEventListener("click", () => {
  carFormPhoto = null;
  showCarPhotoPreview();
});

carCancelBtn.addEventListener("click", () => carDialog.close());

carForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const f = carForm.elements;

  // Empty boxes become null, numbers become numbers
  const record = {
    id: editingRecord?.id ?? "car-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    date: f.date.value,
    cost: f.cost.value === "" ? null : Number(f.cost.value),
    type: f.type.value || null,
    description: f.description.value.trim(),
    km: f.km.value === "" ? null : Number(f.km.value),
    invoice: f.invoice.value.trim(),
    workshop: f.workshop.value.trim(),
    photo: carFormPhoto,
    createdAt: editingRecord?.createdAt ?? new Date().toISOString(),
  };

  // Replace the old version, or add as new
  carRecords = carRecords.filter((r) => r.id !== record.id);
  carRecords.push(record);
  carDialog.close();
  render();
  await save(() => dbPut("car", record));
  showToast(editingRecord ? "Repair updated" : "Repair added");
});

carDeleteBtn.addEventListener("click", async () => {
  if (!editingRecord || !confirm("Delete this repair?")) return;
  const id = editingRecord.id;
  carRecords = carRecords.filter((r) => r.id !== id);
  carDialog.close();
  render();
  await save(() => dbDelete("car", id));
});


// ----- 6. Excel: load the library only when needed -------------------
// ExcelJS is ~1 MB, so we don't load it at start-up. The first time you
// import or export, we add a <script> tag and wait for it.

let excelJsPromise = null;

function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!excelJsPromise) {
    excelJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "vendor/exceljs.min.js";
      script.onload = () => resolve(window.ExcelJS);
      script.onerror = () => { excelJsPromise = null; reject(new Error("Could not load vendor/exceljs.min.js")); };
      document.head.appendChild(script);
    });
  }
  return excelJsPromise;
}


// ----- 7. Excel import -----------------------------------------------

// Two records are the same repair if they have the same id, or the same
// date, cost, description and invoice number (the same Excel imported on two
// devices gets different ids, but it's still the same repair).
function isSameRepair(a, b) {
  return a.id === b.id || (
    a.date === b.date && a.cost === b.cost &&
    (a.description || "") === (b.description || "") &&
    (a.invoice || "") === (b.invoice || "")
  );
}

carImportInput.addEventListener("change", async () => {
  const file = carImportInput.files[0];
  carImportInput.value = "";
  if (!file) return;

  try {
    const result = await importCarExcel(file);
    showToast(`Imported ${result.added} · skipped ${result.skipped} already there`);
  } catch (error) {
    console.error(error);
    alert("Couldn't import that file:\n" + error.message);
  }
});

// "DESCRIPCIÓN" -> "DESCRIPCION", so accents or capitals don't matter
function normalizeHeader(text) {
  return String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
}

// Excel cells can hold formulas or rich text: get the plain value
function plainValue(value) {
  if (value == null) return null;
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    if ("result" in value) return value.result;
    if ("text" in value) return value.text;
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join("");
  }
  return value;
}

function excelDateToISO(value) {
  if (value instanceof Date) {
    // Excel dates arrive as UTC midnight: read the UTC parts
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // 05/07/2022
    if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  return null;
}

function excelTypeToKey(value) {
  const text = normalizeHeader(value);
  if (!text) return null;
  const hasWear = text.includes("USO");
  const hasAge = text.includes("ANTIGUEDAD");
  if (hasWear && hasAge) return "both";
  if (hasWear) return "wear";
  if (hasAge) return "age";
  return null;
}

async function importCarExcel(file) {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());

  const sheet = workbook.getWorksheet(EXCEL_SHEET_NAME) ?? workbook.worksheets[0];
  if (!sheet) throw new Error("The file has no sheets.");

  // Find which column is which, using the header row
  const headerToKey = {};
  for (const col of EXCEL_COLUMNS) headerToKey[normalizeHeader(col.header)] = col.key;

  const columnKeys = {}; // column number -> field name
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const key = headerToKey[normalizeHeader(plainValue(cell.value))];
    if (key) columnKeys[colNumber] = key;
  });
  if (!Object.values(columnKeys).includes("date")) {
    throw new Error('No "FECHA" column found in the first row.');
  }

  let added = 0;
  let skipped = 0;
  const newRecords = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // header

    const raw = {};
    row.eachCell((cell, colNumber) => {
      if (columnKeys[colNumber]) raw[columnKeys[colNumber]] = plainValue(cell.value);
    });

    const date = excelDateToISO(raw.date);
    if (!date) return; // empty or unreadable row

    const record = {
      id: "car-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date,
      cost: raw.cost == null || raw.cost === "" ? null : Number(raw.cost),
      type: excelTypeToKey(raw.type),
      description: raw.description ? String(raw.description).trim() : "",
      km: raw.km == null || raw.km === "" ? null : Number(raw.km),
      invoice: raw.invoice ? String(raw.invoice).trim() : "",
      workshop: raw.workshop ? String(raw.workshop).trim() : "",
      photo: null,
      createdAt: new Date().toISOString(),
    };

    // Same date, cost, description and invoice = already imported. So importing twice is safe.
    const exists = [...carRecords, ...newRecords].some((r) => isSameRepair(r, record));
    if (exists) { skipped++; return; }

    newRecords.push(record);
    added++;
  });

  if (newRecords.length) {
    await dbPutMany("car", newRecords);
    carRecords.push(...newRecords);
    render();
  }
  return { added, skipped };
}


// ----- 8. Excel export -----------------------------------------------

// Build the workbook in memory (also used by the automatic backup)
async function buildCarWorkbook() {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();

  // Sheet 1: all repairs, oldest first, same columns as your file
  const sheet = workbook.addWorksheet(EXCEL_SHEET_NAME);
  sheet.columns = EXCEL_COLUMNS;

  const ascending = [...carRecords].sort((a, b) => a.date.localeCompare(b.date));
  for (const r of ascending) {
    const [y, m, d] = r.date.split("-").map(Number);
    sheet.addRow({
      date: new Date(Date.UTC(y, m - 1, d)),
      cost: r.cost,
      type: CAR_TYPES[r.type]?.excel ?? null,
      description: r.description || null,
      km: r.km,
      invoice: r.invoice || null,
      workshop: r.workshop || null,
    });
  }

  sheet.getRow(1).font = { bold: true };
  sheet.getColumn("date").numFmt = "dd/mm/yyyy";
  sheet.getColumn("cost").numFmt = '#,##0.00 "€"';
  sheet.getColumn("km").numFmt = "#,##0";
  sheet.views = [{ state: "frozen", ySplit: 1 }]; // header stays visible when scrolling

  // Sheet 2: totals per year
  const summary = workbook.addWorksheet("RESUMEN");
  summary.columns = [
    { header: "AÑO", key: "year", width: 10 },
    { header: "TOTAL", key: "total", width: 14 },
    { header: "Nº FACTURAS", key: "count", width: 14 },
  ];
  const stats = carStats();
  for (const year of Object.keys(stats.byYear).sort()) {
    summary.addRow({
      year: Number(year),
      total: stats.byYear[year],
      count: carRecords.filter((r) => r.date.startsWith(year)).length,
    });
  }
  summary.addRow({ year: "TOTAL", total: stats.total, count: carRecords.length });
  summary.getRow(1).font = { bold: true };
  summary.lastRow.font = { bold: true };
  summary.getColumn("total").numFmt = '#,##0.00 "€"';

  return workbook;
}

async function exportCarExcel() {
  try {
    const workbook = await buildCarWorkbook();
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    // Create a temporary link and "click" it to download the file
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `Car repairs ${todayISO()}.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast("Excel downloaded (not encrypted)"); // SECURITY: remind you it's readable
  } catch (error) {
    console.error(error);
    alert("Couldn't create the Excel file:\n" + error.message);
  }
}
