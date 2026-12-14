/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// base './' keeps every asset path relative, so the same build works on
// GitHub Pages under any repository name and in a local preview.
export default defineConfig({
  base: './',
  // PL_TEST_VERSION is only set by the end-to-end update test, to build a "newer" copy.
  define: { __APP_VERSION__: JSON.stringify(process.env.PL_TEST_VERSION || pkg.version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Recharts is split into its own lazily loaded chunk; the app shell stays under this limit.
  build: { chunkSizeWarningLimit: 700 },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'PocketLedger',
        short_name: 'PocketLedger',
        description: 'Private, offline-first personal finance.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f5f5f4',
        theme_color: '#f5f5f4',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Only the app's own files are cached. Financial data lives in
        // IndexedDB and is never stored in, or served from, this cache.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        runtimeCaching: [],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
