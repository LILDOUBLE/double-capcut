/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { execFileSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Cursor/VS Code terminals may set this for their own Electron child processes.
// Leaving it inherited makes vite-plugin-electron start CineGen as plain Node.
delete process.env.ELECTRON_RUN_AS_NODE;

// Plugin to copy static files (e.g., splash.html) to dist-electron
function copyElectronStaticFiles() {
  return {
    name: 'copy-electron-static',
    writeBundle() {
      const staticFiles = ['splash.html', 'splash-bg.png', 'Outfit-Variable.woff2'];
      for (const file of staticFiles) {
        const src = path.resolve(__dirname, `electron/${file}`);
        const dest = path.resolve(__dirname, `dist-electron/${file}`);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }
    },
  };
}

// Plugin to force-rebuild preload as CJS after vite-plugin-electron writes ESM
// (vite-plugin-electron forces ESM when package.json has "type": "module")
function forcePreloadCJS() {
  return {
    name: 'force-preload-cjs',
    writeBundle() {
      const preloadPath = path.resolve(__dirname, 'dist-electron/preload.js');
      if (!fs.existsSync(preloadPath)) return;
      const content = fs.readFileSync(preloadPath, 'utf-8');
      if (!content.startsWith('import ')) return; // already CJS
      execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
        'esbuild', 'electron/preload.ts',
        '--bundle', '--platform=node', '--format=cjs',
        '--external:electron',
        `--outfile=dist-electron/preload.js`,
      ], { cwd: __dirname, stdio: 'pipe', shell: process.platform === 'win32' });
    },
  };
}

const isTest = !!process.env.VITEST;

export default defineConfig({
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['electron', 'better-sqlite3', 'koffi', 'ffmpeg-static', 'ffprobe-static', 'ws', 'msedge-tts'],
            },
          },
          resolve: {
            alias: {
              '@': path.resolve(__dirname, 'src'),
            },
          },
          plugins: [copyElectronStaticFiles()],
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart({ reload }) {
          reload();
        },
        vite: {
          build: {
            outDir: 'dist-electron',
            lib: {
              entry: 'electron/preload.ts',
              formats: ['cjs'],
            },
            rollupOptions: {
              external: ['electron'],
              output: {
                format: 'cjs',
                entryFileNames: 'preload.js',
              },
            },
          },
          plugins: [forcePreloadCJS()],
        },
      },
      {
        entry: 'electron/workers/media-worker.ts',
        vite: {
          build: {
            outDir: 'dist-electron/workers',
            rollupOptions: {
              external: ['electron', 'better-sqlite3', 'ffmpeg-static', 'ffprobe-static'],
            },
          },
        },
      },
    ]),
    ...(isTest ? [] : [renderer()]),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  base: './',
  // Cloud login belongs to an origin. Never silently move dev to a new port
  // (and an empty login store) when another dev server is already running.
  server: { host: 'localhost', port: 5173, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    // React resolves act() only in its development build. A shell-level
    // NODE_ENV=production (common on Windows dev boxes) otherwise makes React
    // load the production build and every RTL render throws "React.act is not
    // a function". Pin the test environment explicitly.
    env: { NODE_ENV: 'test' },
    // backend/tests/*.mjs are node:test suites requiring `backend` build
    // output; excluded so the root vitest run stays green.
    // remote/site/web/vercel suites are node:test/.mjs packages with their own
    // runners (and need their own build output); they are not root-vitest suites.
    exclude: ['backend/**', 'remote/tests/**', 'site/tests/**', 'web/server/**', 'tests/vercel/**', 'node_modules/**', 'dist/**', 'dist-electron/**'],
    // NOTE: environmentMatchGlobs was removed in Vitest 3+/4 — per-file
    // `// @vitest-environment node` pragmas are the supported mechanism.
    // (tests importing electron/ipc rely on @vitest-environment node pragmas)
    // Windows + Vitest 4 fork pool: the node-env worker for the audio-sync
    // suite dies on load under forks; threads pool runs it fine.
    poolMatchGlobs: [['tests/electron/workers/**', 'threads']],
  },
});
