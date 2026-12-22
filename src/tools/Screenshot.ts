/** Снимок сцены в PNG с метаданными: дата, тело, положение камеры и программа. */
import * as THREE from 'three';
import { RAD_TO_DEG } from '../constants';
import { bodyName, type App } from '../app/App';
import { L } from '../i18n';
import { download } from '../ui/dom';
import * as U from '../utils/units';

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(data: Uint8Array): number { let c = 0xffffffff; for (const b of data) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Добавляет в PNG текстовые блоки iTXt (UTF-8) сразу после заголовка IHDR. */
export function addPngText(png: Uint8Array, entries: Readonly<Record<string, string>>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder(); const HEADER_END = 33;
  const chunks = Object.entries(entries).map(([key, value]) => {
    const body = new Uint8Array([...encoder.encode('iTXt'), ...encoder.encode(key), 0, 0, 0, 0, 0, ...encoder.encode(value)]);
    const out = new Uint8Array(body.length + 8); const view = new DataView(out.buffer);
    view.setUint32(0, body.length - 4); out.set(body, 4); view.setUint32(body.length + 4, crc32(body));
    return out;
  });
  const total = new Uint8Array(png.length + chunks.reduce((s, c) => s + c.length, 0));
  total.set(png.subarray(0, HEADER_END)); let o = HEADER_END;
  for (const c of chunks) { total.set(c, o); o += c.length; }
  total.set(png.subarray(HEADER_END), o);
  return total;
}

export function screenshotMetadata(app: App): Record<string, string> {
  const p = app.camera.pose; const b = app.selected; const v = (x: { x: number; y: number; z: number }): string => `${x.x.toFixed(3)}, ${x.y.toFixed(3)}, ${x.z.toFixed(3)}`;
  return {
    Title: `${bodyName(b?.spec)} — ${U.dateTime(app.time.utcMs)} UTC`, Software: 'Solar System Simulator', 'Simulation Time': new Date(app.time.utcMs).toISOString(), 'Time Rate': String(app.time.signedRate),
    Target: b?.id ?? '', 'Camera Mode': app.camera.mode, 'Camera Position (km, ecliptic J2000, barycentric)': v(p.position), 'Camera Orientation (quaternion)': `${p.orientation.x}, ${p.orientation.y}, ${p.orientation.z}, ${p.orientation.w}`, 'Field of View (deg)': (p.fov * RAD_TO_DEG).toFixed(3),
    'Target Position (km)': b ? v(b.position) : '', 'Target Distance (km)': b ? b.distance.toFixed(1) : '', 'Creation Time': new Date().toISOString(),
  };
}

/** Кадр в указанном разрешении рисуется в отдельный буфер и не зависит от размера окна. */
export async function captureFrame(app: App, width: number, height: number): Promise<Blob> {
  const { renderer, canvas } = app.scene; const target = new THREE.WebGLRenderTarget(canvas.width, canvas.height, { type: THREE.UnsignedByteType, depthBuffer: false });
  const pixels = new Uint8Array(canvas.width * canvas.height * 4);
  try {
    app.scene.render(app.camera.pose, app.time.time, 0, 0, app.selectedId, app.trailed, target);
    await renderer.readRenderTargetPixelsAsync(target, 0, 0, canvas.width, canvas.height, pixels);
  } finally { target.dispose(); renderer.setRenderTarget(null); }
  const flat = document.createElement('canvas'); flat.width = canvas.width; flat.height = canvas.height;
  const context = flat.getContext('2d')!; const image = context.createImageData(canvas.width, canvas.height); const row = canvas.width * 4;
  // Строки WebGL идут снизу вверх.
  for (let y = 0; y < canvas.height; y++) image.data.set(pixels.subarray((canvas.height - 1 - y) * row, (canvas.height - y) * row), y * row);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  context.putImageData(image, 0, 0);
  let output = flat;
  if (width !== canvas.width || height !== canvas.height) { output = document.createElement('canvas'); output.width = width; output.height = height; const c = output.getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(flat, 0, 0, width, height); }
  return new Promise((resolve, reject) => output.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'));
}

export async function takeScreenshot(app: App): Promise<void> {
  try {
    const { canvas } = app.scene; const blob = await captureFrame(app, canvas.width, canvas.height);
    const png = addPngText(new Uint8Array(await blob.arrayBuffer()), screenshotMetadata(app));
    const stamp = new Date(app.time.utcMs).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    download(new Blob([png], { type: 'image/png' }), `solar-system_${app.selectedId ?? 'view'}_${stamp}.png`);
    app.notify(L('Снимок сохранён', 'Screenshot saved'), 'success');
  } catch (error) { app.notify(`${L('Снимок не сохранён', 'Screenshot failed')}: ${String(error)}`, 'error'); }
}
