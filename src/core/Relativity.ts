/**
 * Релятивистские эффекты: первое постньютоновское приближение (уравнения Эйнштейна — Инфельда — Хоффмана),
 * замедление времени, гравитационное красное смещение, отклонение света, смещение перигелия.
 */
import { C2, C_LIGHT, JULIAN_CENTURY_S, RAD_TO_ARCSEC, TWO_PI } from '../constants';

/** Набор массивов состояния, общий для всех сил. */
export interface StateArrays {
  readonly x: Float64Array; readonly y: Float64Array; readonly z: Float64Array;
  readonly vx: Float64Array; readonly vy: Float64Array; readonly vz: Float64Array;
  readonly mu: Float64Array;
}

/**
 * Ускорения 1PN от источников sources на все n тел; прибавляются к ax, ay, az.
 * phi — ньютонов потенциал Σμ/r для каждого тела, gx..gz — ньютоновы ускорения (для источников).
 */
export function addPostNewtonian(
  s: StateArrays, n: number, sources: readonly number[], phi: Float64Array,
  gx: Float64Array, gy: Float64Array, gz: Float64Array,
  ax: Float64Array, ay: Float64Array, az: Float64Array,
): void {
  const { x, y, z, vx, vy, vz, mu } = s;
  for (let i = 0; i < n; i++) {
    const vix = vx[i]; const viy = vy[i]; const viz = vz[i];
    const vi2 = vix * vix + viy * viy + viz * viz;
    let sx = 0; let sy = 0; let sz = 0;
    for (let q = 0; q < sources.length; q++) {
      const j = sources[q];
      if (j === i) continue;
      const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i];
      const r2 = dx * dx + dy * dy + dz * dz;
      const ir = 1 / Math.sqrt(r2);
      const m3 = mu[j] * ir * ir * ir;
      const vjx = vx[j]; const vjy = vy[j]; const vjz = vz[j];
      const vj2 = vjx * vjx + vjy * vjy + vjz * vjz;
      const vivj = vix * vjx + viy * vjy + viz * vjz;
      const rdvj = (dx * vjx + dy * vjy + dz * vjz) * ir;
      const radial = -4 * phi[i] - phi[j] + vi2 + 2 * vj2 - 4 * vivj - 1.5 * rdvj * rdvj
        + 0.5 * (dx * gx[j] + dy * gy[j] + dz * gz[j]);
      const along = -(dx * (4 * vix - 3 * vjx) + dy * (4 * viy - 3 * vjy) + dz * (4 * viz - 3 * vjz));
      const frame = 3.5 * mu[j] * ir;
      sx += m3 * (radial * dx + along * (vix - vjx)) + frame * gx[j];
      sy += m3 * (radial * dy + along * (viy - vjy)) + frame * gy[j];
      sz += m3 * (radial * dz + along * (viz - vjz)) + frame * gz[j];
    }
    ax[i] += sx / C2; ay[i] += sy / C2; az[i] += sz / C2;
  }
}

/** Постньютоновская часть сохраняющейся энергии (в единицах μ·км²/с²). */
export function postNewtonianEnergy(s: StateArrays, n: number, sources: readonly number[], phi: Float64Array): number {
  const { x, y, z, vx, vy, vz, mu } = s;
  let e = 0;
  const isSource = new Uint8Array(n);
  for (const j of sources) isSource[j] = 1;
  for (let i = 0; i < n; i++) {
    if (mu[i] === 0) continue;
    const v2 = vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i];
    e += mu[i] * (0.375 * v2 * v2 + 1.5 * v2 * phi[i] + 0.5 * phi[i] * phi[i]);
    for (const j of sources) {
      if (j === i || (isSource[i] && j < i)) continue;
      const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i];
      const ir = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const vv = vx[i] * vx[j] + vy[i] * vy[j] + vz[i] * vz[j];
      const ni = (dx * vx[i] + dy * vy[i] + dz * vz[i]) * ir;
      const nj = (dx * vx[j] + dy * vy[j] + dz * vz[j]) * ir;
      e -= 0.5 * mu[i] * mu[j] * ir * (7 * vv + ni * nj);
    }
  }
  return e / C2;
}

/** Смещение перицентра за один оборот, рад. */
export const periapsisAdvancePerOrbit = (mu: number, a: number, e: number): number => (6 * Math.PI * mu) / (C2 * a * (1 - e * e));

/** Смещение перицентра, угловых секунд за юлианское столетие. */
export function periapsisAdvancePerCentury(mu: number, a: number, e: number): number {
  const period = TWO_PI * Math.sqrt((a * a * a) / mu);
  return periapsisAdvancePerOrbit(mu, a, e) * (JULIAN_CENTURY_S / period) * RAD_TO_ARCSEC;
}

/**
 * Скорость хода собственных часов относительно координатного времени (dτ/dt)
 * при потенциале potential = Σμ/r (км²/с²) и скорости speed (км/с).
 */
export function properTimeRate(potential: number, speed: number): number {
  return Math.sqrt(Math.max(0, 1 - (2 * potential) / C2 - (speed * speed) / C2));
}

/** Гравитационное красное смещение z света, ушедшего с радиуса r в бесконечность. */
export function gravitationalRedshift(mu: number, r: number): number {
  return 1 / Math.sqrt(1 - (2 * mu) / (r * C2)) - 1;
}

/** Угол отклонения луча света с прицельным расстоянием b, рад. */
export const lightDeflection = (mu: number, b: number): number => (4 * mu) / (C2 * b);

/** Релятивистский множитель Доплера для источника, удаляющегося со скоростью v (км/с). */
export function dopplerFactor(radialVelocity: number, speed: number): number {
  return Math.sqrt(1 - (speed * speed) / C2) / (1 + radialVelocity / C_LIGHT);
}
