/* ════════════════════════════════════════════════════════════
   Focus — Service Worker (offline support)
   Strategy:
   • App shell (index.html, js/*.js modules, style.css): NETWORK-FIRST.
     Online loads always fetch fresh code from GitHub Pages, then
     update the cache. Offline loads fall back to the cached copy.
     → Deploys are never stuck behind the SW cache.
   • Google Fonts (CSS + font files): CACHE-FIRST (they never change).
   • Firebase SDK scripts (www.gstatic.com/firebasejs, versioned):
     CACHE-FIRST — immutable, lets cloud sync initialize offline.
   • The assistant's local AI (js/assistai.js), once it's turned on:
     Transformers.js from jsDelivr (a pinned version) CACHE-FIRST into
     `focus-ai`, where Transformers.js keeps the model and its engine.
     That cache is not this app's version: an update leaves it alone,
     or the model would download again after every deploy.
   • Everything else (Google Calendar API, Firebase API, OAuth, etc.):
     passed straight through to the network — never cached.
   ════════════════════════════════════════════════════════════ */

const CACHE_VERSION = 'worky-v30';
const SHELL_CACHE   = `${CACHE_VERSION}-shell`;
const FONT_CACHE    = `${CACHE_VERSION}-fonts`;
const AI_CACHE      = 'focus-ai';              // js/assistai.js AI_CACHE: kept across versions

/* Files that make up the app shell. './' covers the GitHub Pages
   directory URL (https://homiejhan.github.io/worky/). Every module in js/
   is listed so a first visit caches the whole app for offline use
   (tests/test_smoke.js checks this list against the folder). */
const SHELL_FILES = [
  './',
  './index.html',
  './js/main.js',
  './js/ambient.js',
  './js/assistai.js',
  './js/assistant.js',
  './js/assistdo.js',
  './js/assistheard.js',
  './js/assistvocab.js',
  './js/assistparse.js',
  './js/assistvoice.js',
  './js/bank.js',
  './js/bankbudget.js',
  './js/bindings.js',
  './js/budget.js',
  './js/calendar.js',
  './js/config.js',
  './js/dbd.js',
  './js/digest-prompts.js',
  './js/digest.js',
  './js/drag.js',
  './js/formats.js',
  './js/gcal.js',
  './js/home.js',
  './js/insights.js',
  './js/io.js',
  './js/lists.js',
  './js/onboarding.js',
  './js/overlay.js',
  './js/particles.js',
  './js/persistence.js',
  './js/runway.js',
  './js/settings.js',
  './js/shifts.js',
  './js/sync.js',
  './js/synccopies.js',
  './js/syncmerge.js',
  './js/tasklinks.js',
  './js/tasktimes.js',
  './js/templates.js',
  './js/theme.js',
  './js/timers.js',
  './js/util.js',
  './js/views.js',
  './style.css',
  './help/',
  './manifest.json',
  './icon-180.png',
  './icon-512.png',
];

/* ── Install: pre-cache the shell so offline works after first load ── */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' }))))   // (from the server, not the browser's copy)
      .then(() => self.skipWaiting())
  );
});

/* ── Activate: clean up caches from older versions ── */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => !k.startsWith(CACHE_VERSION) && k !== AI_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

/* ── Fetch routing ── */
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Only handle GET requests; POST/DELETE etc. (Google Calendar
  // writes) always go straight to the network.
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Google Fonts → cache-first
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(req, FONT_CACHE));
    return;
  }

  // Firebase SDK (versioned, immutable URLs) → cache-first, so the
  // sync layer still initializes offline. Firebase API/auth traffic
  // itself is cross-origin non-GET or other hosts → never cached.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    event.respondWith(cacheFirst(req, FONT_CACHE));
    return;
  }

  // Transformers.js for the assistant's local AI (versioned URL) → cache-first,
  // with the model, so it starts offline too once downloaded.
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/@huggingface/transformers@')) {
    event.respondWith(cacheFirst(req, AI_CACHE));
    return;
  }

  // Same-origin app shell (including navigations) → network-first
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }

  // Anything else (Google Calendar API, accounts.google.com, …)
  // → default browser behavior, no caching.
});

/* Network-first: try the network, update cache on success,
   fall back to cache when offline. The app's files are checked with the
   server every time (no-cache: unchanged ones come back as a short "not
   modified"): GitHub Pages lets the browser keep them 10 minutes, so a
   reopen right after a deploy got the old code, or old files mixed with
   new ones. (Page loads themselves go as the browser sends them.) */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request, request.mode === 'navigate' ? undefined : { cache: 'no-cache' });
    if (fresh && fresh.ok) {
      cache.put(request, fresh.clone());
    }
    return fresh;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // Navigation fallback: serve the cached shell for any page request
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

/* Cache-first: serve from cache, fetch & store on first miss. */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      cache.put(request, fresh.clone());
    }
    return fresh;
  } catch (err) {
    // Offline and not cached — let the request fail gracefully.
    // The app still works; fonts just fall back to system fonts.
    throw err;
  }
}
