/**
 * Модель сил и разбиение гамильтониана по характерным временам.
 *
 *  Планетная система (kickCluster): взаимное притяжение планеты и спутников, гармоники J₂–J₆,
 *    торможение в атмосфере — быстрые силы со своим малым шагом.
 *  Возмущения (kickPerturbations): притяжение между планетными системами, солнечные приливы на спутниках,
 *    сжатие Солнца, постньютоновские поправки, самогравитация осколков (Барнс — Хат),
 *    приливное трение, давление света и солнечный ветер.
 */
import {
  AU_KM, BARNES_HUT_THETA, BARNES_HUT_THRESHOLD, CLUSTER_HYSTERESIS, CLUSTER_TIMESCALE_S, C_LIGHT, IMPLICIT_ITERATIONS,
  MAX_BODIES, POLE_UPDATE_INTERVAL_S, RELATIVISTIC_SOURCE_GM, SOLAR_RADIATION_PRESSURE, SOLAR_WIND_DRAG_FRACTION,
} from '../constants';
import type { Vec3 } from '../utils/math';
import { atmosphericDensity, DENSITY_PROFILES, type DensityProfile } from './Atmospheres';
import type { BodySystem } from './BodySystem';
import { BarnesHutTree } from './Octree';
import { addPostNewtonian, postNewtonianEnergy } from './Relativity';
import { bodyAngularVelocity, bodyMatrix, bodyPole } from './Rotation';
import type { FieldSource, PhysicsConfig, SectorialField, ZonalField } from './types';

/** Коэффициент аэродинамического сопротивления тела неправильной формы. */
const DRAG_COEFFICIENT = 2.0;
/** Наибольший относительный прирост скорости на отрицательном подшаге (защита от неустойчивости). */
const MIN_DRAG_RATE = -0.5;
const M_PER_KM = 1000;

/** Группа тел, обращающихся друг около друга с собственным малым шагом. */
export interface Cluster {
  /** Индексы тел: сначала массивные, затем лёгкие. */
  massive: number[];
  light: number[];
  /** Самое массивное тело группы. */
  dominant: number;
  /** Кратчайшее характерное время √(r³/μ) в группе, с. */
  timescale: number;
  /** Тела группы с несферическим полем. */
  fields: FieldSource[];
  /** Пары «тело — планета с атмосферой», проверяемые на торможение. */
  drag: { body: number; planet: number; profile: DensityProfile; omega: Vec3 }[];
}

/** Импульс приливного момента и угловая скорость орбиты тела, поднимающего прилив. */
export interface TidalImpulse { torque: Vec3; orbital: Vec3 }

/** Лёгкие тела не взаимодействуют между собой напрямую — только через октодерево. */
const isLight = (kind: string, mu: number): boolean => kind === 'fragment' || kind === 'comet' || kind === 'spacecraft' || mu === 0;

export class ForceModel {
  /** Индекс центрального тела (−1, если доминирующего тела нет). */
  central = -1;
  clusters: Cluster[] = [];
  /** Кратчайшее характерное время обращения вокруг центрального тела, с. */
  centralTimescale = Infinity;
  /** Работа неконсервативных сил (в единицах μ·км²/с²). */
  work = 0;
  /** Столкновения осколков, найденные внутри быстрого цикла: [осколок, тело]. */
  readonly absorbed: [number, number][] = [];
  readonly dead = new Uint8Array(MAX_BODIES);

  private massive: number[] = [];
  private light: number[] = [];
  private lightMassive = new Int32Array(MAX_BODIES);
  private relativistic: number[] = [];
  private tidal: number[] = [];
  private radiative: number[] = [];
  private clusterOf = new Int32Array(MAX_BODIES).fill(-1);
  private previousCluster = new Map<string, number>();
  private membership: (Cluster | null)[] = [];
  private poles = new Map<number, Vec3>();
  private omegas = new Map<number, Vec3>();
  private poleEpoch = NaN;
  private poleRevision = -1;

  private readonly ax = new Float64Array(MAX_BODIES);
  private readonly ay = new Float64Array(MAX_BODIES);
  private readonly az = new Float64Array(MAX_BODIES);
  private readonly px = new Float64Array(MAX_BODIES);
  private readonly py = new Float64Array(MAX_BODIES);
  private readonly pz = new Float64Array(MAX_BODIES);
  private readonly gx = new Float64Array(MAX_BODIES);
  private readonly gy = new Float64Array(MAX_BODIES);
  private readonly gz = new Float64Array(MAX_BODIES);
  private readonly phi = new Float64Array(MAX_BODIES);
  private readonly v0 = new Float64Array(MAX_BODIES * 3);
  private readonly probe = new Float64Array(4);
  private readonly tree = new BarnesHutTree(BARNES_HUT_THETA);
  private topologyRevision = -1;
  /** Накопленный импульс приливного момента сил на тело, в единицах μ·км²/с. */
  readonly tidalTorque = new Map<number, TidalImpulse>();

