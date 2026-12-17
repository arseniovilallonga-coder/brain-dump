// =====================================================================
// Brain Dump — Phase 5: installable app (PWA)
// Phase 3: notes live in IndexedDB (db.js) and can carry a photo.
// Phase 4: the Car tab (car.js) and the automatic PC backup (backup.js).
// Phase 5: offline support (sw.js), settings with download/restore backup.
// =====================================================================


// ----- 0. SECURITY: refuse to run inside another website's frame -----
// (stops "clickjacking": a fake site showing this app invisibly on top)
if (window.top !== window.self) {
  document.documentElement.textContent = "Brain Dump can't run inside another page.";
  throw new Error("Brain Dump was loaded inside a frame. Stopped.");
}

// Photo types we accept. SVG is NOT allowed: it can contain scripts.
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];


// ----- 1. Get the HTML elements we are going to use -----------------
const chat = document.getElementById("chat");
const form = document.getElementById("composer");
const input = document.getElementById("note-input");
const sendBtn = document.getElementById("send-btn");
const noteCount = document.getElementById("note-count");
const filtersBar = document.getElementById("filters");
const chipsBar = document.getElementById("chips");
const toast = document.getElementById("toast");
const photoInput = document.getElementById("photo-input");
const photoPreview = document.getElementById("photo-preview");
const photoPreviewImg = document.getElementById("photo-preview-img");
const photoRemoveBtn = document.getElementById("photo-remove");
const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightbox-img");


// ----- 2. The categories: ONE place to define them ------------------
// Chips, filter tabs, tags and x-codes are all built from this object.

const CATEGORIES = {
  todo:       { label: "To-do",      plural: "To-dos",      emoji: "✅", codes: ["xt", "xtodo"] },
  restaurant: { label: "Restaurant", plural: "Restaurants", emoji: "🍽️", codes: ["xr", "xrest"] },
  movie:      { label: "Movie",      plural: "Movies",      emoji: "🎬", codes: ["xm", "xmovie"] },
  other:      { label: "Other",      plural: "Other",       emoji: "💡", codes: ["xo", "xother"] },
};

const DEFAULT_CATEGORY = "other";

// The app's "state"
let notes = [];                // filled from the database when the app starts
let carRecords = [];           // car repairs (see car.js)
let currentFilter = "all";     // "all", "photos", "car", or one of the category keys
let selectedCategory = null;   // chip you tapped by hand (null = none)
let pendingPhoto = null;       // photo waiting to be sent (a Blob), or null
let photoProcessing = null;    // while a photo is being shrunk: the Promise we can wait for


// ----- 3. Start-up: move old notes, then load from IndexedDB --------
// "async" functions can use "await": wait for something slow (like the
// database) without freezing the screen.

async function init() {
  // Ask the browser not to delete our data when the disk is getting full
  navigator.storage?.persist?.();

  try {
    await migrateFromLocalStorage();
    // SECURITY: the old Phase 1-2 copy in localStorage isn't needed any more
    localStorage.removeItem("braindump.notes.backup");
    const saved = await dbGetAll("notes");
    notes = saved.map(withDefaults).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    carRecords = await dbGetAll("car");
  } catch (error) {
    console.error("Could not load data:", error);
    showToast("Couldn't load your notes");
  }

  render();
  input.focus();

  // After everything is loaded: automatic backup (PC only, see backup.js)
  initBackup();

  // Lesson 5: register the service worker so the app works offline.
  // It only works on https:// (or localhost), not when opened as a local file.
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch((error) => {
      console.warn("Service worker not registered:", error);
    });
  }
}

// Fill in any missing fields (useful every time the data format grows)
function withDefaults(note) {
  return { category: DEFAULT_CATEGORY, done: false, photo: null, ...note };
}

// MIGRATION: Phases 1–2 kept notes in localStorage. Copy them into
// IndexedDB once, then remove the old copy.
async function migrateFromLocalStorage() {
  const OLD_KEY = "braindump.notes";
  const saved = localStorage.getItem(OLD_KEY);
  if (!saved) return; // nothing to move (or already moved)

  const oldNotes = JSON.parse(saved).map(withDefaults);
  await dbPutMany("notes", oldNotes);
  localStorage.removeItem(OLD_KEY);
  console.log(`Moved ${oldNotes.length} notes from localStorage to IndexedDB`);
}


