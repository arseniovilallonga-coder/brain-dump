// =====================================================================
// sw.js — the "service worker" (Lesson 5)
//
// A service worker is a small script the browser keeps running in the
// background for your app. It sits between the app and the internet:
// every file the app asks for (index.html, style.css...) passes through
// here. We use it to make the app work with NO connection.
//
// Strategy: "network first".
//   • Online  → get the newest file from the internet, and keep a copy.
//   • Offline → use the copy we kept.
// So you always get updates when online, and the app still opens offline.
//
// Service workers only run on https:// sites (or localhost), so this
// does nothing when you open index.html as a local file.
// =====================================================================

// Change this name when you add or rename files in APP_FILES
const CACHE_NAME = "brain-dump-v7";

// Files saved for offline use as soon as the app is installed
const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./db.js",
  "./car.js",
  "./crypto.js",
  "./backup.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./vendor/exceljs.min.js",
];

// 1. Install: download every app file into the cache
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting(); // use the new version straight away
});

// 2. Activate: delete caches from older versions
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// 3. Fetch: network first, cache as backup
self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only handle normal page/file requests to our own site
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        // Offline: use the saved copy (or the main page as a last resort)
        const cached = await caches.match(request, { ignoreSearch: true });
        return cached ?? caches.match("./index.html");
      })
  );
});
