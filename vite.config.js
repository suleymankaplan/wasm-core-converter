import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import postCssPxToRem from 'postcss-pxtorem';
import { VitePWA } from 'vite-plugin-pwa';

const BASE_PATH = '/wasm-core-converter/';

const COI_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'prompt',
      devOptions: {
        enabled: false,
        type: 'module',
      },
      manifest: {
        name: 'WasmDoc — Gizlilik Korumalı Belge İşleme ve Dönüştürücü',
        short_name: 'WasmDoc',
        description:
          'Çevrimdışı, sıfır veri çıkışlı WebAssembly belge işleme, üst veri temizleme ve dosya dönüştürme mimarisi',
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
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,wasm,png,svg,ico,json}'],
        globIgnores: ['ffmpeg/**', 'opencv/**', 'tesseract/**', 'ner/**', 'ort/**', 'assets/ort-wasm-*.wasm'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globDirectory: 'dist',
      },
    }),
  ],
  base: BASE_PATH,
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', 'onnxruntime-web'],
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
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.venv/**',
      '**/research/v24/work/**',
      '**/research/v23/work/**',
    ],
  },
});
