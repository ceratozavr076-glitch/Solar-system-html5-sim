/**
 * Таблицы атмосферы: пропускание (Bruneton & Neyret 2008) и многократное рассеяние (Hillaire 2020).
 * Считаются один раз на планету; не зависят от WebGL и проверяются unit-тестами.
 */
import type { AtmosphereParams } from '../data/visuals';

export const TRANSMITTANCE_WIDTH = 256;
export const TRANSMITTANCE_HEIGHT = 64;
export const MULTI_SIZE = 32;
const TRANSMITTANCE_STEPS = 40;
const MULTI_DIRECTIONS = 8;
const MULTI_STEPS = 18;

type Rgb = [number, number, number];

export interface AtmosphereTables { transmittance: Float32Array; multi: Float32Array; ground: number; top: number }

export function computeAtmosphere(p: AtmosphereParams, ground: number): AtmosphereTables {
  const top = ground + p.top;
  const H = Math.sqrt(p.top * (top + ground));

  const extinctionAt = (h: number, out: Rgb): void => {
    const r = Math.exp(-h / p.rayleighHeight); const m = Math.exp(-h / p.mieHeight);
    const o = Math.max(0, 1 - Math.abs(h - p.absorptionLayer[0]) / p.absorptionLayer[1]);
    for (let c = 0; c < 3; c++) out[c] = p.rayleigh[c] * r + p.mieExtinction[c] * m + p.absorption[c] * o;
  };
  const scatteringAt = (h: number, out: Rgb): void => {
    const r = Math.exp(-h / p.rayleighHeight); const m = Math.exp(-h / p.mieHeight);
    for (let c = 0; c < 3; c++) out[c] = p.rayleigh[c] * r + p.mie[c] * m;
  };
  const toTop = (r: number, mu: number): number => Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + top * top)));

  const transmittance = new Float32Array(TRANSMITTANCE_WIDTH * TRANSMITTANCE_HEIGHT * 4);
  const e: Rgb = [0, 0, 0];
  for (let j = 0; j < TRANSMITTANCE_HEIGHT; j++) {
    const rho = (H * j) / (TRANSMITTANCE_HEIGHT - 1);
    const r = Math.sqrt(rho * rho + ground * ground);
    for (let i = 0; i < TRANSMITTANCE_WIDTH; i++) {
      const dMin = top - r; const dMax = rho + H;
      const d = dMin + ((dMax - dMin) * i) / (TRANSMITTANCE_WIDTH - 1);
      const mu = d === 0 ? 1 : Math.max(-1, Math.min(1, (H * H - rho * rho - d * d) / (2 * r * d)));
      const depth: Rgb = [0, 0, 0];
      const ds = d / TRANSMITTANCE_STEPS;
      for (let k = 0; k <= TRANSMITTANCE_STEPS; k++) {
        const s = k * ds;
        const h = Math.max(0, Math.sqrt(r * r + s * s + 2 * r * s * mu) - ground);
        extinctionAt(h, e);
        const w = (k === 0 || k === TRANSMITTANCE_STEPS ? 0.5 : 1) * ds;
        for (let c = 0; c < 3; c++) depth[c] += e[c] * w;
      }
      const o = (j * TRANSMITTANCE_WIDTH + i) * 4;
      for (let c = 0; c < 3; c++) transmittance[o + c] = Math.exp(-depth[c]);
      transmittance[o + 3] = 1;
    }
  }

  /** Билинейная выборка пропускания; ниже горизонта — ноль. */
  const sample = (r: number, mu: number, out: Rgb): void => {
    const horizon = -Math.sqrt(Math.max(0, 1 - (ground / r) ** 2));
    if (mu < horizon) { out[0] = 0; out[1] = 0; out[2] = 0; return; }
    const rho = Math.sqrt(Math.max(0, r * r - ground * ground));
    const dMin = top - r; const dMax = rho + H;
    const x = ((toTop(r, mu) - dMin) / Math.max(dMax - dMin, 1e-6)) * (TRANSMITTANCE_WIDTH - 1);
    const y = (rho / H) * (TRANSMITTANCE_HEIGHT - 1);
    const i = Math.min(TRANSMITTANCE_WIDTH - 2, Math.max(0, Math.floor(x))); const j = Math.min(TRANSMITTANCE_HEIGHT - 2, Math.max(0, Math.floor(y)));
    const fx = Math.min(1, x - i); const fy = Math.min(1, y - j);
    for (let c = 0; c < 3; c++) {
      const at = (a: number, b: number): number => transmittance[((j + b) * TRANSMITTANCE_WIDTH + i + a) * 4 + c];
      out[c] = (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
    }
  };

  const multi = new Float32Array(MULTI_SIZE * MULTI_SIZE * 4);
  const toSun: Rgb = [0, 0, 0]; const s: Rgb = [0, 0, 0];
  const phase = 1 / (4 * Math.PI);
  for (let j = 0; j < MULTI_SIZE; j++) {
    const h0 = (p.top * j) / (MULTI_SIZE - 1);
    const r0 = ground + Math.max(h0, 1e-3);
    for (let i = 0; i < MULTI_SIZE; i++) {
      const muSun = (i / (MULTI_SIZE - 1)) * 2 - 1;
      const sun = { x: Math.sqrt(Math.max(0, 1 - muSun * muSun)), z: muSun };
      const second: Rgb = [0, 0, 0]; const transfer: Rgb = [0, 0, 0];
      const total = MULTI_DIRECTIONS * MULTI_DIRECTIONS;
      for (let a = 0; a < MULTI_DIRECTIONS; a++) for (let b = 0; b < MULTI_DIRECTIONS; b++) {
        const cz = 1 - (2 * (a + 0.5)) / MULTI_DIRECTIONS; const sz = Math.sqrt(1 - cz * cz); const phi = (2 * Math.PI * (b + 0.5)) / MULTI_DIRECTIONS;
        const dx = sz * Math.cos(phi); const dy = sz * Math.sin(phi); const dz = cz;
        const disc = r0 * r0 * (dz * dz - 1) + ground * ground;
        const hits = dz < 0 && disc >= 0;
        const len = hits ? -r0 * dz - Math.sqrt(disc) : toTop(r0, dz);
        const ds = len / MULTI_STEPS;
        const through: Rgb = [1, 1, 1];
        for (let k = 0; k < MULTI_STEPS; k++) {
          const q = (k + 0.4) * ds;
          const x = dx * q; const y = dy * q; const z = r0 + dz * q;
          const r = Math.hypot(x, y, z); const h = Math.max(0, r - ground);
          extinctionAt(h, e); scatteringAt(h, s);
          sample(Math.max(r, ground + 1e-3), (x * sun.x + z * sun.z) / r, toSun);
          for (let c = 0; c < 3; c++) {
            const step = Math.exp(-e[c] * ds);
            const integral = e[c] > 1e-12 ? (1 - step) / e[c] : ds;
            second[c] += (through[c] * s[c] * toSun[c] * phase * integral * 4 * Math.PI) / total;
            transfer[c] += (through[c] * s[c] * integral) / total;
            through[c] *= step;
          }
        }
        if (hits) {
          const x = dx * len; const z = r0 + dz * len;
          const muGround = (x * sun.x + z * sun.z) / ground;
          if (muGround > 0) {
            sample(ground + 1e-3, muGround, toSun);
            for (let c = 0; c < 3; c++) second[c] += (through[c] * toSun[c] * muGround * p.groundAlbedo * 4) / total / 4 * (1 / Math.PI) * Math.PI;
          }
        }
      }
      const o = (j * MULTI_SIZE + i) * 4;
      for (let c = 0; c < 3; c++) multi[o + c] = (second[c] * phase) / Math.max(1 - transfer[c], 0.02);
      multi[o + 3] = 1;
    }
  }
  return { transmittance, multi, ground, top };
}
