import { defineConfig } from '@playwright/test';
import chromium from '@sparticuz/chromium';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

const linux = process.platform === 'linux';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (linux ? await chromium.executablePath() : undefined);
let libraryPath = process.env.LD_LIBRARY_PATH ?? '';
if (linux && !process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
  const target = join(tmpdir(), 'orbit-browser-libs');
  mkdirSync(target, { recursive: true });
  if (!existsSync(join(target, 'lib/libnspr4.so'))) {
    const archive = join(target, 'libs.tar');
    const packageRoot = dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium')));
    writeFileSync(archive, brotliDecompressSync(readFileSync(join(packageRoot, '../../bin/al2023.tar.br'))));
    execFileSync('tar', ['-xf', archive, '-C', target]);
  }
  libraryPath = [join(target, 'lib'), libraryPath].filter(Boolean).join(':');
}

export default defineConfig({
  testDir: './tests/browser',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    screenshot: 'off',
    trace: process.env.PLAYWRIGHT_TRACE ? 'retain-on-failure' : 'off',
    launchOptions: { executablePath, env: { ...process.env, ...(libraryPath ? { LD_LIBRARY_PATH: libraryPath } : {}) }, args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: 'npm run preview -- --port 4173', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
