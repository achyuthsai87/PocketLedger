/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };
import { scaleFontSizes } from './src/app/textScaleCss';
import dropboxConfig from './src/app/dropbox-config.json' with { type: 'json' };
import driveConfig from './src/app/drive-config.json' with { type: 'json' };
import pushConfig from './src/app/push-config.json' with { type: 'json' };

/**
 * A Content-Security-Policy for the built app: its own files, the inline startup scripts in
 * index.html by their exact hash, and the user's own Apps Script (which redirects to
 * script.googleusercontent.com). The optional Google Identity client and Drive API are allowed only on configured builds. Built only, because the
 * dev server injects scripts of its own.
 */
function contentSecurityPolicy(): Plugin {
  let google = false, dropbox = false;
  return {
    name: 'pocketledger-csp',
    configResolved(config) {
      google = !!(config.env.VITE_GOOGLE_CLIENT_ID || driveConfig.clientId);
      dropbox = !!(config.env.VITE_DROPBOX_APP_KEY || dropboxConfig.appKey);
    },
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
          .map((m) => `'sha256-${createHash('sha256').update(m[1] ?? '').digest('base64')}'`);
        const policy = [
          "default-src 'self'",
          `script-src 'self' 'wasm-unsafe-eval' ${google ? 'https://accounts.google.com/gsi/client ' : ''}${hashes.join(' ')}`,
          ...(google ? ['frame-src https://accounts.google.com/gsi/'] : []),
          // Animations and layout set style attributes at runtime.
          `style-src 'self' 'unsafe-inline'${google ? ' https://accounts.google.com/gsi/style' : ''}`,
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          `connect-src 'self' https://api.frankfurter.dev https://script.google.com https://script.googleusercontent.com ${google ? 'https://accounts.google.com/gsi/ https://www.googleapis.com ' : ''}${dropbox ? 'https://api.dropboxapi.com https://content.dropboxapi.com ' : ''}${pushConfig.origin}`.trim(),
          "worker-src 'self'",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

/**
 * Text follows the iPhone's Display & Text Size setting. Every literal font size in the built CSS
 * (Tailwind's classes, the type tokens and component styles) is multiplied by --ts, which
 * src/app/textScale.ts sets from iOS's body text size (1 everywhere else). Amounts that already
 * fit themselves to the width (the large hero figures) are left alone. Built only: the dev server
 * shows the default size.
 */
function textScale(): Plugin {
  return {
    name: 'pocketledger-text-scale',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'asset' && file.fileName.endsWith('.css') && typeof file.source === 'string') file.source = scaleFontSizes(file.source);
      }
    },
  };
}

const ocrCacheName = 'paddle-ocr-v6-small-' + pkg.dependencies['@paddleocr/paddleocr-js'];

// base './' keeps every asset path relative, so the same build works on
// GitHub Pages under any repository name and in a local preview.
export default defineConfig({
  base: './',
  // PL_TEST_VERSION is only set by the end-to-end update test, to build a "newer" copy.
  // __BUILD_ID__ tells two builds of the same version apart (the commit GitHub built).
  define: { __APP_VERSION__: JSON.stringify(process.env.PL_TEST_VERSION || pkg.version), __BUILD_ID__: JSON.stringify((process.env.GITHUB_SHA || 'local').slice(0, 7)) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Recharts is split into its own lazily loaded chunk; the app shell stays under this limit.
  build: { chunkSizeWarningLimit: 700 },
  worker: { format: 'es' },
  plugins: [
    {
      name:'receipt-reader',
      generateBundle(_, bundle) {
        const assets = Object.keys(bundle).filter(path => /^assets\/(?:pdf\.worker\.min-|opencv-|paddleReceipt-|worker-entry-|paddleRuntime\.worker-|ort\.bundle\.min-|ort-wasm-)/.test(path));
        const runtime = ['sdk/receipt-worker.js', 'PP-OCRv6_small_det.tar', 'PP-OCRv6_small_rec.tar',
          'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'].map(name => 'paddle-ocr/' + name);
        const files = [...assets, ...Object.keys(bundle).filter(path => path.startsWith('ocr/')), ...runtime].map(path => {
          const item = bundle[path];
          const content = item ? (item.type === 'chunk' ? item.code : item.source) : readFileSync('public/' + path);
          return { path, size: Buffer.byteLength(content), hash: createHash('sha256').update(content).digest('hex') };
        });
        this.emitFile({ type: 'asset', fileName: 'scanner-files.json', source: JSON.stringify({ cache: ocrCacheName, files }) });
        const cleanup = readFileSync('scripts/ocr-cache.js', 'utf8');
        this.emitFile({ type: 'asset', fileName: 'ocr-cache.js',
          source: `((worker, current, assets) => {\n${cleanup}\n})(self, ${JSON.stringify(ocrCacheName)}, ${JSON.stringify(assets)});` });
      },
      apply:'build',
      buildStart(){
        for(const path of ['tesseract.js/dist/worker.min.js','tesseract.js-core/tesseract-core-lstm.wasm.js',...['eng','hin','spa'].map(lang => `@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`)]){
          this.emitFile({type:'asset',fileName:'ocr/'+path.split('/').at(-1),source:readFileSync('node_modules/'+path)});
        }
      },
    },
    {
      name: 'morning-worker',
      apply: 'build',
      async buildStart() {
        const bundle = await build({
          configFile: false, logLevel: 'error',
          build: { write: false, lib: { entry: 'src/morningWorker.ts', name: 'PocketMorning', formats: ['iife'] } },
        });
        const result = Array.isArray(bundle) ? bundle[0] : bundle;
        if (!('output' in result)) throw new Error('Missing morning worker bundle');
        const chunk = result.output[0];
        this.emitFile({ type: 'asset', fileName: 'morning.js', source: chunk.code });
      },
    },
    contentSecurityPolicy(),
    textScale(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'PocketLedger',
        short_name: 'PocketLedger',
        shortcuts:[{name:'Capture purchase',url:'./#/capture'},{name:'People & IOUs',url:'./#/people'}],
        share_target:{action:'./share-receipt',method:'POST',enctype:'multipart/form-data',params:{text:'text',files:[{name:'image',accept:['image/*']}]}},
        description: 'Private, offline-first personal finance.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f2f2f7',
        theme_color: '#f2f2f7',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['ocr-cache.js', 'share.js','morning.js', 'reminder-push.js'],
        // Only the app's own files are cached. Financial data lives in
        // IndexedDB and is never stored in, or served from, this cache.
        // Large OCR code and runtime are fetched only when scanning, not at app installation.
        globIgnores:['ocr/**','paddle-ocr/**','assets/opencv-*.js','assets/paddleReceipt-*.js','assets/worker-entry-*.js','assets/paddleRuntime.worker-*.js','assets/ort.bundle.min-*.js','assets/ort-wasm-*','**/node_modules/**'],
        globPatterns: ['scanner-files.json', '**/*.{js,css,html,svg,png,webmanifest,ttf,wasm}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        runtimeCaching: [{
          urlPattern: ({url}) => url.origin === self.location.origin && !url.searchParams.has('prepare-ocr') && (url.pathname.includes('/ocr/') || url.pathname.includes('/paddle-ocr/') || /\/assets\/(?:pdf\.worker\.min-|opencv-|paddleReceipt-|worker-entry-|paddleRuntime\.worker-|ort\.bundle\.min-|ort-wasm-)/.test(url.pathname)),
          handler: 'CacheFirst',
          options: { cacheName: ocrCacheName, cacheableResponse: { statuses: [200] } },
        }],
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
