import './styles.css';
import { App } from './app/App';
import { L } from './i18n';
import { Shell } from './ui/Shell';
import { describeError } from './utils/logger';

const boot = document.getElementById('boot')!;
const progress = document.getElementById('boot-progress')!;
const label = document.getElementById('boot-label')!;
const retry = document.getElementById('boot-retry')!;
const canvas = document.getElementById('universe') as HTMLCanvasElement;
let app: App | null = null;
let shell: Shell | null = null;
let ready = false;

retry.addEventListener('click', () => location.reload());

function failure(error: unknown): void {
  boot.hidden = false; boot.classList.remove('ready'); boot.classList.add('error');
  label.textContent = L('Не удалось запустить 3D. Проверьте, что в браузере включён WebGL 2, и попробуйте снова.', '3D could not start. Make sure WebGL 2 is enabled in your browser and try again.');
  retry.textContent = L('Попробовать снова', 'Try again'); retry.hidden = false;
  console.error('[Орбита] Не удалось запустить симулятор:', describeError(error));
}

function markReady(): void {
  if (ready) return;
  ready = true; boot.classList.add('ready'); document.getElementById('app')!.dataset.ready = 'true';
  setTimeout(() => { if (ready) boot.hidden = true; }, 400);
  if (import.meta.env.PROD && 'serviceWorker' in navigator) registerOffline();
}

async function registerOffline(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.register(new URL('./sw.js', document.baseURI), { scope: './' });
    const send = (worker: ServiceWorker | null): void => {
      if (!worker) return;
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name).filter((url) => url.startsWith(location.origin));
      worker.postMessage({ type: 'CACHE_URLS', urls });
    };
    const active = registration.active ?? registration.waiting ?? registration.installing;
    if (active?.state === 'activated') send(active); else active?.addEventListener('statechange', () => { if (active.state === 'activated') send(active); });
    navigator.serviceWorker.addEventListener('controllerchange', () => send(navigator.serviceWorker.controller));
  } catch (error) { console.info('[Орбита] Офлайн-режим недоступен:', describeError(error)); }
}

async function start(): Promise<void> {
  try {
    app = new App(canvas);
    shell = new Shell(app);
    app.events.on('language', () => { shell?.dispose(); if (app) shell = new Shell(app); });
    const off = app.onFrame;
    const first = (): void => { markReady(); off.delete(first); };
    off.add(first);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); failure(L('Видеокарта потеряла контекст WebGL.', 'The graphics context was lost.')); });
    await app.start((fraction, key) => {
      progress.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
      if (key) label.textContent = ({ 'карты поверхностей': L('Загружаем поверхности…', 'Loading surfaces…'), 'каталог звёзд': L('Зажигаем звёзды…', 'Lighting the stars…'), 'орбиты астероидов': L('Строим орбиты…', 'Building orbits…'), 'кольца Сатурна': L('Готовим кольца Сатурна…', 'Preparing Saturn’s rings…') } as Record<string, string>)[key] ?? L('Готовим космос…', 'Preparing space…');
    });
  } catch (error) { failure(error); }
}

void start();
window.addEventListener('pagehide', (event) => { if (!event.persisted) { shell?.dispose(); app?.dispose(); } });