  constructor(private readonly s: BodySystem, public config: PhysicsConfig) {}

  /** Направление полюса тела для расчёта сжатия. */
  poleOf(i: number): Vec3 { return this.poles.get(i) ?? { x: 0, y: 0, z: 1 }; }

  /** Обновление списков тел, полюсов и планетных систем перед внешним шагом. */
  prepare(time: number): void {
    const { s } = this;
    if (this.topologyRevision !== s.revision) this.classify();
    this.updatePoles(time);
    this.buildClusters(time);
    this.topologyRevision = s.revision;
  }

  private classify(): void {
    const { s } = this;
    const n = s.count;
    this.massive = []; this.light = []; this.relativistic = []; this.tidal = []; this.radiative = [];
    let heaviest = -1; let total = 0;
    for (let i = 0; i < n; i++) {
      const spec = s.specs[i];
      total += s.mu[i];
      if (heaviest < 0 || s.mu[i] > s.mu[heaviest]) heaviest = i;
      if (isLight(spec.kind, s.mu[i])) this.light.push(i); else this.massive.push(i);
      if (s.mu[i] > RELATIVISTIC_SOURCE_GM) this.relativistic.push(i);
      if (spec.tide && spec.tide.lag > 0) this.tidal.push(i);
      if (spec.areaToMass) this.radiative.push(i);
    }
    // Центральным телом служит только звезда: система планеты со спутниками считается группой с малым шагом.
    const dominant = heaviest >= 0 && s.mu[heaviest] > total / 2 && n > 1 && s.specs[heaviest].kind === 'star';
    this.central = dominant ? heaviest : -1;
    this.poleRevision = -1;
  }

  /** Есть ли в системе осколки: им нужны частые фиксации состояния. */
  get hasFragments(): boolean { return this.light.some((l) => this.s.specs[l].kind === 'fragment'); }

  private updatePoles(time: number): void {
    const epoch = Math.floor(time / POLE_UPDATE_INTERVAL_S);
    if (epoch === this.poleEpoch && this.poleRevision === this.s.revision) return;
    this.poleEpoch = epoch;
    this.poleRevision = this.s.revision;
    this.poles.clear();
    this.omegas.clear();
    const t = (epoch + 0.5) * POLE_UPDATE_INTERVAL_S;
    this.s.specs.forEach((spec, i) => {
      const drags = this.config.drag && DENSITY_PROFILES[spec.appearance ?? spec.id] !== undefined;
      if (spec.zonal) this.poles.set(i, bodyPole(spec.id, t, spec.spin));
      if (spec.tide || drags) this.omegas.set(i, bodyAngularVelocity(spec.id, t, spec.spin));
    });
  }

  /** Планетная система, в которую входит тело, если она есть. */
  groupOf(i: number): Cluster | undefined { return this.membership[i] ?? undefined; }

  private sectorialOf(i: number, field: ZonalField, time: number): SectorialField | null {
    if (!field.c22 && !field.s22) return null;
    const spec = this.s.specs[i];
    const m = bodyMatrix(spec.id, time, spec.spin);
    const w = bodyAngularVelocity(spec.id, time, spec.spin);
    return {
      e1: { x: m[0], y: m[3], z: m[6] }, e2: { x: m[1], y: m[4], z: m[7] },
      rate: w.x * m[2] + w.y * m[5] + w.z * m[8],
    };
  }

