// Service worker: keeps the models, wasm and voice clips on the device after
// the first download, so the app opens instantly and works offline.
//
// scripts/build-sw.mjs fills FILES with every built file and its content
// hash. Each file is cached under "<path>?v=<hash>", so a new build only
// re-downloads the files whose content changed (a retrained sign.onnx, say)
// and never the 13 MB MediaPipe model again.
const FILES = __FILES__;
const CACHE = 'isharah-v1';
// Downloaded at install so the app shell and voice open offline straight
// away; the big model files are cached the first time the app uses them.
const SHELL = ['/', '/index.html', '/manifest.webmanifest'];

const versioned = (path) => (FILES[path] ? `${path}?v=${FILES[path]}` : null);

// Cloudflare Pages redirects /index.html to /. A redirected response cannot
// answer a page navigation, so fetch the page at / and store a clean copy.
async function fetchClean(path) {
  const res = await fetch(path === '/index.html' ? '/' : path, { cache: 'reload' });
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, headers: res.headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const shell = SHELL.concat(
        Object.keys(FILES).filter((p) => (p.startsWith('/assets/') && /\.(js|css)$/.test(p)) || p.startsWith('/voice/')),
      );
      await Promise.all(
        shell.map(async (path) => {
          const key = versioned(path === '/' ? '/index.html' : path);
          const hit = key && (await cache.match(key));
          // Also replace a redirected copy stored by an earlier version.
          if (key && (!hit || hit.redirected)) {
            const res = await fetchClean(path === '/' ? '/index.html' : path);
            if (res.ok) await cache.put(key, res);
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Drop files from older builds, keep everything still current.
      const keep = new Set(Object.keys(FILES).map(versioned));
      const cache = await caches.open(CACHE);
      for (const req of await cache.keys()) {
        const url = new URL(req.url);
        if (!keep.has(url.pathname + url.search)) await cache.delete(req);
      }
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Pages: network first so a new build shows up, cache when offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => (await caches.match(versioned('/index.html'))) ?? Response.error()),
    );
    return;
  }

  const key = versioned(url.pathname);
  if (!key) return;
  // Everything else from the build: cache first, filled on first use.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok && res.status === 200) cache.put(key, res.clone());
      return res;
    })(),
  );
});
