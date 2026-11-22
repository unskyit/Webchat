// sw.js - Resilient Desktop & Mobile Offline PWA Cache + Android Web Share Target
const CACHE_NAME = 'webchat-v15';
const SHARE_DB_NAME = 'WebchatShareInboxDB';
const SHARE_STORE = 'inbox';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './storage.js',
  './utils.js',
  './protocol.js',
  './webrtc.js',
  './draw.js',
  './filesystem.js',
  './qrcode.min.js',
  './html5-qrcode.min.js',
  './manifest.json',
  './icon.svg'
];

function openShareDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedPayload(payload) {
  const db = await openShareDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE, 'readwrite');
    tx.objectStore(SHARE_STORE).put({ id: 'latest', ...payload, ts: Date.now() });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        ASSETS.map((url) =>
          cache.add(url).catch((err) => console.warn(`Failed to cache ${url}:`, err))
        )
      )
    )
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const reqUrl = new URL(e.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  // Intercept Android Web Share Target POST requests
  if (e.request.method === 'POST' && reqUrl.pathname.endsWith('/share-target')) {
    e.respondWith(
      (async () => {
        try {
          const formData = await e.request.formData();
          const mediaEntries = formData.getAll('media').filter((item) => item && typeof item.arrayBuffer === 'function');
          const files = [];
          for (const f of mediaEntries) {
            const buf = await f.arrayBuffer();
            files.push({
              name: f.name || `shared-${Date.now()}`,
              type: f.type || 'application/octet-stream',
              lastModified: f.lastModified || Date.now(),
              buffer: buf
            });
          }
          const title = String(formData.get('title') || '').trim();
          const text = String(formData.get('text') || '').trim();
          const url = String(formData.get('url') || '').trim();

          await saveSharedPayload({ files, title, text, url });
        } catch (err) {
          console.warn('Share target handling error:', err);
        }
        return Response.redirect('./index.html?shared=1', 303);
      })()
    );
    return;
  }

  // Only handle same-origin GET requests; bypass Google Apps Script & external APIs
  if (e.request.method !== 'GET') return;

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Network-first with cache fallback so GitHub Pages updates apply immediately
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