// ----- 4. x-codes: find and remove them -----------------------------

function detectCode(text) {
  for (const word of text.split(/\s+/)) {
    const lower = word.toLowerCase();
    for (const [key, category] of Object.entries(CATEGORIES)) {
      if (category.codes.includes(lower)) return { category: key, code: word };
    }
  }
  return null;
}

function removeCode(text, code) {
  const pattern = new RegExp(`(^|\\s)${code}(?=\\s|$)`);
  return text.replace(pattern, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

function categoryForInput() {
  return detectCode(input.value)?.category ?? selectedCategory ?? DEFAULT_CATEGORY;
}

// Which chip is pre-selected when you open a tab
function defaultCategoryForFilter(filter) {
  return CATEGORIES[filter] ? filter : null; // "all" and "photos" -> none
}


// ----- 5. Change the notes ------------------------------------------
// We update the screen first (instant), then save in the background.
// If saving fails, you get a message.

async function addNote(text, category, photo) {
  const note = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    text: text,
    category: category,
    done: false,
    photo: photo,                         // a Blob, or null
    createdAt: new Date().toISOString(),
  };
  notes.push(note);
  render();
  await save(() => dbPut("notes", note));
  return note;
}

async function deleteNote(id) {
  notes = notes.filter((note) => note.id !== id);
  render();
  await save(() => dbDelete("notes", id));
}

async function updateNote(id, changes) {
  const note = notes.find((n) => n.id === id);
  if (!note) return;
  Object.assign(note, changes);
  render();
  await save(() => dbPut("notes", note));
}

async function save(operation) {
  try {
    await operation();
  } catch (error) {
    console.error("Save failed:", error);
    showToast("Couldn't save. Try again");
  }
}


// ----- 6. Photos ----------------------------------------------------

// Phone photos are 3–5 MB. We shrink them to max 2000 px on the longest
// side: still sharp enough to read an invoice, but ~10x smaller.
async function shrinkImage(file, maxSize = 2000, quality = 0.85) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob) return blob; // always a fresh JPEG made by us
  } catch (error) {
    console.warn("Could not re-encode the image:", error);
  }
  // SECURITY: only keep the original if it's a normal photo format
  if (ALLOWED_IMAGE_TYPES.includes(file.type)) return file;
  throw new Error("Unsupported image type: " + file.type);
}

async function setPendingPhoto(file) {
  if (!file || !file.type.startsWith("image/")) return;
  // Shrinking a big photo takes a moment. We keep the Promise so that if
  // you press send before it's ready, sending waits instead of losing the photo.
  photoProcessing = shrinkImage(file).catch(() => null); // null = not a supported image
  sendBtn.disabled = false;
  const photo = await photoProcessing;
  photoProcessing = null;
  photoInput.value = "";
  if (!photo) {
    showToast("That image type isn't supported");
    updateSendButton();
    return;
  }
  pendingPhoto = photo;
  showPhotoPreview();
  updateSendButton();
  input.focus();
}

function clearPendingPhoto() {
  pendingPhoto = null;
  photoInput.value = ""; // so you can pick the same photo again later
  showPhotoPreview();
  updateSendButton();
}

function showPhotoPreview() {
  if (photoPreviewImg.src) URL.revokeObjectURL(photoPreviewImg.src);
  if (pendingPhoto) {
    photoPreviewImg.src = URL.createObjectURL(pendingPhoto);
    photoPreview.hidden = false;
  } else {
    photoPreviewImg.removeAttribute("src");
    photoPreview.hidden = true;
  }
}

function openLightbox(url) {
  lightboxImg.src = url;
  lightbox.hidden = false;
}

function closeLightbox() {
  lightbox.hidden = true;
  lightboxImg.removeAttribute("src");
}


// ----- 7. Draw everything on screen ---------------------------------

