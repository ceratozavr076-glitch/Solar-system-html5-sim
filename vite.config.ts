import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: { host: '0.0.0.0', port: 5173, allowedHosts: true },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1600, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  test: { include: ['src/tests/**/*.test.ts'], testTimeout: 120_000, pool: 'threads' },
});
