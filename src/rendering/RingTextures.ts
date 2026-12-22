/** Радиальные профили колец: Сатурн — по снимкам Cassini, остальные — по таблицам измеренных колец. */
import * as THREE from 'three';
import ringsUrl from '../data/catalogs/rings.bin?url';
import type { RingSpec } from '../data/visuals';
import { fetchOk } from './TextureLibrary';

export interface RingTextures { map: THREE.DataTexture; scatter: THREE.DataTexture; inner: number; outer: number }

const WIDTH = 4096;
const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function build(values: Float32Array): THREE.DataTexture {
  const half = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) half[i] = THREE.DataUtils.toHalfFloat(values[i]);
  const t = new THREE.DataTexture(half, values.length / 4, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 16; t.needsUpdate = true;
  return t;
}

export async function saturnRings(): Promise<RingTextures> {
  const buffer = await (await fetchOk(ringsUrl)).arrayBuffer();
  const view = new DataView(buffer);
  const width = view.getUint32(4, true);
  const bytes = new Uint8Array(buffer, 16);
  const map = new Float32Array(width * 4); const scatter = new Float32Array(width * 4);
  for (let i = 0; i < width; i++) {
    for (let c = 0; c < 3; c++) { map[i * 4 + c] = toLinear(bytes[i * 4 + c] / 255); scatter[i * 4 + c] = toLinear(bytes[(width + i) * 4 + c] / 255); }
    map[i * 4 + 3] = bytes[i * 4 + 3] / 255; scatter[i * 4 + 3] = 1;
  }
  return { map: build(map), scatter: build(scatter), inner: view.getFloat32(8, true), outer: view.getFloat32(12, true) };
}

export function bandRings(spec: RingSpec): RingTextures {
  const map = new Float32Array(WIDTH * 4); const scatter = new Float32Array(WIDTH * 4);
  const step = (spec.outer - spec.inner) / WIDTH;
  for (let i = 0; i < WIDTH; i++) {
    const from = spec.inner + i * step; const to = from + step;
    let opacity = 0;
    for (const b of spec.bands ?? []) opacity += (Math.max(0, Math.min(to, b.outer) - Math.max(from, b.inner)) / step) * b.opacity;
    for (let c = 0; c < 3; c++) map[i * 4 + c] = spec.color[c];
    map[i * 4 + 3] = Math.min(1, opacity);
    // Яркость пропорциональна количеству вещества: редкие кольца почти невидимы.
    const s = Math.min(1, opacity);
    scatter[i * 4] = s; scatter[i * 4 + 1] = s; scatter[i * 4 + 2] = s * 0.5; scatter[i * 4 + 3] = 1;
  }
  return { map: build(map), scatter: build(scatter), inner: spec.inner, outer: spec.outer };
}
