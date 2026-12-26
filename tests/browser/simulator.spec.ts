import { expect, test, type Page } from '@playwright/test';

async function ready(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
  // The initial WebGL frame is real; suspend the GPU loop afterwards so software
  // rendering does not starve Chromium's actionability checks in CI.
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await expect(page.locator('#boot')).toBeHidden();
}

test('renders the real WebGL scene without layout overflow', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await ready(page);
  await expect(page).toHaveTitle('Орбита — Солнечная система');
  await expect(page.locator('.summary-title h2')).toHaveText('Земля');
  await expect(page.locator('.planet-card')).toHaveCount(9);
  expect(await page.locator('#universe').evaluate((canvas: HTMLCanvasElement) => Boolean(canvas.getContext('webgl2')))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
    expect(await page.evaluate(() => document.querySelector('.planet-dock')!.getBoundingClientRect().bottom <= document.querySelector('.time-dock')!.getBoundingClientRect().top)).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('selects planets and controls simulation time', async ({ page }, testInfo) => {
  await ready(page);
  if (testInfo.project.name === 'mobile') await page.locator('[data-planet="mars"]').tap();
  else await page.locator('[data-planet="mars"]').click();
  await expect(page.locator('.summary-title h2')).toHaveText('Марс');
  await expect(page.locator('[data-planet="mars"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.time-row .big').click();
  await expect(page.locator('.simulation-status')).toContainText('ПАУЗЕ');
  await page.locator('.time-row .big').click();
  await expect(page.locator('.simulation-status')).toContainText('АКТИВНА');
  await page.locator('.date').click();
  await expect(page.getByRole('dialog', { name: 'Переход к дате' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.locator('#windows .window')).toHaveCount(0);
});

test('opens settings, layers, tools and object search', async ({ page }, testInfo) => {
  await ready(page);
  await page.locator('[data-action="settings"]').click();
  await expect(page.getByRole('dialog', { name: 'Настройки' })).toBeVisible();
  await expect(page.getByText('Качество графики')).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await page.locator('[data-action="layers"]').click();
  await expect(page.getByRole('dialog', { name: 'Слои и отображение' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Орбиты' }).uncheck();
  await expect(page.getByRole('checkbox', { name: 'Орбиты' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  if (testInfo.project.name === 'mobile') {
    await page.locator('[data-action="camera"]').tap();
    await expect(page.getByRole('dialog', { name: 'Режим камеры' })).toBeVisible();
    await page.getByRole('button', { name: 'Обзор системы' }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('[data-action="camera"]').tap();
    await page.getByRole('button', { name: 'Орбита вокруг тела' }).tap();
  }
  await page.getByRole('button', { name: 'Инструменты', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Инструменты' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Инструменты' }).getByRole('button', { name: /Справка/ }).click();
  await expect(page.getByRole('dialog', { name: 'Как исследовать космос' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await page.locator('[data-action="search"]').click();
  await page.getByRole('searchbox').fill('Сатурн');
  await expect(page.getByRole('option', { name: /Сатурн/ })).toBeVisible();
});

test('caches the production shell for offline use', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Offline is checked in Chromium.');
  await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(async () => { const cache = await caches.open('orbit-shell-v1'); return (await cache.keys()).some((request) => /\/assets\/index-.*\.js/.test(request.url)); }), { timeout: 30_000 }).toBe(true);
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
  await expect(page.locator('.summary-title h2')).toHaveText('Земля');
});