function render() {
  // The Car tab hides the chat composer (see body.car-mode in style.css)
  document.body.classList.toggle("car-mode", currentFilter === "car");
  renderFilters();
  renderChips();
  renderNotes();
}

function renderFilters() {
  filtersBar.replaceChildren();

  const options = [["all", "All"]];
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    options.push([key, `${cat.emoji} ${cat.plural}`]);
  }
  options.push(["photos", "📷 Photos"]); // not a category: any note with a photo
  options.push(["car", "🚗 Car"]);       // not notes at all: its own records (car.js)

  for (const [key, label] of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filter-btn" + (key === currentFilter ? " active" : "");
    btn.textContent = label;
    btn.addEventListener("click", () => {
      currentFilter = key;
      selectedCategory = defaultCategoryForFilter(key);
      render();
    });
    filtersBar.appendChild(btn);
  }
}

function renderChips() {
  chipsBar.replaceChildren();
  const active = detectCode(input.value)?.category ?? selectedCategory;

  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (key === active ? " active" : "");
    const code = document.createElement("span");
    code.className = "code";
    code.textContent = cat.codes[0];
    chip.append(`${cat.emoji} ${cat.label}`, code);
    chip.addEventListener("click", () => {
      selectedCategory = selectedCategory === key ? null : key;
      renderChips();
      input.focus();
    });
    chipsBar.appendChild(chip);
  }
}

// Does this note appear in the tab you're looking at?
function isVisible(note) {
  if (currentFilter === "all") return true;
  if (currentFilter === "car") return false;
  if (currentFilter === "photos") return Boolean(note.photo);
  return note.category === currentFilter;
}

// Photos are shown through temporary "object URLs". We free the old ones
// on every redraw so they don't pile up in memory.
let photoUrls = [];

function renderNotes() {
  photoUrls.forEach((url) => URL.revokeObjectURL(url));
  photoUrls = [];
  chat.replaceChildren();

  // The Car tab has its own screen
  if (currentFilter === "car") {
    renderCarView(chat);
    noteCount.textContent = carRecords.length === 1 ? "1 repair" : `${carRecords.length} repairs`;
    chat.scrollTop = 0;
    return;
  }

  const visible = notes.filter(isVisible);

  if (visible.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    if (currentFilter === "all") empty.textContent = "Nothing here yet.\nWrite your first thought below.";
    else if (currentFilter === "photos") empty.textContent = "No photos yet.\nTap 📷 to add one.";
    else empty.textContent = `No ${CATEGORIES[currentFilter].plural.toLowerCase()} yet.`;
    chat.appendChild(empty);
  }

  let lastDay = null;
  for (const note of visible) {
    const date = new Date(note.createdAt);
    const day = date.toDateString();
    if (day !== lastDay) {
      chat.appendChild(createDaySeparator(date));
      lastDay = day;
    }
    chat.appendChild(createNoteBubble(note, date));
  }

  // Counter
  if (currentFilter === "todo") {
    const doneCount = visible.filter((n) => n.done).length;
    noteCount.textContent = `${doneCount}/${visible.length} done`;
  } else if (currentFilter === "photos") {
    noteCount.textContent = visible.length === 1 ? "1 photo" : `${visible.length} photos`;
  } else {
    noteCount.textContent = visible.length === 1 ? "1 note" : `${visible.length} notes`;
  }

  chat.scrollTop = chat.scrollHeight;
}

