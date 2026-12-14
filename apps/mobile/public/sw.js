// Web build (decision 0039): lets the iPhone web app open with no signal.
// The ledger already works offline (decision 0035); this keeps the app's own
// files. On install it stores every file of the build, listed in
// precache.json (written by scripts/web-precache.mjs after `expo export`).
// Built files have a hash in their name, so they are served from the store;
// the page itself is fetched fresh when online and taken from the store when
// not. Calls to Supabase are never stored. The privacy policy and account
// deletion pages (decision 0048) are separate pages, fetched from the network.
//
// Updates (decision 0050): a new build's worker takes over at once, but the
// previous build's files stay stored, so a page still running the previous
// build keeps loading its own files until it reloads. The app shows "A new
// version is ready" (src/lib/web-update.web.ts) and reloads when asked.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const PREFIX = 'money-plant-';
const CACHE = `${PREFIX}${VERSION}`;
const PAGES = new Set(['/privacy', '/privacy.html', '/delete-account', '/delete-account.html']);
// Never stored: they say which build is newest.
const FRESH = new Set(['/version.json', '/precache.json', '/sw.js']);
/** How long opening the app waits for the network before it opens the stored page. */
const PAGE_WAIT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const list = await fetch('/precache.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : []), () => []);
      await cache.addAll(['/', ...list]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Cache names come back oldest first. Keep this build and the one before it.
      const older = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key !== CACHE);
      for (const key of older.slice(0, -1)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

/** Stores only a real file: never an error, a redirect, or the app page served in place of a missing file. */
function storable(response, url) {
  if (!response.ok || response.redirected || response.type !== 'basic') return false;
  if (!url.pathname.startsWith('/_expo/') && !url.pathname.startsWith('/assets/')) return false;
  return !(response.headers.get('content-type') || '').includes('text/html');
}

async function storedPage() {
  return (await caches.open(CACHE)).match('/');
}

function openPage(request) {
  const network = fetch(request).then(async (response) => {
    if (response.ok && !response.redirected && (response.headers.get('content-type') || '').includes('text/html')) {
      const copy = response.clone();
      await (await caches.open(CACHE)).put('/', copy);
    }
    return response;
  });
  // A weak signal can hold the request for a minute: after a short wait, the
  // stored page opens and the fresh one is still stored for next time. A
  // restart from the update banner (?update=) waits for the new page.
  const wait = !new URL(request.url).searchParams.has('update');
  return new Promise((resolve) => {
    let done = false;
    const finish = (response) => {
      if (!done && response) {
        done = true;
        resolve(response);
      }
    };
    const timer = wait ? setTimeout(async () => finish(await storedPage()), PAGE_WAIT_MS) : undefined;
    network.then(
      (response) => {
        clearTimeout(timer);
        finish(response);
      },
      async () => {
        clearTimeout(timer);
        finish((await storedPage()) || Response.error());
      },
    );
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Not the app: let the browser load it, so it never replaces the stored app page.
  if (PAGES.has(url.pathname) || FRESH.has(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Every route is the same single page; offline, the stored one opens.
    event.respondWith(openPage(request));
    return;
  }

  event.respondWith(
    (async () => {
      const stored = await caches.match(request);
      if (stored) return stored;
      const response = await fetch(request);
      if (storable(response, url)) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
      }
      return response;
    })(),
  );
});
