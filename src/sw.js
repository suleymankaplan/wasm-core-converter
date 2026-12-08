import {
  addPlugins,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

const ENGINE_CACHE_NAME = 'wasm-engines-v1';
const FFMPEG_PREFIX = `${import.meta.env.BASE_URL}ffmpeg/`;
const OPENCV_PREFIX = `${import.meta.env.BASE_URL}opencv/`;
const TESSERACT_PREFIX = `${import.meta.env.BASE_URL}tesseract/`;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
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

// FFmpeg (/ffmpeg/*), OpenCV.wasm (/opencv/*) ve Tesseract OCR (/tesseract/*) motorlarını talep üzerine önbellekle
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    request.method === 'GET' &&
    (url.pathname.startsWith(FFMPEG_PREFIX) ||
      url.pathname.startsWith(OPENCV_PREFIX) ||
      url.pathname.startsWith(TESSERACT_PREFIX)),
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
