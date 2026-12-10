/* ============================================================
   SERVICE WORKER — offline support for قلم یار.
   ------------------------------------------------------------
   Bump CACHE_NAME whenever any precached file changes so
   returning users get the update instead of a stale cache.
   ============================================================ */
const CACHE_NAME = "ghalam-yar-v9";

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest?v=9",
  "./icons/favicon.svg",
  "./icons/favicon.ico",
  "./icons/favicon-16.png",
  "./icons/favicon-32.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/qalam-yar-icon.svg",
  "./icons/qalam-yar-logo-horizontal.svg",
  "./css/fonts.css",
  "./css/tokens.css",
  "./css/base.css",
  "./css/layout.css",
  "./css/components.css",
  "./assets/fonts/vazirmatn-arabic-wght-normal.woff2",
  "./assets/fonts/vazirmatn-latin-wght-normal.woff2",
  "./assets/fonts/vazirmatn-latin-ext-wght-normal.woff2",
  "./assets/fonts/ibm-plex-mono-latin-400-normal.woff2",
  "./assets/fonts/ibm-plex-mono-latin-500-normal.woff2",
  "./js/core/app.js",
  "./js/data/store.js",
  "./js/data/supabase-client.js",
  "./js/features/auth.js",
  "./js/utils/jalali.js",
  "./js/utils/datepicker.js",
  "./js/core/theme.js",
  "./js/core/ui.js",
  "./js/core/router.js",
  "./js/features/setup.js",
  "./js/core/header.js",
  "./js/features/dashboard.js",
  "./js/features/students.js",
  "./js/features/attendance.js",
  "./js/features/lessons.js",
  "./js/features/evaluations.js",
  "./js/features/homework.js",
  "./js/features/discipline.js",
  "./js/features/notes.js",
  "./js/features/progress.js",
  "./js/features/planning.js",
  "./js/features/plans.js",
  "./js/features/reports.js",
  "./js/features/settings.js",
  "./js/features/reset.js",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS.map(u => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return; // never intercept writes
  const url = new URL(req.url);

  // هرگز درخواست‌های API (Supabase، ورود با Google و ...) را کش نکن —
  // داده‌ی کاربر نباید کهنه شود و نباید بین کاربران روی یک دستگاه بماند.
  const isSameOrigin = url.origin === self.location.origin;
  const isCdnLib = url.hostname === "cdnjs.cloudflare.com" || url.hostname === "cdn.jsdelivr.net";
  if (!isSameOrigin && !isCdnLib) return;

  // Navigations (opening/refreshing the app): try the network first so
  // updates are picked up when online, fall back to the cached shell offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // فایل‌های خود برنامه (js/css/آیکون): اول شبکه، تا هر به‌روزرسانی فوراً
  // اعمال شود و هرگز ترکیبی از فایل قدیمی و جدید اجرا نشود؛ آفلاین از کش.
  if (isSameOrigin) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // کتابخانه‌های CDN (تغییر نمی‌کنند): اول کش، در پس‌زمینه تازه می‌شود.
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
