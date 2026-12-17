// =====================================================================
// backup.js — backups
//
// • Automatic backup to a folder on your PC every time you open the app
//   (Edge/Chrome on a computer only). Keeps the last 30 days.
// • Download a backup file / restore from a backup file (any device).
// • SECURITY: every backup is ENCRYPTED with your backup password
//   (see crypto.js). Without the password, a backup file is unreadable,
//   so it's safe even if it ends up in iCloud Drive, OneDrive or an email.
//   Restoring only ADDS what's missing; it never deletes or overwrites.
// =====================================================================

const BACKUP_SUPPORTED = "showDirectoryPicker" in window;
const BACKUPS_TO_KEEP = 30;
const BACKUP_FILE_PATTERN = /^brain-dump-backup-\d{4}-\d{2}-\d{2}\.json$/;
const MIN_PASSWORD_LENGTH = 10;

const backupStatusBtn = document.getElementById("backup-status");
const settingsBtn = document.getElementById("settings-btn");
const settingsDialog = document.getElementById("settings-dialog");
const settingsCloseBtn = document.getElementById("settings-close");
const settingsBackupText = document.getElementById("settings-backup-text");
const settingsPasswordText = document.getElementById("settings-password-text");
const settingsMode = document.getElementById("settings-mode");
const passwordSetBtn = document.getElementById("password-set-btn");
const backupFolderBtn = document.getElementById("backup-folder-btn");
const backupDownloadBtn = document.getElementById("backup-download-btn");
const backupRestoreBtn = document.getElementById("backup-restore-btn");
const restoreInput = document.getElementById("restore-input");

const passwordDialog = document.getElementById("password-dialog");
const passwordForm = document.getElementById("password-form");
const passwordTitle = document.getElementById("password-title");
const passwordMessage = document.getElementById("password-message");
const passwordInput = document.getElementById("password-input");
const passwordConfirmLabel = document.getElementById("password-confirm-label");
const passwordConfirmInput = document.getElementById("password-confirm");
const passwordError = document.getElementById("password-error");
const passwordCancelBtn = document.getElementById("password-cancel");

// "unsupported" | "needs-password" | "no-folder" | "needs-permission" | "working" | "ok" | "error"
let backupState = "unsupported";
let lastBackup = null;     // ISO date-time text
let backupFolderName = "";
let passwordIsSet = false;


// ----- 1. Start-up ---------------------------------------------------

async function initBackup() {
  lastBackup = (await getSetting("lastBackup")) ?? null;
  passwordIsSet = await hasBackupPassword();

  if (!BACKUP_SUPPORTED) {
    backupState = "unsupported";
  } else if (!passwordIsSet) {
    backupState = "needs-password"; // no unencrypted backups, ever
  } else {
    const folder = await getSetting("backupFolder");
    backupFolderName = folder?.name ?? "";
    if (!folder) {
      backupState = "no-folder";
    } else if ((await folder.queryPermission({ mode: "readwrite" })) === "granted") {
      await runBackup(folder); // permission still valid: back up silently
    } else {
      backupState = "needs-permission"; // the browser wants one click from you
    }
  }
  renderBackupStatus();
}


// ----- 2. Password dialog --------------------------------------------
// Returns the password typed, or null if you cancel.

let passwordResolve = null;

function askForPassword({ title, message, confirm }) {
  passwordTitle.textContent = title;
  passwordMessage.textContent = message;
  passwordConfirmLabel.hidden = !confirm;
  passwordInput.value = "";
  passwordConfirmInput.value = "";
  passwordInput.autocomplete = confirm ? "new-password" : "current-password";
  passwordError.textContent = "";
  passwordDialog.dataset.confirm = confirm ? "yes" : "no";
  passwordDialog.showModal();
  passwordInput.focus();
  return new Promise((resolve) => { passwordResolve = resolve; });
}

function closePasswordDialog(value) {
  passwordInput.value = "";          // don't leave the password in the page
  passwordConfirmInput.value = "";
  passwordDialog.close();
  if (passwordResolve) passwordResolve(value);
  passwordResolve = null;
}

passwordForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = passwordInput.value;
  if (passwordDialog.dataset.confirm === "yes") {
    if (value.length < MIN_PASSWORD_LENGTH) {
      passwordError.textContent = `Use at least ${MIN_PASSWORD_LENGTH} characters. A short phrase works well.`;
      return;
    }
    if (value !== passwordConfirmInput.value) {
      passwordError.textContent = "The two passwords don't match.";
      return;
    }
  }
  closePasswordDialog(value);
});

passwordCancelBtn.addEventListener("click", () => closePasswordDialog(null));
passwordDialog.addEventListener("cancel", (event) => { event.preventDefault(); closePasswordDialog(null); });

async function setPasswordFlow() {
  const password = await askForPassword({
    title: passwordIsSet ? "Change backup password" : "Set backup password",
    message: (passwordIsSet
      ? "New backups will use the new password. Older backup files still open only with the old one. "
      : "") +
      "Your backups will be encrypted with this password. If you forget it, the backups can't be opened, so save it in a password manager.",
    confirm: true,
  });
  if (password == null) return false;

  await setBackupPassword(password);
  passwordIsSet = true;
  showToast("Backup password saved");

  if (backupState === "needs-password") {
    backupState = (await getSetting("backupFolder")) ? "needs-permission" : "no-folder";
  }
  renderBackupStatus();
  renderSettings();
  return true;
}


// ----- 3. Back up to the folder (PC) ---------------------------------

// Needs a click from you: picking a folder or giving permission
// is never allowed to happen silently.
async function backupToFolderClicked() {
  try {
    if (!passwordIsSet && !(await setPasswordFlow())) return;

    let folder = await getSetting("backupFolder");

    if (!folder || backupState === "error") {
      folder = await window.showDirectoryPicker({ id: "braindump-backups", mode: "readwrite", startIn: "documents" });
      await setSetting("backupFolder", folder); // the folder "handle" can be stored in IndexedDB
      backupFolderName = folder.name;
    } else if ((await folder.requestPermission({ mode: "readwrite" })) !== "granted") {
      return; // you said no
    }

    await runBackup(folder);
  } catch (error) {
    if (error.name === "AbortError") return; // you closed the picker
    console.error(error);
    backupState = "error";
    renderBackupStatus();
    showToast("Backup failed");
  }
}

async function runBackup(folder) {
  backupState = "working";
  renderBackupStatus();

  try {
    const encrypted = await encryptBackup(await buildBackupData());
    const fileName = `brain-dump-backup-${todayISO()}.json`; // one per day: today's is overwritten
    await writeFile(folder, fileName, JSON.stringify(encrypted));

    // (No unencrypted Excel copy here on purpose: use "Export Excel" in the
    //  Car tab whenever you want the spreadsheet.)

    await deleteOldBackups(folder);
    await markBackupDone();
    backupState = "ok";
    showToast("Encrypted backup saved");
  } catch (error) {
    console.error("Backup failed:", error);
    backupState = "error";
  }
  renderBackupStatus();
}

async function writeFile(folder, name, contents) {
  const fileHandle = await folder.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(contents);
  await writable.close();
}

async function deleteOldBackups(folder) {
  const names = [];
  for await (const [name, handle] of folder.entries()) {
    if (handle.kind === "file" && BACKUP_FILE_PATTERN.test(name)) names.push(name);
  }
  names.sort(); // dates in the name sort correctly as text
  const tooOld = names.slice(0, Math.max(0, names.length - BACKUPS_TO_KEEP));
  for (const name of tooOld) await folder.removeEntry(name);
}

async function markBackupDone() {
  lastBackup = new Date().toISOString();
  await setSetting("lastBackup", lastBackup);
}


// ----- 4. The backup data itself -------------------------------------

async function buildBackupData() {
  return {
    app: "brain-dump",
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    notes: await Promise.all(notes.map(serializeWithPhoto)),
    car: await Promise.all(carRecords.map(serializeWithPhoto)),
  };
}