  /** Разбиение на планетные системы по характерному времени пары. */
  private buildClusters(time: number): void {
    const { s } = this;
    const { x, y, z, mu } = s;
    const parent = this.clusterOf;
    const m = this.massive;
    const c = this.central;
    for (let i = 0; i < s.count; i++) parent[i] = i;
    const find = (i: number): number => { let r = i; while (parent[r] !== r) r = parent[r]; while (parent[i] !== r) { const p = parent[i]; parent[i] = r; i = p; } return r; };
    const near = CLUSTER_TIMESCALE_S * CLUSTER_TIMESCALE_S;
    const far = near * CLUSTER_HYSTERESIS * CLUSTER_HYSTERESIS;
    const tie = (i: number, j: number): number => {
      const dx = x[i] - x[j]; const dy = y[i] - y[j]; const dz = z[i] - z[j];
      const r2 = dx * dx + dy * dy + dz * dz;
      return (r2 * Math.sqrt(r2)) / (mu[i] + mu[j]);
    };
    const linked = (i: number, j: number, t2: number): boolean => {
      if (t2 < near) return true;
      if (t2 > far) return false;
      const a = this.previousCluster.get(s.specs[i].id);
      return a !== undefined && a === this.previousCluster.get(s.specs[j].id);
    };
    const time2 = new Map<number, number>();
    const note = (root: number, t2: number): void => { time2.set(root, Math.min(time2.get(root) ?? Infinity, t2)); };
    const pairs: [number, number][] = [];
    for (let a = 0; a < m.length; a++) {
      const i = m[a];
      if (i === c) continue;
      for (let b = a + 1; b < m.length; b++) {
        const j = m[b];
        if (j === c) continue;
        const t2 = tie(i, j);
        if (linked(i, j, t2)) { parent[find(i)] = find(j); pairs.push([i, t2]); }
      }
    }
    for (const l of this.light) {
      let best = Infinity; let host = -1;
      for (const j of m) { if (j === c) continue; const t2 = tie(l, j); if (t2 < best) { best = t2; host = j; } }
      if (host >= 0 && linked(l, host, best)) {
        parent[l] = find(host);
        const spec = s.specs[l];
        // Осколки проходят любые высоты: шаг выбирается по орбите у поверхности.
        const surface = spec.kind === 'fragment' ? s.radius[host] ** 3 / mu[host] : best;
        pairs.push([l, surface]);
      }
    }
    for (const [i, t2] of pairs) note(find(i), t2);
    const groups = new Map<number, Cluster>();
    this.membership = new Array<Cluster | null>(s.count).fill(null);
    this.previousCluster.clear();
    for (let i = 0; i < s.count; i++) {
      const root = i === c ? -1 : find(i);
      parent[i] = root;
      if (root < 0) continue;
      this.previousCluster.set(s.specs[i].id, root);
      if (!time2.has(root)) { parent[i] = -2 - i; continue; }
      let g = groups.get(root);
      if (!g) { g = { massive: [], light: [], dominant: i, timescale: Math.sqrt(time2.get(root)!), fields: [], drag: [] }; groups.set(root, g); }
      (isLight(s.specs[i].kind, mu[i]) ? g.light : g.massive).push(i);
      if (mu[i] > mu[g.dominant]) g.dominant = i;
      this.membership[i] = g;
      const field = s.specs[i].zonal;
      if (this.config.oblateness && field) g.fields.push({ body: i, field, pole: this.poleOf(i), sectorial: this.sectorialOf(i, field, time) });
    }
    this.clusters = [...groups.values()];
    if (this.config.drag) for (const g of this.clusters) this.findDragPairs(g);
    this.centralTimescale = Infinity;
    if (c >= 0) for (let i = 0; i < s.count; i++) if (i !== c) this.centralTimescale = Math.min(this.centralTimescale, Math.sqrt(tie(i, c)));
  }

  private findDragPairs(g: Cluster): void {
    const { s } = this;
    for (const p of g.massive) {
      const spec = s.specs[p];
      const profile = DENSITY_PROFILES[spec.appearance ?? spec.id];
      if (!profile) continue;
      const reach = s.radius[p] + profile.top;
      const omega = this.omegas.get(p) ?? { x: 0, y: 0, z: 0 };
      for (const list of [g.light, g.massive]) {
        for (const b of list) {
          if (b === p || !s.specs[b].areaToMass) continue;
          const d = Math.hypot(s.x[b] - s.x[p], s.y[b] - s.y[p], s.z[b] - s.z[p]);
          const speed = Math.hypot(s.vx[b] - s.vx[p], s.vy[b] - s.vy[p], s.vz[b] - s.vz[p]);
          if (s.specs[b].kind === 'fragment' ? d < reach * 4 : d - speed * g.timescale < reach) g.drag.push({ body: b, planet: p, profile, omega });
        }
      }
    }
  }

