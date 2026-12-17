// =====================================================================
// db.js — a small helper around IndexedDB
//
// IndexedDB is a real database built into every browser. Compared with
// localStorage it can hold much more data, and it can store files such
// as photos (Blobs) directly, not just text.
//
// Its original API is old-fashioned (it uses "onsuccess" callbacks), so
// these few functions wrap it in Promises. That lets the rest of the app
// write simple code like:   const notes = await dbGetAll("notes");
// =====================================================================

const DB_NAME = "braindump";
const DB_VERSION = 2; // increase this when the database structure changes
                      // v1: notes  ·  v2: + car, settings

let dbPromise = null;

// Open the database (only once) and create the "tables" if needed
function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    // Runs the first time, or when DB_VERSION goes up.
    // An "object store" is IndexedDB's version of a table.
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("notes")) {
        db.createObjectStore("notes", { keyPath: "id" }); // "id" is the primary key
      }
      // v2: car maintenance records
      if (!db.objectStoreNames.contains("car")) {
        db.createObjectStore("car", { keyPath: "id" });
      }
      // v2: app settings, e.g. the backup folder and the last backup date
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  return dbPromise;
}

// Turn an IndexedDB request into a Promise
function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Wait until a transaction (a group of changes) is fully saved
function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ----- The operations the app uses -----

async function dbGetAll(storeName) {
  const db = await openDB();
  const store = db.transaction(storeName, "readonly").objectStore(storeName);
  return requestToPromise(store.getAll());
}

async function dbGet(storeName, id) {
  const db = await openDB();
  const store = db.transaction(storeName, "readonly").objectStore(storeName);
  return requestToPromise(store.get(id));
}

// Settings are stored as { key, value } pairs
async function getSetting(key) {
  const row = await dbGet("settings", key);
  return row ? row.value : undefined;
}

async function setSetting(key, value) {
  return dbPut("settings", { key, value });
}

// "put" = insert, or replace if a record with the same id exists
async function dbPut(storeName, record) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readwrite");
  tx.objectStore(storeName).put(record);
  return transactionDone(tx);
}

async function dbPutMany(storeName, records) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readwrite");
  const store = tx.objectStore(storeName);
  for (const record of records) store.put(record);
  return transactionDone(tx); // all saved together, or none
}

async function dbDelete(storeName, id) {
  const db = await openDB();
  const tx = db.transaction(storeName, "readwrite");
  tx.objectStore(storeName).delete(id);
  return transactionDone(tx);
}
