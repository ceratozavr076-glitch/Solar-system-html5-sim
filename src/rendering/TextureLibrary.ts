/**
 * Ленивая загрузка карт поверхностей: сначала предварительные версии 1024×512, затем полные карты
 * тел, на которые смотрит камера. Полные карты передаются в видеопамять полосами, без рывков,
 * и вытесняются по давности использования.
 */
import * as THREE from 'three';
import { TEXTURE_BUDGET_BYTES, TEXTURE_UPLOAD_ROWS } from '../constants';
import manifest from '../data/textures/manifest.json';
import { createLogger, describeError } from '../utils/logger';

const log = createLogger('Текстуры');
const FULL = import.meta.glob<string>('../data/textures/*.avif', { query: '?url', import: 'default', eager: true });
const LOW = import.meta.glob<string>('../data/textures/*_low.webp', { query: '?url', import: 'default', eager: true });
const HEIGHTS = import.meta.glob<string>('../data/heights/*.bin', { query: '?url', import: 'default', eager: true });

export interface MapInfo { width: number; height: number; mean?: number[]; coverage?: number; gain?: number; min?: number; max?: number }
export const mapInfo = (name: string): MapInfo | undefined => (manifest as Record<string, MapInfo>)[name];
export const fullUrl = (name: string): string | undefined => FULL[`../data/textures/${name}.avif`];
const lowUrl = (name: string): string | undefined => LOW[`../data/textures/${name}_low.webp`];

export interface HeightField { width: number; height: number; min: number; step: number; data: Uint16Array }

interface Entry {
  name: string;
  texture: THREE.Texture;
  state: 'loading' | 'uploading' | 'ready' | 'failed';
  /** Плавное появление полной карты: 0…1. */
  fade: number;
  lastUsed: number;
  bytes: number;
  width: number;
  bitmap: ImageBitmap | null;
  row: number;
  abort: AbortController;
}

export interface LoadProgress { active: number; fraction: number; names: string[] }

const RGBA_BYTES = 4;
const MIP_FACTOR = 4 / 3;
const FADE_SECONDS = 0.7;

export class TextureLibrary {
  private readonly full = new Map<string, Entry>();
  private readonly low = new Map<string, THREE.Texture>();
  private readonly heights = new Map<string, HeightField>();
  private readonly downloads = new Map<string, { loaded: number; total: number }>();
  /** Наибольшая ширина карт (настройка качества). */
  maxWidth = 8192;
  anisotropy = 8;
  private frame = 0;
  private readonly budget = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 256e6 : TEXTURE_BUDGET_BYTES;
  /** Карты декодируются по одной: распакованная карта 8K занимает 134 МБ. */
  private decoding: Promise<unknown> = Promise.resolve();
  onProgress: (progress: LoadProgress) => void = () => undefined;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Загрузка предварительных карт при запуске. */
  async preload(names: readonly string[], report: (fraction: number) => void): Promise<void> {
    let done = 0;
    await Promise.all(names.map(async (name) => {
      const url = lowUrl(name);
      if (url) {
        try {
          const bitmap = await decode(await (await fetchOk(url)).blob());
          this.low.set(name, configure(new THREE.Texture(bitmap), !isData(name), 4));
        } catch (error) { log.warn(`Предварительная карта «${name}» не загружена`, describeError(error)); }
      }
      report(++done / names.length);
    }));
  }

  preview(name: string): THREE.Texture | undefined { return this.low.get(name); }

  /** Полная карта; загрузка начинается при первом обращении. Возвращает null, пока карта не готова. */
  request(name: string): { texture: THREE.Texture; fade: number; width: number } | null {
    const entry = this.full.get(name);
    if (entry) {
      entry.lastUsed = this.frame;
      return entry.state === 'ready' ? entry : null;
    }
    const url = fullUrl(name);
    if (url) void this.load(name, url);
    return null;
  }

  heightField(name: string): HeightField | undefined { return this.heights.get(name); }

  async loadHeights(name: string): Promise<HeightField | null> {
    const cached = this.heights.get(name);
    if (cached) return cached;
    const url = HEIGHTS[`../data/heights/${name}.bin`];
    if (!url) return null;
    try {
      const field = await decodeHeights(await (await fetchOk(url)).arrayBuffer());
      this.heights.set(name, field);
      return field;
    } catch (error) { log.error(`Карта высот «${name}» не загружена`, describeError(error)); return null; }
  }

  /** Раз в кадр: передача одной полосы, плавное появление, вытеснение лишнего. */
  update(dt: number): void {
    this.frame++;
    let uploaded = false;
    for (const e of this.full.values()) {
      if (e.state === 'uploading' && !uploaded) { this.uploadStrip(e); uploaded = true; }
      if (e.state === 'ready' && e.fade < 1) e.fade = Math.min(1, e.fade + dt / FADE_SECONDS);
    }
    this.evict();
  }

  /** Сброс полных карт (после смены качества). */
  clear(): void { for (const e of [...this.full.values()]) this.release(e); }

  get memoryBytes(): number { let sum = 0; for (const e of this.full.values()) sum += e.bytes; return sum; }

