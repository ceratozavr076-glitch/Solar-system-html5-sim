/**
 * Вычислительное ядро планетной системы: плотный цикл «сдвиг — толчок» на упакованных массивах.
 * Используется, когда в системе нет осколков и торможения в атмосфере — то есть почти всегда,
 * поэтому именно этот код определяет скорость расчёта на столетия вперёд.
 */
import type { StateArrays } from './Relativity';
import type { FieldSource } from './types';

const CAPACITY = 64;

export class ClusterKernel {
  private readonly m = new Float64Array(CAPACITY);
  private readonly r = new Float64Array(CAPACITY * 3);
  private readonly v = new Float64Array(CAPACITY * 3);
  /** Индекс тела, полюс и коэффициенты JₙRⁿ: [i, kx, ky, kz, c₂, c₃, c₄, c₆]. */
  private readonly zonal = new Float64Array(CAPACITY * 8);

  static fits(bodies: number): boolean { return bodies <= CAPACITY; }

  /** n шагов композиции (a, b) длиной h для тел members; elapsed — время от начала внешнего шага. */
  evolve(
    s: StateArrays, members: readonly number[], fields: readonly FieldSource[],
    a: readonly number[], b: readonly number[], h: number, n: number, elapsed: number,
  ): void {
    const { m, r, v, zonal } = this;
    const count = members.length;
    for (let k = 0; k < count; k++) {
      const i = members[k];
      m[k] = s.mu[i];
      r[k * 3] = s.x[i]; r[k * 3 + 1] = s.y[i]; r[k * 3 + 2] = s.z[i];
      v[k * 3] = s.vx[i]; v[k * 3 + 1] = s.vy[i]; v[k * 3 + 2] = s.vz[i];
    }
    for (let q = 0; q < fields.length; q++) {
      const { body, field, pole } = fields[q];
      const R2 = field.refRadius * field.refRadius;
      zonal.set([
        members.indexOf(body), pole.x, pole.y, pole.z,
        (field.j2 ?? 0) * R2, (field.j3 ?? 0) * R2 * field.refRadius, (field.j4 ?? 0) * R2 * R2, (field.j6 ?? 0) * R2 * R2 * R2,
      ], q * 8);
    }
    const sectorial = fields.filter((f) => f.sectorial);
    let time = elapsed;
    const last = b.length;
    const size = count * 3;
    let dt = a[0] * h;
    time += dt;
    for (let k = 0; k < size; k++) r[k] += v[k] * dt;
    for (let step = 0; step < n; step++) {
      for (let stage = 0; stage < last; stage++) {
        this.kick(count, b[stage] * h);
        if (fields.length > 0) this.kickZonal(count, fields.length, b[stage] * h);
        for (let q = 0; q < sectorial.length; q++) this.kickSectorial(count, members.indexOf(sectorial[q].body), sectorial[q], time, b[stage] * h);
        dt = (stage === last - 1 && step < n - 1 ? a[last] + a[0] : a[stage + 1]) * h;
        time += dt;
        for (let k = 0; k < size; k++) r[k] += v[k] * dt;
      }
    }
    for (let k = 0; k < count; k++) {
      const i = members[k];
      s.x[i] = r[k * 3]; s.y[i] = r[k * 3 + 1]; s.z[i] = r[k * 3 + 2];
      s.vx[i] = v[k * 3]; s.vy[i] = v[k * 3 + 1]; s.vz[i] = v[k * 3 + 2];
    }
  }

