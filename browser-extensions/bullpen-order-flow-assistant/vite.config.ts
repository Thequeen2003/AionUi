import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        content: resolve(__dirname, 'src/content/index.tsx'),
      },
      output: {
        entryFileNames: 'content.js',
        assetFileNames: 'assets/[name][extname]',
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
  test: {
    environment: 'node',
  },
});
