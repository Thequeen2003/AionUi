import { resolve } from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const root = resolve(import.meta.dirname, '..');

async function run() {
  await build({
    plugins: [react()],
    publicDir: resolve(root, 'public'),
    build: {
      outDir: resolve(root, 'dist'),
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(root, 'src/content/index.tsx'),
        output: {
          entryFileNames: 'content.js',
          assetFileNames: 'assets/[name][extname]',
          format: 'iife',
          inlineDynamicImports: true,
        },
      },
    },
  });

  await build({
    plugins: [react()],
    publicDir: false,
    build: {
      outDir: resolve(root, 'dist'),
      emptyOutDir: false,
      rollupOptions: {
        input: resolve(root, 'src/dashboard/index.tsx'),
        output: {
          entryFileNames: 'dashboard.js',
          assetFileNames: 'assets/[name][extname]',
          format: 'iife',
          inlineDynamicImports: true,
        },
      },
    },
  });
}

await run();