  private kick(count: number, dt: number): void {
    const { m, r, v } = this;
    for (let i = 0; i < count - 1; i++) {
      const o = i * 3;
      const x = r[o]; const y = r[o + 1]; const z = r[o + 2];
      const mi = m[i] * dt;
      let sx = 0; let sy = 0; let sz = 0;
      for (let j = i + 1, p = o + 3; j < count; j++, p += 3) {
        const dx = r[p] - x; const dy = r[p + 1] - y; const dz = r[p + 2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const k = 1 / (d2 * Math.sqrt(d2));
        const kj = k * m[j]; const ki = k * mi;
        sx += kj * dx; sy += kj * dy; sz += kj * dz;
        v[p] -= ki * dx; v[p + 1] -= ki * dy; v[p + 2] -= ki * dz;
      }
      v[o] += sx * dt; v[o + 1] += sy * dt; v[o + 2] += sz * dt;
    }
  }

  private kickZonal(count: number, fields: number, dt: number): void {
    const { m, r, v, zonal } = this;
    for (let q = 0; q < fields; q++) {
      const f = q * 8;
      const p = zonal[f];
      const kx = zonal[f + 1]; const ky = zonal[f + 2]; const kz = zonal[f + 3];
      const c2 = zonal[f + 4]; const c3 = zonal[f + 5]; const c4 = zonal[f + 6]; const c6 = zonal[f + 7];
      const po = p * 3;
      const px = r[po]; const py = r[po + 1]; const pz = r[po + 2];
      const mp = m[p] * dt;
      let bx = 0; let by = 0; let bz = 0;
      for (let i = 0; i < count; i++) {
        if (i === p) continue;
        const o = i * 3;
        const dx = r[o] - px; const dy = r[o + 1] - py; const dz = r[o + 2] - pz;
        const ir2 = 1 / (dx * dx + dy * dy + dz * dz);
        const ir = Math.sqrt(ir2);
        const c = (dx * kx + dy * ky + dz * kz) * ir;
        const s2 = c * c;
        const w2 = c2 * ir2;
        let radial = w2 * (7.5 * s2 - 1.5);
        let axial = -3 * w2 * c;
        if (c3 !== 0) { const w = c3 * ir2 * ir; radial += w * (17.5 * s2 - 7.5) * c; axial -= w * (7.5 * s2 - 1.5); }
        if (c4 !== 0) { const w = c4 * ir2 * ir2; radial += w * ((39.375 * s2 - 26.25) * s2 + 1.875); axial -= w * (17.5 * s2 - 7.5) * c; }
        if (c6 !== 0) {
          const w = c6 * ir2 * ir2 * ir2;
          radial += w * (((187.6875 * s2 - 216.5625) * s2 + 59.0625) * s2 - 2.1875);
          axial -= w * ((86.625 * s2 - 78.75) * s2 + 13.125) * c;
        }
        const k = ir2 * ir * radial;
        const l = ir2 * axial;
        const ux = k * dx + l * kx; const uy = k * dy + l * ky; const uz = k * dz + l * kz;
        v[o] += mp * ux; v[o + 1] += mp * uy; v[o + 2] += mp * uz;
        bx += m[i] * ux; by += m[i] * uy; bz += m[i] * uz;
      }
      v[po] -= bx * dt; v[po + 1] -= by * dt; v[po + 2] -= bz * dt;
    }
  }

  /** Притяжение трёхосного тела: гармоники C₂₂ и S₂₂ в осях, вращающихся вместе с планетой. */
  private kickSectorial(count: number, p: number, source: FieldSource, time: number, dt: number): void {
    const { m, r, v } = this;
    const { e1, e2, rate } = source.sectorial!;
    const { pole: k, field } = source;
    const R2 = field.refRadius * field.refRadius;
    const c22 = (field.c22 ?? 0) * R2; const s22 = (field.s22 ?? 0) * R2;
    const ca = Math.cos(rate * time); const sa = Math.sin(rate * time);
    const ax = ca * e1.x + sa * e2.x; const ay = ca * e1.y + sa * e2.y; const az = ca * e1.z + sa * e2.z;
    const bx = ca * e2.x - sa * e1.x; const by = ca * e2.y - sa * e1.y; const bz = ca * e2.z - sa * e1.z;
    const o = p * 3;
    for (let i = 0; i < count; i++) {
      if (i === p) continue;
      const q = i * 3;
      const dx = r[q] - r[o]; const dy = r[q + 1] - r[o + 1]; const dz = r[q + 2] - r[o + 2];
      const x = dx * ax + dy * ay + dz * az; const y = dx * bx + dy * by + dz * bz; const z = dx * k.x + dy * k.y + dz * k.z;
      const ir2 = 1 / (x * x + y * y + z * z);
      const ir5 = ir2 * ir2 * Math.sqrt(ir2);
      const u = 3 * c22 * (x * x - y * y) + 6 * s22 * x * y;
      const w = m[p] * dt * ir5;
      const fx = w * (6 * (c22 * x + s22 * y) - 5 * u * ir2 * x);
      const fy = w * (6 * (s22 * x - c22 * y) - 5 * u * ir2 * y);
      const fz = -5 * w * u * ir2 * z;
      const gx = fx * ax + fy * bx + fz * k.x; const gy = fx * ay + fy * by + fz * k.y; const gz = fx * az + fy * bz + fz * k.z;
      const back = m[i] / m[p];
      v[q] += gx; v[q + 1] += gy; v[q + 2] += gz;
      v[o] -= gx * back; v[o + 1] -= gy * back; v[o + 2] -= gz * back;
    }
  }
}