// A copy of the record where the photo (Blob) is turned into text
async function serializeWithPhoto(record) {
  if (!record.photo) return { ...record, photo: null };
  return { ...record, photo: await blobToDataURL(record.photo) };
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The opposite: text back into a photo.
// SECURITY: only real JPEG/PNG/WebP/GIF images are accepted. An SVG "image"
// can contain a script, so it's rejected, and the first bytes must really
// look like the image type the file claims to be.
function dataURLToBlob(dataURL) {
  if (typeof dataURL !== "string") return null;
  const match = dataURL.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  let bytes;
  try { bytes = base64ToBytes(match[2]); } catch { return null; }
  if (!looksLikeImage(bytes, match[1])) return null;
  return new Blob([bytes], { type: match[1] });
}

function looksLikeImage(b, type) {
  const starts = (...sig) => sig.every((v, i) => b[i] === v);
  if (type === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (type === "image/png") return starts(0x89, 0x50, 0x4e, 0x47);
  if (type === "image/gif") return starts(0x47, 0x49, 0x46, 0x38);
  if (type === "image/webp") return starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return false;
}

// SECURITY: rebuild every restored record field by field, keeping only the
// fields we know, with the right types. Anything strange is dropped.
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanText(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function cleanNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cleanNote(raw) {
  if (!raw || typeof raw.id !== "string" || typeof raw.createdAt !== "string") return null;
  const created = Date.parse(raw.createdAt);
  if (Number.isNaN(created)) return null;
  return {
    id: raw.id.slice(0, 100),
    text: cleanText(raw.text, 20000),
    category: Object.hasOwn(CATEGORIES, raw.category) ? raw.category : DEFAULT_CATEGORY,
    done: raw.done === true,
    photo: dataURLToBlob(raw.photo),
    createdAt: new Date(created).toISOString(),
  };
}

function cleanRepair(raw) {
  if (!raw || typeof raw.id !== "string" || typeof raw.date !== "string" || !ISO_DATE.test(raw.date)) return null;
  const created = Date.parse(raw.createdAt);
  return {
    id: raw.id.slice(0, 100),
    date: raw.date,
    cost: cleanNumber(raw.cost),
    type: Object.hasOwn(CAR_TYPES, raw.type) ? raw.type : null,
    description: cleanText(raw.description, 2000),
    km: cleanNumber(raw.km),
    invoice: cleanText(raw.invoice, 200),
    workshop: cleanText(raw.workshop, 200),
    photo: dataURLToBlob(raw.photo),
    createdAt: Number.isNaN(created) ? new Date().toISOString() : new Date(created).toISOString(),
  };
}


// ----- 5. Download a backup file (any device) ------------------------

async function downloadBackup() {
  try {
    if (!passwordIsSet && !(await setPasswordFlow())) return;

    const encrypted = await encryptBackup(await buildBackupData());
    const blob = new Blob([JSON.stringify(encrypted)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `brain-dump-backup-${todayISO()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);

    await markBackupDone();
    renderBackupStatus();
    renderSettings();
  } catch (error) {
    console.error(error);
    alert("Couldn't create the backup file:\n" + error.message);
  }
}


// ----- 6. Restore from a backup file (any device) --------------------
// Adds only what isn't here yet. Nothing is deleted or overwritten.

async function restoreFromBackup(file) {
  if (file.size > MAX_BACKUP_BYTES) throw new Error("That file is too big to be a backup.");
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't a backup file.");
  }

  let data;
  if (isEncryptedBackup(parsed)) {
    data = await decryptBackup(parsed, () => askForPassword({
      title: "Backup password",
      message: "This backup is encrypted. Type the backup password that was used when it was made.",
      confirm: false,
    }));
    if (data == null) return null; // cancelled
  } else if (parsed.app === "brain-dump" && Array.isArray(parsed.notes)) {
    // Old unencrypted backup (made before encryption existed)
    if (!confirm("This backup file is NOT encrypted.\nOnly restore files you made yourself. Continue?")) return null;
    data = parsed;
  } else {
    throw new Error("That isn't a Brain Dump backup file.");
  }

  const rawNotes = Array.isArray(data.notes) ? data.notes : [];
  const rawCar = Array.isArray(data.car) ? data.car : [];

  // Notes: same id = same note (also inside the same file)
  const noteIds = new Set(notes.map((n) => n.id));
  const newNotes = [];
  for (const raw of rawNotes) {
    const note = cleanNote(raw);
    if (!note || noteIds.has(note.id)) continue;
    noteIds.add(note.id);
    newNotes.push(note);
  }

  // Car: see isSameRepair() in car.js
  const newCar = [];
  for (const raw of rawCar) {
    const record = cleanRepair(raw);
    if (!record) continue;
    if ([...carRecords, ...newCar].some((r) => isSameRepair(r, record))) continue;
    newCar.push(record);
  }

  if (newNotes.length) await dbPutMany("notes", newNotes);
  if (newCar.length) await dbPutMany("car", newCar);

  notes.push(...newNotes);
  notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  carRecords.push(...newCar);
  render();

  return {
    notes: newNotes.length,
    car: newCar.length,
    skipped: rawNotes.length + rawCar.length - newNotes.length - newCar.length,
  };
}

restoreInput.addEventListener("change", async () => {
  const file = restoreInput.files[0];
  restoreInput.value = "";
  if (!file) return;
  try {
    const result = await restoreFromBackup(file);
    if (!result) return;
    alert(`Restored ${result.notes} notes and ${result.car} repairs.\n${result.skipped} were already here.`);
  } catch (error) {
    console.error(error);
    alert("Couldn't restore:\n" + error.message);
  }
});


// ----- 7. Settings window ------------------------------------------------

settingsBtn.addEventListener("click", openSettings);
backupStatusBtn.addEventListener("click", openSettings);
settingsCloseBtn.addEventListener("click", () => settingsDialog.close());
passwordSetBtn.addEventListener("click", setPasswordFlow);
backupFolderBtn.addEventListener("click", async () => { await backupToFolderClicked(); renderSettings(); });
backupDownloadBtn.addEventListener("click", downloadBackup);
backupRestoreBtn.addEventListener("click", () => restoreInput.click());

function openSettings() {
  renderSettings();
  settingsDialog.showModal();
}

function renderSettings() {
  settingsPasswordText.textContent = passwordIsSet
    ? "✓ Set. Backups are encrypted with it."
    : "Not set yet. Backups need a password, so nobody else can read them.";
  passwordSetBtn.textContent = passwordIsSet ? "🔑 Change backup password" : "🔑 Set backup password";

  backupFolderBtn.hidden = !BACKUP_SUPPORTED;

  const last = lastBackup ? `Last backup on this device: ${describeWhen(lastBackup)}.` : "No backup on this device yet.";
  const texts = {
    "unsupported": `Automatic folder backups only work on your PC (Edge). Here, use “Download backup file”. ${last}`,
    "needs-password": `Set a backup password first. Then choose a folder (e.g. brain-dump\\backups). ${last}`,
    "no-folder": `No backup folder chosen yet. Click “Back up to folder now” and pick one (e.g. brain-dump\\backups). ${last}`,
    "needs-permission": `Edge needs your OK to write to “${backupFolderName}”. Click “Back up to folder now”. ${last}`,
    "working": "Backing up…",
    "ok": `Backing up automatically to “${backupFolderName}”. ${last}`,
    "error": `The last backup failed. Click “Back up to folder now” to choose the folder again. ${last}`,
  };
  settingsBackupText.textContent = texts[backupState] ?? last;

  // Which version is running? Each one keeps its OWN data.
  const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  settingsMode.textContent =
    location.protocol === "file:" ? "Running as a local file (old version on this PC)"
    : installed ? "Running as an installed app"
    : "Running in the browser";
}


// ----- 8. The small line under "Brain Dump" ------------------------------

function renderBackupStatus() {
  backupStatusBtn.hidden = backupState === "unsupported";
  backupStatusBtn.classList.toggle("warning", ["needs-password", "no-folder", "needs-permission", "error"].includes(backupState));

  const texts = {
    "needs-password": "⚠ Set up backup",
    "no-folder": "⚠ Set up backup",
    "needs-permission": `⚠ Tap to back up${lastBackup ? " · last " + describeWhen(lastBackup) : ""}`,
    "working": "Backing up…",
    "ok": `✓ Backed up ${describeWhen(lastBackup)}`,
    "error": "⚠ Backup failed · tap to fix",
  };
  backupStatusBtn.textContent = texts[backupState] ?? "";
  if (settingsDialog.open) renderSettings();
}

function describeWhen(iso) {
  if (!iso) return "never";
  const date = new Date(iso);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = formatDay(date); // Today / Yesterday / Mon, Dec 14 (from app.js)
  if (day === "Today") return `today ${time}`;
  if (day === "Yesterday") return `yesterday ${time}`;
  return `${day} ${time}`;
}
