// =====================================================================
// crypto.js — encrypted backups (security lesson)
//
// Your backups are locked with a password that only you know.
// We use the browser's built-in cryptography (Web Crypto), no libraries:
//
//   password ──PBKDF2 (600,000 rounds + random salt)──► 256-bit key
//   backup   ──AES-GCM with that key + random IV─────► unreadable file
//
// • PBKDF2 makes guessing the password very slow for an attacker.
// • AES-GCM both hides the data and detects any tampering.
// • The password itself is never stored. On this device we keep only the
//   derived key, as a "non-extractable" key: the browser can use it, but
//   it can't be read or copied out, not even by this app's own code.
//
// If you forget the password, the backups CANNOT be opened. Save it in a
// password manager.
// =====================================================================

const KDF_ITERATIONS = 600000;  // current OWASP recommendation for PBKDF2-SHA256
const BACKUP_FORMAT = "encrypted-v1";

// ----- Base64 helpers (to store bytes inside a JSON text file) -----

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000; // go in chunks so big photos don't overflow the stack
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ----- Keys -----

async function deriveBackupKey(password, salt, iterations = KDF_ITERATIONS) {
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,                    // non-extractable: can't be exported
    ["encrypt", "decrypt"]
  );
}

// Set (or change) the backup password on this device
async function setBackupPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveBackupKey(password, salt);
  await setSetting("backupKey", key);           // CryptoKey objects can live in IndexedDB
  await setSetting("backupSalt", salt);
  await setSetting("backupIterations", KDF_ITERATIONS);
}

async function hasBackupPassword() {
  return Boolean(await getSetting("backupKey"));
}

// ----- Encrypt / decrypt -----

async function encryptBackup(data) {
  const key = await getSetting("backupKey");
  if (!key) throw new Error("Set a backup password first (⚙ Settings).");
  const salt = await getSetting("backupSalt");
  const iterations = await getSetting("backupIterations");

  const iv = crypto.getRandomValues(new Uint8Array(12)); // new for every file
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);

  return {
    app: "brain-dump",
    format: BACKUP_FORMAT,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: bytesToBase64(salt) },
    cipher: { name: "AES-GCM", iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

function isEncryptedBackup(file) {
  return file && file.app === "brain-dump" && file.format === BACKUP_FORMAT;
}

// Returns the decrypted backup. askPassword() is only called if this
// device's own key doesn't fit (e.g. a backup made on another device).
async function decryptBackup(file, askPassword) {
  // SECURITY: never trust a file's settings blindly (a huge iteration count
  // would freeze the app; a wrong-sized salt/IV means it's not ours)
  const iterations = file.kdf?.iterations;
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000) {
    throw new Error("This backup file has invalid settings.");
  }
  let salt, iv, ciphertext;
  try {
    salt = base64ToBytes(file.kdf.salt);
    iv = base64ToBytes(file.cipher.iv);
    ciphertext = base64ToBytes(file.data);
  } catch {
    throw new Error("This backup file is damaged.");
  }
  if (salt.length !== 16 || iv.length !== 12) throw new Error("This backup file has invalid settings.");

  // Same salt as this device's key? Then this device's key opens it.
  let key = null;
  const mySalt = await getSetting("backupSalt");
  if (mySalt && bytesToBase64(mySalt) === file.kdf.salt) key = await getSetting("backupKey");

  if (!key) {
    const password = await askPassword();
    if (password == null) return null; // cancelled
    key = await deriveBackupKey(password, salt, iterations);
  }

  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error("Wrong password, or the file is damaged.");
  }
}
