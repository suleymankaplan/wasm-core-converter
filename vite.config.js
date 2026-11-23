import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import postCssPxToRem from 'postcss-pxtorem';
import { VitePWA } from 'vite-plugin-pwa';

const BASE_PATH = '/wasm-core-converter/';

const COI_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png', 'ffmpeg/*', 'pdfjs/*'],
      devOptions: {
        enabled: false,
        type: 'module',
      },
      manifest: {
        name: 'Wasm Universal Converter',
        short_name: 'WasmConvert',
        description: 'Güvenli, çevrimdışı ve istemci taraflı evrensel dosya dönüştürücü',
        lang: 'tr',
        start_url: BASE_PATH,
        scope: BASE_PATH,
        display: 'standalone',
        theme_color: '#2563eb',
        background_color: '#f8fafc',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,png,svg,ico,json}'],
        maximumFileSizeToCacheInBytes: 50 * 1024 * 1024,
        navigateFallback: `${BASE_PATH}index.html`,
        cleanupOutdatedCaches: true,
        globDirectory: 'dist',
      },
    }),
  ],
  base: BASE_PATH,
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  build: {
    outDir: 'dist',
  },
  server: {
    headers: COI_HEADERS,
  },
  preview: {
    headers: COI_HEADERS,
  },
  css: {
    postcss: {
      plugins: [
        postCssPxToRem({
          rootValue: 16,
          propList: ['*'],
          minPixelValue: 2,
        }),
      ],
    },
  },
  test: {
    environment: 'node',
  },
});