  private async load(name: string, url: string): Promise<void> {
    const abort = new AbortController();
    const entry: Entry = { name, texture: new THREE.Texture(), state: 'loading', fade: 0, lastUsed: this.frame, bytes: 0, width: 0, bitmap: null, row: 0, abort };
    this.full.set(name, entry);
    try {
      const blob = await this.download(name, url, abort.signal);
      const info = mapInfo(name);
      const limit = Math.min(this.maxWidth, this.renderer.capabilities.maxTextureSize);
      const width = info ? Math.min(info.width, limit) : limit;
      const task = this.decoding.then(() => decode(blob, info && info.width > width ? width : undefined));
      this.decoding = task.catch(() => undefined);
      const bitmap = await task;
      if (this.full.get(name) !== entry) { bitmap.close(); return; }
      entry.bitmap = bitmap;
      entry.width = bitmap.width;
      entry.bytes = bitmap.width * bitmap.height * RGBA_BYTES * MIP_FACTOR;
      entry.texture = this.allocate(bitmap.width, bitmap.height, !isData(name));
      entry.state = 'uploading';
    } catch (error) {
      if (abort.signal.aborted) return;
      entry.state = 'failed';
      log.error(`Карта «${name}» не загружена: используется предварительная версия`, describeError(error));
    } finally {
      this.downloads.delete(name);
      this.reportProgress();
    }
  }

  private async download(name: string, url: string, signal: AbortSignal): Promise<Blob> {
    const response = await fetchOk(url, signal);
    const total = Number(response.headers.get('content-length')) || 0;
    const progress = { loaded: 0, total };
    this.downloads.set(name, progress);
    this.reportProgress();
    if (!response.body) return response.blob();
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      progress.loaded += value.length;
      this.reportProgress();
    }
    return new Blob(chunks, { type: 'image/avif' });
  }

  private reportProgress(): void {
    const list = [...this.downloads.values()];
    const total = list.reduce((s, d) => s + Math.max(d.total, d.loaded), 0);
    this.onProgress({ active: list.length, fraction: total > 0 ? list.reduce((s, d) => s + d.loaded, 0) / total : 0, names: [...this.downloads.keys()] });
  }

  /** Выделяет память под карту без передачи пикселей. */
  private allocate(width: number, height: number, srgb: boolean): THREE.DataTexture {
    const t = configure(new THREE.DataTexture(null, width, height), srgb, this.anisotropy) as THREE.DataTexture;
    t.source.dataReady = false;
    this.renderer.initTexture(t);
    return t;
  }

  private uploadStrip(e: Entry): void {
    const bitmap = e.bitmap!;
    const rows = Math.min(TEXTURE_UPLOAD_ROWS, bitmap.height - e.row);
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const handle = (this.renderer.properties.get(e.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!handle) { e.state = 'failed'; bitmap.close(); return; }
    this.renderer.state.bindTexture(gl.TEXTURE_2D, handle);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, e.row);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, e.row, bitmap.width, rows, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    e.row += rows;
    if (e.row >= bitmap.height) {
      gl.generateMipmap(gl.TEXTURE_2D);
      bitmap.close();
      e.bitmap = null;
      e.state = 'ready';
    }
    this.renderer.state.unbindTexture();
  }

  private evict(): void {
    let total = this.memoryBytes;
    if (total <= this.budget) return;
    const old = [...this.full.values()].filter((e) => e.state === 'ready' && e.lastUsed < this.frame - 60).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const e of old) { if (total <= this.budget) break; total -= e.bytes; this.release(e); }
  }

  private release(e: Entry): void {
    e.abort.abort();
    e.bitmap?.close();
    e.texture.dispose();
    this.full.delete(e.name);
  }
}

/** Карты уклонов и масок хранят данные, а не цвет. */
const isData = (name: string): boolean => /_(normal|water|clouds)$/.test(name);

function configure(t: THREE.Texture, srgb: boolean, anisotropy: number): THREE.Texture {
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

export async function fetchOk(url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response;
}

function decode(blob: Blob, width?: number): Promise<ImageBitmap> {
  return createImageBitmap(blob, {
    premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    ...(width ? { resizeWidth: width, resizeHeight: width / 2, resizeQuality: 'high' as const } : {}),
  });
}

/** Распаковка высот: байтовые плоскости разностей соседних отсчётов, сжатые deflate. */
export async function decodeHeights(buffer: ArrayBuffer): Promise<HeightField> {
  const view = new DataView(buffer);
  const width = view.getUint32(0, true); const height = view.getUint32(4, true);
  const stream = new Blob([buffer.slice(16)]).stream().pipeThrough(new DecompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const count = width * height;
  if (bytes.length !== count * 2) throw new Error('Повреждённая карта высот');
  const data = new Uint16Array(count);
  for (let y = 0, i = 0; y < height; y++) {
    let v = 0;
    for (let x = 0; x < width; x++, i++) { v = (v + ((bytes[i] << 8) | bytes[count + i])) & 0xffff; data[i] = v; }
  }
  return { width, height, min: view.getFloat32(8, true), step: view.getFloat32(12, true), data };
}

/** Высота в метрах по направлению (долгота, широта в радианах), билинейно. */
export function sampleHeight(f: HeightField, lon: number, lat: number): number {
  const x = (lon / (2 * Math.PI) + 0.5) * f.width - 0.5; const y = (0.5 - lat / Math.PI) * f.height - 0.5;
  const i = Math.floor(x); const j = Math.floor(y); const u = x - i; const v = y - j;
  const at = (a: number, b: number): number => f.data[Math.min(f.height - 1, Math.max(0, b)) * f.width + (((a % f.width) + f.width) % f.width)];
  const h = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  return f.min + h * f.step;
}

/** Карта высот как текстура половинной точности, км. */
export function heightTexture(f: HeightField): THREE.DataTexture {
  const half = new Uint16Array(f.width * f.height);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat((f.min + f.data[i] * f.step) / 1000);
  const t = new THREE.DataTexture(half, f.width, f.height, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