  // ─── Силы внутри планетной системы ────────────────────────────────────────
  kickCluster(g: Cluster, dt: number): void {
    const { x, y, z, vx, vy, vz, mu, radius } = this.s;
    const m = g.massive;
    const nm = m.length;
    for (let a = 0; a < nm; a++) {
      const i = m[a];
      const xi = x[i]; const yi = y[i]; const zi = z[i]; const mi = mu[i];
      let sx = 0; let sy = 0; let sz = 0;
      for (let b = a + 1; b < nm; b++) {
        const j = m[b];
        const dx = x[j] - xi; const dy = y[j] - yi; const dz = z[j] - zi;
        const r2 = dx * dx + dy * dy + dz * dz;
        const k = dt / (r2 * Math.sqrt(r2));
        const kj = k * mu[j]; const ki = k * mi;
        sx += kj * dx; sy += kj * dy; sz += kj * dz;
        vx[j] -= ki * dx; vy[j] -= ki * dy; vz[j] -= ki * dz;
      }
      vx[i] += sx; vy[i] += sy; vz[i] += sz;
    }
    for (let a = 0; a < g.light.length; a++) {
      const l = g.light[a];
      if (this.dead[l]) continue;
      const xl = x[l]; const yl = y[l]; const zl = z[l]; const ml = mu[l];
      let sx = 0; let sy = 0; let sz = 0;
      let hit = -1;
      for (let b = 0; b < nm; b++) {
        const j = m[b];
        const dx = x[j] - xl; const dy = y[j] - yl; const dz = z[j] - zl;
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 < radius[j] * radius[j]) { hit = j; break; }
        const k = dt / (r2 * Math.sqrt(r2));
        const kj = k * mu[j]; const kl = k * ml;
        sx += kj * dx; sy += kj * dy; sz += kj * dz;
        vx[j] -= kl * dx; vy[j] -= kl * dy; vz[j] -= kl * dz;
      }
      if (hit >= 0 && this.s.specs[l].kind === 'fragment') { this.absorb(l, hit); continue; }
      vx[l] += sx; vy[l] += sy; vz[l] += sz;
    }
    for (const f of g.fields) this.kickZonal(f.body, f.field, f.pole, g, dt);
    if (g.drag.length > 0) this.kickDrag(g, dt);
  }

  /** Осколки на околосолнечных орбитах, попавшие в центральное тело. */
  absorbByCentral(): void {
    const c = this.central;
    if (c < 0) return;
    const { x, y, z, radius, specs } = this.s;
    for (const l of this.light) {
      if (this.dead[l] || specs[l].kind !== 'fragment') continue;
      if ((x[l] - x[c]) ** 2 + (y[l] - y[c]) ** 2 + (z[l] - z[c]) ** 2 < radius[c] ** 2) this.absorb(l, c);
    }
  }

  /** Слияние осколка с телом: сохраняются масса, импульс и центр масс. */
  private absorb(l: number, p: number): void {
    const { x, y, z, vx, vy, vz, mu } = this.s;
    const total = mu[p] + mu[l];
    const wl = mu[l] / total;
    x[p] += (x[l] - x[p]) * wl; y[p] += (y[l] - y[p]) * wl; z[p] += (z[l] - z[p]) * wl;
    vx[p] += (vx[l] - vx[p]) * wl; vy[p] += (vy[l] - vy[p]) * wl; vz[p] += (vz[l] - vz[p]) * wl;
    mu[p] = total;
    mu[l] = 0;
    this.dead[l] = 1;
    this.absorbed.push([l, p]);
  }

  private kickZonal(p: number, f: ZonalField, pole: Vec3, g: Cluster, dt: number): void {
    for (let a = 0; a < g.massive.length; a++) if (g.massive[a] !== p) this.kickZonalPair(p, g.massive[a], f, pole, dt);
    for (let a = 0; a < g.light.length; a++) if (!this.dead[g.light[a]]) this.kickZonalPair(p, g.light[a], f, pole, dt);
  }

  private kickZonalPair(p: number, i: number, f: ZonalField, k: Vec3, dt: number): void {
    const { x, y, z, vx, vy, vz, mu } = this.s;
    const dx = x[i] - x[p]; const dy = y[i] - y[p]; const dz = z[i] - z[p];
    const ir2 = 1 / (dx * dx + dy * dy + dz * dz);
    const ir = Math.sqrt(ir2);
    const c = (dx * k.x + dy * k.y + dz * k.z) * ir;
    const c2 = c * c;
    const q = f.refRadius * ir;
    const q2 = q * q;
    // Коэффициенты при r̂ (P′ₙ₊₁) и при оси вращения (−P′ₙ).
    let radial = 0; let axial = 0;
    if (f.j2) { const w = f.j2 * q2; radial += w * (7.5 * c2 - 1.5); axial -= w * 3 * c; }
    if (f.j3) { const w = f.j3 * q2 * q; radial += w * (17.5 * c2 - 7.5) * c; axial -= w * (7.5 * c2 - 1.5); }
    if (f.j4) { const w = f.j4 * q2 * q2; radial += w * ((39.375 * c2 - 26.25) * c2 + 1.875); axial -= w * (17.5 * c2 - 7.5) * c; }
    if (f.j6) {
      const w = f.j6 * q2 * q2 * q2;
      radial += w * (((187.6875 * c2 - 216.5625) * c2 + 59.0625) * c2 - 2.1875);
      axial -= w * ((86.625 * c2 - 78.75) * c2 + 13.125) * c;
    }
    const s = mu[p] * ir2 * dt;
    const ux = s * (radial * dx * ir + axial * k.x);
    const uy = s * (radial * dy * ir + axial * k.y);
    const uz = s * (radial * dz * ir + axial * k.z);
    vx[i] += ux; vy[i] += uy; vz[i] += uz;
    const back = mu[i] / mu[p];
    vx[p] -= ux * back; vy[p] -= uy * back; vz[p] -= uz * back;
  }

  /**
   * Квадратичное торможение; неявная схема устойчива при любой плотности. На отрицательных подшагах
   * составной схемы и при обратном ходе времени скорость восстанавливается, поэтому суммарное
   * торможение соответствует прошедшему времени.
   */
  private kickDrag(g: Cluster, dt: number): void {
    const { x, y, z, vx, vy, vz, mu, radius } = this.s;
    for (const { body: b, planet: p, profile, omega } of g.drag) {
      if (this.dead[b]) continue;
      const dx = x[b] - x[p]; const dy = y[b] - y[p]; const dz = z[b] - z[p];
      const altitude = Math.hypot(dx, dy, dz) - radius[p];
      if (altitude > profile.top) continue;
      const density = atmosphericDensity(profile, altitude);
      const wx = vx[b] - vx[p] - (omega.y * dz - omega.z * dy);
      const wy = vy[b] - vy[p] - (omega.z * dx - omega.x * dz);
      const wz = vz[b] - vz[p] - (omega.x * dy - omega.y * dx);
      const speed = Math.hypot(wx, wy, wz) * M_PER_KM;
      const rate = Math.max(MIN_DRAG_RATE, 0.5 * density * DRAG_COEFFICIENT * this.s.specs[b].areaToMass! * speed * dt);
      const f = 1 / (1 + rate) - 1;
      this.work += mu[b] * f * (wx * (vx[b] + 0.5 * f * wx) + wy * (vy[b] + 0.5 * f * wy) + wz * (vz[b] + 0.5 * f * wz));
      vx[b] += f * wx; vy[b] += f * wy; vz[b] += f * wz;
      const back = mu[b] / mu[p];
      vx[p] -= f * wx * back; vy[p] -= f * wy * back; vz[p] -= f * wz * back;
    }
  }

  // ─── Центральное тело ─────────────────────────────────────────────────────
  /** Все силы сразу: для схемы с общим шагом. */
  kickEverything(dt: number): void {
    for (const g of this.clusters) this.kickCluster(g, dt);
    this.kickCentral(dt);
    this.kickSlow(dt);
  }

  /** Возмущения кеплерова движения для схемы Уиздома — Холмана (гелиоцентрические положения). */
  kickPerturbations(dt: number): void {
    if (this.central >= 0) {
      for (const g of this.clusters) this.kickSolarTide(g, dt);
      this.kickCentralExtras(dt);
    }
    this.kickSlow(dt);
  }

  /** Разность притяжения Солнца на каждом теле системы и на её центре масс. */
  private kickSolarTide(g: Cluster, dt: number): void {
    const { x, y, z, vx, vy, vz, mu } = this.s;
    let m = 0; let cx = 0; let cy = 0; let cz = 0;
    for (const i of g.massive) { m += mu[i]; cx += mu[i] * x[i]; cy += mu[i] * y[i]; cz += mu[i] * z[i]; }
    for (const i of g.light) { m += mu[i]; cx += mu[i] * x[i]; cy += mu[i] * y[i]; cz += mu[i] * z[i]; }
    cx /= m; cy /= m; cz /= m;
    const r2 = cx * cx + cy * cy + cz * cz;
    const mc = mu[this.central] * dt;
    const kc = mc / (r2 * Math.sqrt(r2));
    for (const list of [g.massive, g.light]) {
      for (let a = 0; a < list.length; a++) {
        const i = list[a];
        const d2 = x[i] * x[i] + y[i] * y[i] + z[i] * z[i];
        const k = mc / (d2 * Math.sqrt(d2));
        vx[i] += kc * cx - k * x[i]; vy[i] += kc * cy - k * y[i]; vz[i] += kc * cz - k * z[i];
      }
    }
  }

  private kickCentralExtras(dt: number): void {
    const c = this.central;
    const zonal = this.s.specs[c].zonal;
    if (zonal && this.config.oblateness) {
      const pole = this.poleOf(c);
      for (let i = 0; i < this.s.count; i++) if (i !== c) this.kickZonalPair(c, i, zonal, pole, dt);
    }
    if (this.config.radiation) this.kickRadiation(dt);
  }

  private kickCentral(dt: number): void {
    const c = this.central;
    if (c < 0) return;
    const { s } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    const n = s.count;
    const cx = x[c]; const cy = y[c]; const cz = z[c]; const mc = mu[c];
    let sx = 0; let sy = 0; let sz = 0;
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const dx = cx - x[i]; const dy = cy - y[i]; const dz = cz - z[i];
      const r2 = dx * dx + dy * dy + dz * dz;
      const k = dt / (r2 * Math.sqrt(r2));
      const kc = k * mc; const ki = k * mu[i];
      vx[i] += kc * dx; vy[i] += kc * dy; vz[i] += kc * dz;
      sx -= ki * dx; sy -= ki * dy; sz -= ki * dz;
    }
    vx[c] += sx; vy[c] += sy; vz[c] += sz;
    this.kickCentralExtras(dt);
  }

  /** Давление света, эффект Пойнтинга — Робертсона и торможение солнечным ветром. */
  private kickRadiation(dt: number): void {
    const { x, y, z, vx, vy, vz, mu } = this.s;
    const c = this.central;
    for (const i of this.radiative) {
      if (this.dead[i] || i === c) continue;
      const dx = x[i] - x[c]; const dy = y[i] - y[c]; const dz = z[i] - z[c];
      const r = Math.hypot(dx, dy, dz);
      const ux = vx[i] - vx[c]; const uy = vy[i] - vy[c]; const uz = vz[i] - vz[c];
      const a = (SOLAR_RADIATION_PRESSURE * this.s.specs[i].areaToMass! * (AU_KM / r) ** 2) / M_PER_KM;
      const radial = (1 - (dx * ux + dy * uy + dz * uz) / (r * C_LIGHT)) / r;
      const drag = (1 + SOLAR_WIND_DRAG_FRACTION) / C_LIGHT;
      const kx = a * dt * (radial * dx - drag * ux);
      const ky = a * dt * (radial * dy - drag * uy);
      const kz = a * dt * (radial * dz - drag * uz);
      this.work += mu[i] * (kx * (vx[i] + kx / 2) + ky * (vy[i] + ky / 2) + kz * (vz[i] + kz / 2));
      vx[i] += kx; vy[i] += ky; vz[i] += kz;
    }
  }

  // ─── Взаимные возмущения ──────────────────────────────────────────────────
  private kickSlow(dt: number): void {
    const { s, ax, ay, az } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    const n = s.count;
    ax.fill(0, 0, n); ay.fill(0, 0, n); az.fill(0, 0, n);
    const m = this.massive;
    const c = this.central;
    const cluster = this.clusterOf;
    for (let a = 0; a < m.length; a++) {
      const i = m[a];
      if (i === c) continue;
      const ci = cluster[i];
      const xi = x[i]; const yi = y[i]; const zi = z[i]; const mi = mu[i];
      let sx = 0; let sy = 0; let sz = 0;
      for (let b = a + 1; b < m.length; b++) {
        const j = m[b];
        if (j === c || cluster[j] === ci) continue;
        const dx = x[j] - xi; const dy = y[j] - yi; const dz = z[j] - zi;
        const r2 = dx * dx + dy * dy + dz * dz;
        const k = 1 / (r2 * Math.sqrt(r2));
        const kj = k * mu[j]; const ki = k * mi;
        sx += kj * dx; sy += kj * dy; sz += kj * dz;
        ax[j] -= ki * dx; ay[j] -= ki * dy; az[j] -= ki * dz;
      }
      ax[i] += sx; ay[i] += sy; az[i] += sz;
    }
    for (const l of this.light) {
      if (this.dead[l]) continue;
      const cl = cluster[l];
      const ml = mu[l];
      for (let b = 0; b < m.length; b++) {
        const j = m[b];
        if (j === c || cluster[j] === cl) continue;
        const dx = x[j] - x[l]; const dy = y[j] - y[l]; const dz = z[j] - z[l];
        const r2 = dx * dx + dy * dy + dz * dz;
        const k = 1 / (r2 * Math.sqrt(r2));
        ax[l] += k * mu[j] * dx; ay[l] += k * mu[j] * dy; az[l] += k * mu[j] * dz;
        ax[j] -= k * ml * dx; ay[j] -= k * ml * dy; az[j] -= k * ml * dz;
      }
    }
    this.selfGravityOfLight();
    if (!this.config.relativity || this.relativistic.length === 0) {
      for (let i = 0; i < n; i++) { vx[i] += ax[i] * dt; vy[i] += ay[i] * dt; vz[i] += az[i] * dt; }
    } else this.kickRelativistic(dt);
    if (this.config.tides) this.kickTides(dt);
  }

  /** Самогравитация лёгких тел: прямое суммирование или октодерево Барнса — Хата. */
  private selfGravityOfLight(): void {
    const { s, ax, ay, az } = this;
    const { x, y, z, mu } = s;
    let n = 0;
    for (const l of this.light) if (mu[l] > 0 && !this.dead[l]) this.lightMassive[n++] = l;
    if (n < 2) return;
    if (n < BARNES_HUT_THRESHOLD) {
      for (let a = 0; a < n; a++) {
        const i = this.lightMassive[a];
        for (let b = a + 1; b < n; b++) {
          const j = this.lightMassive[b];
          const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i];
          const soft = s.radius[i] + s.radius[j];
          const r2 = dx * dx + dy * dy + dz * dz + soft * soft;
          const k = 1 / (r2 * Math.sqrt(r2));
          ax[i] += k * mu[j] * dx; ay[i] += k * mu[j] * dy; az[i] += k * mu[j] * dz;
          ax[j] -= k * mu[i] * dx; ay[j] -= k * mu[i] * dy; az[j] -= k * mu[i] * dz;
        }
      }
      return;
    }
    this.tree.build(this.lightMassive, n, x, y, z, mu);
    let mx = 0; let my = 0; let mz = 0; let total = 0;
    for (let a = 0; a < n; a++) {
      const i = this.lightMassive[a];
      this.probe.fill(0);
      this.tree.accelerate(x[i], y[i], z[i], i, x, y, z, mu, this.probe);
      this.px[i] = this.probe[0]; this.py[i] = this.probe[1]; this.pz[i] = this.probe[2];
      mx += mu[i] * this.probe[0]; my += mu[i] * this.probe[1]; mz += mu[i] * this.probe[2]; total += mu[i];
    }
    // Приближённые силы не строго взаимны; средняя сила вычитается, чтобы импульс сохранялся точно.
    for (let a = 0; a < n; a++) {
      const i = this.lightMassive[a];
      ax[i] += this.px[i] - mx / total; ay[i] += this.py[i] - my / total; az[i] += this.pz[i] - mz / total;
    }
  }

  /** Потенциалы и ньютоновы ускорения источников для уравнений ЭИХ. */
  private sourceFields(): void {
    const { s, gx, gy, gz, phi } = this;
    const { x, y, z, mu } = s;
    const n = s.count;
    const src = this.relativistic;
    phi.fill(0, 0, n);
    for (const j of src) { gx[j] = 0; gy[j] = 0; gz[j] = 0; }
    for (let q = 0; q < src.length; q++) {
      const j = src[q];
      let ex = 0; let ey = 0; let ez = 0;
      for (let i = 0; i < n; i++) {
        if (i === j) continue;
        const dx = x[i] - x[j]; const dy = y[i] - y[j]; const dz = z[i] - z[j];
        const ir = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
        phi[i] += mu[j] * ir;
        const k = mu[i] * ir * ir * ir;
        ex += k * dx; ey += k * dy; ez += k * dz;
      }
      gx[j] = ex; gy[j] = ey; gz[j] = ez;
    }
  }

  /** Силы 1PN зависят от скорости: неявная средняя точка сохраняет обратимость. */
  private kickRelativistic(dt: number): void {
    const { s, ax, ay, az, px, py, pz, v0 } = this;
    const { vx, vy, vz } = s;
    const n = s.count;
    this.sourceFields();
    for (let i = 0; i < n; i++) { v0[i * 3] = vx[i]; v0[i * 3 + 1] = vy[i]; v0[i * 3 + 2] = vz[i]; }
    for (let k = 0; k < IMPLICIT_ITERATIONS; k++) {
      px.fill(0, 0, n); py.fill(0, 0, n); pz.fill(0, 0, n);
      addPostNewtonian(s, n, this.relativistic, this.phi, this.gx, this.gy, this.gz, px, py, pz);
      for (let i = 0; i < n; i++) {
        vx[i] = v0[i * 3] + 0.5 * dt * (ax[i] + px[i]);
        vy[i] = v0[i * 3 + 1] + 0.5 * dt * (ay[i] + py[i]);
        vz[i] = v0[i * 3 + 2] + 0.5 * dt * (az[i] + pz[i]);
      }
    }
    for (let i = 0; i < n; i++) {
      vx[i] = 2 * vx[i] - v0[i * 3]; vy[i] = 2 * vy[i] - v0[i * 3 + 1]; vz[i] = 2 * vz[i] - v0[i * 3 + 2];
    }
  }

  /** Приливное трение с постоянным запаздыванием (Mignard 1979): обмен моментом вращения и орбиты. */
  private kickTides(dt: number): void {
    const { s } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    for (const p of this.tidal) {
      const spec = s.specs[p];
      const { k2, lag } = spec.tide!;
      const omega = this.omegas.get(p)!;
      const r5 = s.radius[p] ** 5;
      for (const i of this.massive) {
        if (i === p || i === this.central || this.clusterOf[i] !== this.clusterOf[p]) continue;
        const dx = x[i] - x[p]; const dy = y[i] - y[p]; const dz = z[i] - z[p];
        const ux = vx[i] - vx[p]; const uy = vy[i] - vy[p]; const uz = vz[i] - vz[p];
        const r2 = dx * dx + dy * dy + dz * dz;
        const rv = dx * ux + dy * uy + dz * uz;
        const k = (-3 * k2 * lag * mu[i] * r5 * dt) / r2 ** 5;
        const fx = k * (2 * dx * rv + r2 * (dy * omega.z - dz * omega.y + ux));
        const fy = k * (2 * dy * rv + r2 * (dz * omega.x - dx * omega.z + uy));
        const fz = k * (2 * dz * rv + r2 * (dx * omega.y - dy * omega.x + uz));
        const back = mu[i] / mu[p];
        this.work += mu[i] * (fx * ux + fy * uy + fz * uz);
        if (spec.spin) this.addTorque(p, mu[i], dx, dy, dz, fx, fy, fz, ux, uy, uz, r2);
        vx[i] += fx; vy[i] += fy; vz[i] += fz;
        vx[p] -= fx * back; vy[p] -= fy * back; vz[p] -= fz * back;
      }
    }
  }

  private addTorque(p: number, m: number, dx: number, dy: number, dz: number, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number, r2: number): void {
    const impulse = { x: -m * (dy * fz - dz * fy), y: -m * (dz * fx - dx * fz), z: -m * (dx * fy - dy * fx) };
    const orbital = { x: (dy * uz - dz * uy) / r2, y: (dz * ux - dx * uz) / r2, z: (dx * uy - dy * ux) / r2 };
    const stored = this.tidalTorque.get(p);
    if (!stored) { this.tidalTorque.set(p, { torque: impulse, orbital }); return; }
    const t = stored.torque;
    // Захват происходит относительно тела, создающего наибольший момент.
    if (Math.hypot(impulse.x, impulse.y, impulse.z) > Math.hypot(t.x, t.y, t.z)) stored.orbital = orbital;
    t.x += impulse.x; t.y += impulse.y; t.z += impulse.z;
  }

  /** Обновление угловой скорости тела, изменённой приливами. */
  setAngularVelocity(i: number, omega: Vec3): void { if (this.omegas.has(i)) this.omegas.set(i, omega); }

  // ─── Законы сохранения ────────────────────────────────────────────────────
  /** Полная механическая энергия системы, включая сжатие тел и поправку 1PN (в единицах μ·км²/с²). */
  energy(): number {
    const { s } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    let kinetic = 0; let potential = 0;
    for (let i = 0; i < s.count; i++) kinetic += 0.5 * mu[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
    const m = this.massive;
    for (let a = 0; a < m.length; a++) {
      const i = m[a];
      for (let b = a + 1; b < m.length; b++) {
        const j = m[b];
        potential -= (mu[i] * mu[j]) / Math.hypot(x[i] - x[j], y[i] - y[j], z[i] - z[j]);
      }
      const zonal = s.specs[i].zonal;
      if (zonal && this.config.oblateness) potential += this.zonalEnergy(i, zonal);
      for (const l of this.light) if (mu[l] > 0) potential -= (mu[i] * mu[l]) / Math.hypot(x[i] - x[l], y[i] - y[l], z[i] - z[l]);
    }
    let e = kinetic + potential;
    if (this.config.relativity && this.relativistic.length > 0) {
      this.sourceFields();
      e += postNewtonianEnergy(s, s.count, this.relativistic, this.phi);
    }
    return e;
  }

  private zonalEnergy(p: number, f: ZonalField): number {
    const { x, y, z, mu } = this.s;
    const k = this.poleOf(p);
    let e = 0;
    for (const i of this.massive) {
      if (i === p || (p !== this.central && this.clusterOf[i] !== this.clusterOf[p])) continue;
      const dx = x[i] - x[p]; const dy = y[i] - y[p]; const dz = z[i] - z[p];
      const ir = 1 / Math.hypot(dx, dy, dz);
      const c = (dx * k.x + dy * k.y + dz * k.z) * ir;
      const c2 = c * c;
      const q = f.refRadius * ir; const q2 = q * q;
      const u = (f.j2 ?? 0) * q2 * (1.5 * c2 - 0.5)
        + (f.j3 ?? 0) * q2 * q * (2.5 * c2 - 1.5) * c
        + (f.j4 ?? 0) * q2 * q2 * ((4.375 * c2 - 3.75) * c2 + 0.375)
        + (f.j6 ?? 0) * q2 * q2 * q2 * (((14.4375 * c2 - 19.6875) * c2 + 6.5625) * c2 - 0.3125);
      e += mu[i] * mu[p] * ir * u;
    }
    return e;
  }

  /** Суммарный импульс и момент импульса (в единицах μ). */
  momentum(): { p: Vec3; l: Vec3; scaleP: number } {
    const { x, y, z, vx, vy, vz, mu, count } = this.s;
    const p = { x: 0, y: 0, z: 0 }; const l = { x: 0, y: 0, z: 0 };
    let scaleP = 0;
    for (let i = 0; i < count; i++) {
      const m = mu[i];
      p.x += m * vx[i]; p.y += m * vy[i]; p.z += m * vz[i];
      l.x += m * (y[i] * vz[i] - z[i] * vy[i]);
      l.y += m * (z[i] * vx[i] - x[i] * vz[i]);
      l.z += m * (x[i] * vy[i] - y[i] * vx[i]);
      scaleP += m * Math.hypot(vx[i], vy[i], vz[i]);
    }
    return { p, l, scaleP };
  }

  /** Полное ускорение тела (для графиков инспектора), км/с². */
  accelerationOf(i: number): Vec3 {
    const { x, y, z, mu } = this.s;
    let ax = 0; let ay = 0; let az = 0;
    for (const j of this.massive) {
      if (j === i) continue;
      const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i];
      const r2 = dx * dx + dy * dy + dz * dz;
      const k = mu[j] / (r2 * Math.sqrt(r2));
      ax += k * dx; ay += k * dy; az += k * dz;
    }
    return { x: ax, y: ay, z: az };
  }
}
