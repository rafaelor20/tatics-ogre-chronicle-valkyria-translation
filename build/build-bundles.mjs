import fs from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const nodeExternals = [
  'electron',
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

async function buildAllBundles() {
  const viteOutDir = path.join(rootDir, '.vite');
  await fs.mkdir(viteOutDir, { recursive: true });
  for (const entry of await fs.readdir(viteOutDir)) {
    await fs.rm(path.join(viteOutDir, entry), { recursive: true, force: true });
  }

  // 1. Electron main process bundle -> .vite/build/main.cjs
  await build({
    root: rootDir,
    configFile: false,
    mode: 'production',
    define: {
      MAIN_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
      MAIN_WINDOW_VITE_NAME: JSON.stringify('main_window'),
    },
    build: {
      outDir: path.join(viteOutDir, 'build'),
      emptyOutDir: false,
      sourcemap: false,
      target: 'node22',
      lib: {
        entry: path.join(rootDir, 'src/main/main.ts'),
        formats: ['cjs'],
        fileName: () => 'main.cjs',
      },
      rollupOptions: {
        external: nodeExternals,
      },
    },
  });

  // 2. Electron preload bundle -> .vite/build/preload.cjs
  await build({
    root: rootDir,
    configFile: false,
    mode: 'production',
    build: {
      outDir: path.join(viteOutDir, 'build'),
      emptyOutDir: false,
      sourcemap: false,
      target: 'node22',
      lib: {
        entry: path.join(rootDir, 'src/preload/preload.ts'),
        formats: ['cjs'],
        fileName: () => 'preload.cjs',
      },
      rollupOptions: {
        external: nodeExternals,
      },
    },
  });

  // 3. Renderer UI bundle -> .vite/renderer/main_window/
  await build({
    root: rootDir,
    configFile: false,
    mode: 'production',
    base: './',
    plugins: [react()],
    build: {
      outDir: path.join(viteOutDir, 'renderer/main_window'),
      emptyOutDir: true,
      sourcemap: false,
    },
  });
}

buildAllBundles().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