function createNoteBubble(note, date) {
  const bubble = document.createElement("div");
  bubble.className = "note" + (note.done ? " done" : "") + (note.photo ? " has-photo" : "");

  // --- photo (if any)
  if (note.photo) {
    const url = URL.createObjectURL(note.photo);
    photoUrls.push(url);
    const img = document.createElement("img");
    img.className = "note-photo";
    img.src = url;
    img.alt = note.text || "Photo";
    img.addEventListener("click", () => openLightbox(url));
    // When a photo finishes loading the bubble gets taller: stay at the bottom
    img.addEventListener("load", () => { chat.scrollTop = chat.scrollHeight; });
    bubble.appendChild(img);
  }

  // --- body: (checkbox) + text
  const body = document.createElement("div");
  body.className = "note-body";

  if (note.category === "todo") {
    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "note-check";
    check.checked = note.done;
    check.setAttribute("aria-label", "Mark as done");
    check.addEventListener("change", () => updateNote(note.id, { done: check.checked }));
    body.appendChild(check);
  }

  if (note.text) {
    const text = document.createElement("p");
    text.className = "note-text";
    text.textContent = note.text; // plain text, never run as code
    body.appendChild(text);
  }

  if (body.children.length > 0) bubble.appendChild(body);

  // --- meta: category tag + time + delete
  const meta = document.createElement("div");
  meta.className = "note-meta";

  meta.append(createCategoryTag(note));

  const time = document.createElement("span");
  time.className = "note-time";
  time.textContent = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  meta.append(time);

  const deleteBtn = document.createElement("button");
  deleteBtn.className = "delete-btn";
  deleteBtn.setAttribute("aria-label", "Delete note");
  deleteBtn.textContent = "✕";
  deleteBtn.addEventListener("click", () => {
    if (confirm("Delete this note?")) deleteNote(note.id);
  });
  meta.append(deleteBtn);

  bubble.appendChild(meta);
  return bubble;
}

function createCategoryTag(note) {
  const select = document.createElement("select");
  select.className = "tag";
  select.setAttribute("aria-label", "Category");

  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = `${cat.emoji} ${cat.label}`;
    select.appendChild(option);
  }

  select.value = note.category;
  select.addEventListener("change", () => {
    updateNote(note.id, { category: select.value, done: false });
  });
  return select;
}

function createDaySeparator(date) {
  const pill = document.createElement("div");
  pill.className = "day-separator";
  pill.textContent = formatDay(date);
  return pill;
}

function formatDay(date) {
  const today = new Date();
  const yesterday = new Date();
  const tomorrow = new Date();
  yesterday.setDate(today.getDate() - 1);
  tomorrow.setDate(today.getDate() + 1);

  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (date.toDateString() === tomorrow.toDateString()) return "Tomorrow";

  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

let toastTimer = null;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1600);
}


// ----- 8. React to what you do (events) -----------------------------

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (photoProcessing) await photoProcessing; // photo still being prepared: wait

  const raw = input.value.trim();
  if (raw === "" && !pendingPhoto) return;

  const category = categoryForInput();
  const detected = detectCode(raw);
  const text = detected ? removeCode(raw, detected.code) : raw;
  if (text === "" && !pendingPhoto) return; // only a code, nothing to save

  const photo = pendingPhoto;

  // Reset the composer straight away so it feels instant
  input.value = "";
  selectedCategory = defaultCategoryForFilter(currentFilter);
  clearPendingPhoto();
  autoResize();
  input.focus();

  const note = await addNote(text, category, photo);

  // If the note went somewhere you're not looking, tell you where
  if (!isVisible(note)) {
    showToast(`Saved to ${CATEGORIES[category].plural}`);
  }
});

// Enter = save, Shift + Enter = new line (same as WhatsApp Web)
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener("input", () => {
  autoResize();
  updateSendButton();
  renderChips();
});

// Photo chosen with the 📷 button
photoInput.addEventListener("change", () => setPendingPhoto(photoInput.files[0]));

// Photo pasted with Ctrl + V (e.g. a screenshot on the PC)
input.addEventListener("paste", (event) => {
  const item = [...event.clipboardData.items].find((i) => i.type.startsWith("image/"));
  if (item) {
    event.preventDefault();
    setPendingPhoto(item.getAsFile());
  }
});

photoRemoveBtn.addEventListener("click", clearPendingPhoto);

// Close the full-screen viewer with a tap or the Esc key
lightbox.addEventListener("click", closeLightbox);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !lightbox.hidden) closeLightbox();
});

function autoResize() {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}

function updateSendButton() {
  sendBtn.disabled = input.value.trim() === "" && !pendingPhoto;
}


// ----- 9. Start the app ---------------------------------------------
init();
