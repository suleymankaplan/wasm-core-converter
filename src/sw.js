import {
  addPlugins,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

const ENGINE_CACHE_NAME = 'wasm-engines-v1';
const DIRECT_FETCH_HEADER = 'x-wasmdoc-direct-fetch';
const FFMPEG_PREFIX = `${import.meta.env.BASE_URL}ffmpeg/`;
const OPENCV_PREFIX = `${import.meta.env.BASE_URL}opencv/`;
const TESSERACT_PREFIX = `${import.meta.env.BASE_URL}tesseract/`;
const NER_PREFIX = `${import.meta.env.BASE_URL}ner/`;
const ORT_PREFIX = `${import.meta.env.BASE_URL}ort/`;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

// Tüm önbellek silindiğinde aktif SW henüz sekmeden ayrılmamışken dahi
// önbellekten servis etmeyi ve yeniden önbelleğe yazmayı anında durdurur.
let cachingDisabled = false;

async function emptyAndDeleteAllCaches() {
  const cacheNames = await caches.keys();
  for (const name of cacheNames) {
    try {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      await Promise.all(keys.map((req) => cache.delete(req)));
    } catch {
      // yoksay
    }
    try {
      await caches.delete(name);
    } catch {
      // yoksay
    }
  }
}

function withCoiHeaders(response) {
  if (
    !response ||
    response.status === 0 ||
    response.status < 200 ||
    response.type === 'opaque' ||
    response.type === 'opaqueredirect' ||
    NULL_BODY_STATUSES.has(response.status) ||
    (response.status >= 300 && response.status < 400)
  ) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const coiHeaderPlugin = {
  handlerWillRespond: async ({ response }) => withCoiHeaders(response),
};

self.addEventListener('fetch', (event) => {
  if (!cachingDisabled) return;
  event.stopImmediatePropagation();
  event.respondWith(fetch(event.request, { cache: 'no-store' }));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === 'PURGE_ALL_CACHES') {
    cachingDisabled = true;
    const replyPort = event.ports && event.ports[0];
    event.waitUntil(
      (async () => {
        await emptyAndDeleteAllCaches();
        try {
          await self.registration.unregister();
        } catch {
          // yoksay
        }
        if (replyPort) {
          replyPort.postMessage({ ok: true });
        }
      })()
    );
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Tüm Workbox precache yanıtlarına COOP/COEP/CORP başlıkları ekle
addPlugins([coiHeaderPlugin]);
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA navigasyon fallback'i (index.html de coiHeaderPlugin ile COOP/COEP başlığı alır)
const navigationHandler = createHandlerBoundToURL(`${import.meta.env.BASE_URL}index.html`);
registerRoute(new NavigationRoute(navigationHandler));

// FFmpeg (/ffmpeg/*), OpenCV.wasm (/opencv/*) ve Tesseract OCR (/tesseract/*) motorlarını talep üzerine önbellekle.
// Doğrudan paket yöneticisi indirmelerinde (X-WasmDoc-Direct-Fetch: 1) çift yazımı önlemek için CacheFirst atlanır.
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    request.method === 'GET' &&
    request.headers.get(DIRECT_FETCH_HEADER) !== '1' &&
    (url.pathname.startsWith(FFMPEG_PREFIX) ||
      url.pathname.startsWith(OPENCV_PREFIX) ||
      url.pathname.startsWith(TESSERACT_PREFIX) ||
      url.pathname.startsWith(NER_PREFIX) ||
      url.pathname.startsWith(ORT_PREFIX)),
  new CacheFirst({
    cacheName: ENGINE_CACHE_NAME,
    plugins: [coiHeaderPlugin],
  })
);

// Precache dışındaki aynı-origin isteklerine de COOP/COEP/CORP başlıklarını ekle
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    !(request.cache === 'only-if-cached' && request.mode !== 'same-origin'),
  new NetworkOnly({
    plugins: [coiHeaderPlugin],
  })
);
