/**
 * Симплектические интеграторы.
 *
 *  «wisdomHolman» — расщепление Уиздома — Холмана в демократических гелиоцентрических координатах:
 *    A: точное кеплерово движение центров масс планетных систем + внутренняя динамика каждой системы;
 *    B: взаимные возмущения, солнечные приливы, сжатие, поправки ОТО и «скачок» Солнца.
 *    Шаги A и B чередуются по симметричной схеме 4-го порядка Бланеса — Моана: у неё, в отличие от
 *    схемы Йосиды, нет длинных обратных подшагов, и быстрые спутники считаются на порядок точнее.
 *    Внутри планетной системы — 14-стадийная схема Рунге — Кутты — Нюстрёма 6-го порядка со своим шагом.
 *
 *  «yoshida4» — классическая схема Йосиды 4-го порядка «сдвиг — толчок» с общим шагом для всех тел.
 *
 * Обе схемы симметричны по времени: шаг −H отменяет шаг H.
 * Если звезды в системе нет, вместо кеплерова движения центры масс групп движутся равномерно,
 * а всё взаимное притяжение групп входит в часть B.
 */
import { DAY_S } from '../constants';
import type { BodySystem } from './BodySystem';
import { ClusterKernel } from './ClusterKernel';
import type { Cluster, ForceModel } from './ForceModel';
import { propagateKepler } from './OrbitalMechanics';
import type { SchemeName } from './types';

/** Коэффициенты композиции A(a₁)B(b₁)A(a₂)…B(b_s)A(a_{s+1}). */
interface Composition { a: readonly number[]; b: readonly number[] }

const sum = (v: readonly number[]): number => v.reduce((p, c) => p + c, 0);
/** Достраивает симметричную последовательность; недостающий коэффициент следует из условия Σ = 1. */
const mirrorCentre = (half: readonly number[]): number[] => [...half, 1 - 2 * sum(half), ...[...half].reverse()];
const mirrorPair = (half: readonly number[]): number[] => { const full = [...half, 0.5 - sum(half)]; return [...full, ...[...full].reverse()]; };

const W1 = 1 / (2 - Math.cbrt(2));
const W0 = 1 - 2 * W1;
/** Yoshida (1990), порядок 4. */
const YOSHIDA4: Composition = { a: [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2], b: [W1, W0, W1] };
/** Blanes & Moan (2002), S₆, порядок 4. */
const BLANES_MOAN4: Composition = {
  a: mirrorCentre([0.0792036964311957, 0.353172906049774, -0.0420650803577195]),
  b: mirrorPair([0.209515106613362, -0.143851773179818]),
};
/** Blanes & Moan (2002), SRKN₁₄, порядок 6 — для гамильтонианов, квадратичных по импульсам. */
const NYSTROM6: Composition = {
  a: mirrorCentre([0.0378593198406116, 0.102635633102435, -0.0258678882665587, 0.314241403071447, -0.130144459517415, 0.106417700369543, -0.00879424312851058]),
  b: mirrorPair([0.09171915262446165, 0.183983170005006, -0.05653436583288827, 0.004914688774712854, 0.143761127168358, 0.328567693746804]),
};

interface SchemeInfo {
  /** Внешняя композиция. */
  outer: Composition;
  /** Шаг внутри планетной системы в долях √(r³/μ). */
  inner: number;
  /** Наибольший внешний шаг, с. */
  maxStep: number;
}

export const SCHEMES: Readonly<Record<SchemeName, SchemeInfo>> = {
  wisdomHolman: { outer: BLANES_MOAN4, inner: 0.4, maxStep: DAY_S },
  yoshida4: { outer: YOSHIDA4, inner: 1 / 40, maxStep: DAY_S },
};

/** Шаги квантуются по 2^(1/4), чтобы колебания расстояний не меняли шаг без необходимости. */
const quantize = (h: number): number => 2 ** (Math.floor(Math.log2(h) * 4) / 4);
/** Границы, в которых шаг планетной системы не пересматривается, в долях идеального. */
const HOLD_UPPER = 1.06;
const HOLD_LOWER = 0.7;
const KEPLER_ITERATIONS = 14;
const KEPLER_TOLERANCE = 1e-15;
/** Уменьшение внутреннего шага при тесном сближении. */
const APPROACH_SAFETY = 0.6;

const NO_BODIES: ReadonlySet<number> = new Set();

export class Integrator {
  /** Последний использованный внутренний шаг, с. */
  innerStep = 0;
  /** Время от начала внешнего шага — фаза вращения несферических полей. */
  private elapsed = 0;
  private clusterSteps: number[] = [];
  private readonly held = new Map<string, number>();
  private singles: number[] = [];
  private readonly q = new Float64Array(6);
  private readonly kernel = new ClusterKernel();

  constructor(private readonly s: BodySystem, private readonly forces: ForceModel) {}

  /**
   * Один внешний шаг длиной H секунд (может быть отрицательным). Требует предварительного prepare().
   * @param close тела, участвующие в тесных сближениях: в их группах внутренний шаг временно уменьшается.
   */
  step(H: number, scheme: SchemeName, stepScale: number, close: ReadonlySet<number> = NO_BODIES): void {
    const info = SCHEMES[scheme];
    this.clusterSteps = this.forces.clusters.map((c) => {
      const ideal = c.timescale * info.inner * stepScale;
      const approaching = close.size > 0 && (c.massive.some((i) => close.has(i)) || c.light.some((i) => close.has(i)));
      return approaching ? quantize(ideal * APPROACH_SAFETY) : this.hold(this.s.specs[c.massive[0]].id, ideal);
    });
    this.innerStep = Math.min(Math.abs(H), ...this.clusterSteps);
    if (scheme === 'yoshida4') this.direct(H, info);
    else this.wisdomHolman(H, info.outer);
  }

  /**
   * Шаг планетной системы меняется только при заметном изменении её размеров: постоянный шаг —
   * условие долгосрочной точности симплектической схемы.
   */
  private hold(id: string, ideal: number): number {
    const previous = this.held.get(id);
    if (previous !== undefined && previous <= ideal * HOLD_UPPER && previous >= ideal * HOLD_LOWER) return previous;
    const step = quantize(ideal);
    this.held.set(id, step);
    return step;
  }

  // ─── Йосида 4 с общим шагом ───────────────────────────────────────────────
  private direct(H: number, info: SchemeInfo): void {
    const { a, b } = YOSHIDA4;
    const limit = Math.min(info.maxStep, this.forces.centralTimescale * info.inner, ...this.clusterSteps);
    const n = Math.max(1, Math.ceil(Math.abs(H) / limit - 1e-9));
    const h = H / n;
    this.innerStep = Math.abs(h);
    this.driftAll(a[0] * h);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < b.length; k++) {
        this.forces.kickEverything(b[k] * h);
        const tail = k === b.length - 1 && i < n - 1 ? a[b.length] + a[0] : a[k + 1];
        this.driftAll(tail * h);
      }
    }
  }

  private driftAll(dt: number): void {
    const { x, y, z, vx, vy, vz, count } = this.s;
    for (let i = 0; i < count; i++) { x[i] += vx[i] * dt; y[i] += vy[i] * dt; z[i] += vz[i] * dt; }
  }

  // ─── Уиздом — Холман ──────────────────────────────────────────────────────
  private wisdomHolman(H: number, { a, b }: Composition): void {
    const { s, forces } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    const c = forces.central;
    const n = s.count;
    this.collectSingles(c);
    // Барицентр системы движется равномерно; скорости отсчитываются от него, положения — от центрального тела.
    let m = 0; let bx = 0; let by = 0; let bz = 0; let ux = 0; let uy = 0; let uz = 0;
    for (let i = 0; i < n; i++) {
      const w = mu[i];
      m += w; bx += w * x[i]; by += w * y[i]; bz += w * z[i]; ux += w * vx[i]; uy += w * vy[i]; uz += w * vz[i];
    }
    bx /= m; by /= m; bz /= m; ux /= m; uy /= m; uz /= m;
    const cx = c >= 0 ? x[c] : bx; const cy = c >= 0 ? y[c] : by; const cz = c >= 0 ? z[c] : bz;
    for (let i = 0; i < n; i++) { x[i] -= cx; y[i] -= cy; z[i] -= cz; vx[i] -= ux; vy[i] -= uy; vz[i] -= uz; }

    this.elapsed = 0;
    this.keplerFlow(a[0] * H);
    for (let k = 0; k < b.length; k++) {
      this.jump(b[k] * H * 0.5);
      forces.kickPerturbations(b[k] * H);
      this.jump(b[k] * H * 0.5);
      this.keplerFlow(a[k + 1] * H);
    }

    this.centralVelocity();
    let hx = 0; let hy = 0; let hz = 0;
    for (let i = 0; i < n; i++) { const w = mu[i] / m; hx += w * x[i]; hy += w * y[i]; hz += w * z[i]; }
    hx = bx + ux * H - hx; hy = by + uy * H - hy; hz = bz + uz * H - hz;
    for (let i = 0; i < n; i++) { x[i] += hx; y[i] += hy; z[i] += hz; vx[i] += ux; vy[i] += uy; vz[i] += uz; }
  }

  private collectSingles(central: number): void {
    const member = new Uint8Array(this.s.count);
    for (const c of this.forces.clusters) { for (const i of c.massive) member[i] = 1; for (const i of c.light) member[i] = 1; }
    this.singles = [];
    for (let i = 0; i < member.length; i++) if (!member[i] && i !== central) this.singles.push(i);
  }

  /** Скорость центрального тела из условия нулевого полного импульса. */
  private centralVelocity(): void {
    const { vx, vy, vz, mu, count } = this.s;
    const c = this.forces.central;
    if (c < 0) return;
    let px = 0; let py = 0; let pz = 0;
    for (let i = 0; i < count; i++) { if (i === c) continue; px += mu[i] * vx[i]; py += mu[i] * vy[i]; pz += mu[i] * vz[i]; }
    vx[c] = -px / mu[c]; vy[c] = -py / mu[c]; vz[c] = -pz / mu[c];
  }

  /** «Скачок»: смещение гелиоцентрических координат из-за движения центрального тела. */
  private jump(dt: number): void {
    this.centralVelocity();
    const { x, y, z, vx, vy, vz, count } = this.s;
    const c = this.forces.central;
    if (c < 0) return;
    const dx = vx[c] * dt; const dy = vy[c] * dt; const dz = vz[c] * dt;
    for (let i = 0; i < count; i++) { if (i !== c) { x[i] -= dx; y[i] -= dy; z[i] -= dz; } }
  }

  /** Поток H_A: кеплерово движение вокруг центрального тела и внутренняя динамика планетных систем. */
  private keplerFlow(dt: number): void {
    const { s, q } = this;
    const { x, y, z, vx, vy, vz, mu } = s;
    const mc = this.forces.central >= 0 ? mu[this.forces.central] : 0;
    for (let k = 0; k < this.singles.length; k++) {
      const i = this.singles[k];
      q[0] = x[i]; q[1] = y[i]; q[2] = z[i]; q[3] = vx[i]; q[4] = vy[i]; q[5] = vz[i];
      keplerDrift(q, mc, dt);
      x[i] = q[0]; y[i] = q[1]; z[i] = q[2]; vx[i] = q[3]; vy[i] = q[4]; vz[i] = q[5];
    }
    const { clusters } = this.forces;
    for (let g = 0; g < clusters.length; g++) {
      const cl = clusters[g];
      let m = 0;
      q.fill(0);
      for (const i of cl.massive) { const w = mu[i]; m += w; q[0] += w * x[i]; q[1] += w * y[i]; q[2] += w * z[i]; q[3] += w * vx[i]; q[4] += w * vy[i]; q[5] += w * vz[i]; }
      for (const i of cl.light) { const w = mu[i]; m += w; q[0] += w * x[i]; q[1] += w * y[i]; q[2] += w * z[i]; q[3] += w * vx[i]; q[4] += w * vy[i]; q[5] += w * vz[i]; }
      for (let k = 0; k < 6; k++) q[k] /= m;
      this.shiftCluster(cl, -1);
      this.evolveCluster(cl, dt, this.clusterSteps[g]);
      keplerDrift(q, mc, dt);
      this.shiftCluster(cl, 1);
    }
    this.elapsed += dt;
  }

  private shiftCluster(c: Cluster, sign: number): void {
    const { x, y, z, vx, vy, vz } = this.s;
    const { q } = this;
    for (const list of [c.massive, c.light]) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k];
        x[i] += sign * q[0]; y[i] += sign * q[1]; z[i] += sign * q[2];
        vx[i] += sign * q[3]; vy[i] += sign * q[4]; vz[i] += sign * q[5];
      }
    }
  }

  private evolveCluster(c: Cluster, dt: number, step: number): void {
    const { a, b } = NYSTROM6;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / step - 1e-9));
    const h = dt / n;
    const last = b.length;
    if (c.light.length === 0 && c.drag.length === 0 && ClusterKernel.fits(c.massive.length)) {
      this.kernel.evolve(this.s, c.massive, c.fields, a, b, h, n, this.elapsed);
      return;
    }
    this.driftCluster(c, a[0] * h);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < last; k++) {
        this.forces.kickCluster(c, b[k] * h);
        this.driftCluster(c, (k === last - 1 && i < n - 1 ? a[last] + a[0] : a[k + 1]) * h);
      }
    }
  }

  private driftCluster(c: Cluster, dt: number): void {
    const { x, y, z, vx, vy, vz } = this.s;
    const { massive, light } = c;
    for (let k = 0; k < massive.length; k++) {
      const i = massive[k];
      x[i] += vx[i] * dt; y[i] += vy[i] * dt; z[i] += vz[i] * dt;
    }
    for (let k = 0; k < light.length; k++) {
      const i = light[k];
      x[i] += vx[i] * dt; y[i] += vy[i] * dt; z[i] += vz[i] * dt;
    }
  }
}

/**
 * Точное кеплерово смещение за время dt в универсальных переменных (функции Штифеля).
 * Состояние [x, y, z, vx, vy, vz] изменяется на месте.
 */
export function keplerDrift(q: Float64Array, mu: number, dt: number): void {
  if (mu === 0) { q[0] += q[3] * dt; q[1] += q[4] * dt; q[2] += q[5] * dt; return; }
  const x = q[0]; const y = q[1]; const z = q[2]; const u = q[3]; const v = q[4]; const w = q[5];
  const r0 = Math.sqrt(x * x + y * y + z * z);
  const eta = x * u + y * v + z * w;
  const beta = (2 * mu) / r0 - (u * u + v * v + w * w);
  const zeta = mu - beta * r0;
  let s = (dt / r0) * (1 - (0.5 * dt * eta) / (r0 * r0));
  let g1 = 0; let g2 = 0; let g3 = 0; let r = r0;
  let converged = false;
  for (let k = 0; k < KEPLER_ITERATIONS; k++) {
    // Функции Штумпфа c₀…c₃: ряд для малого аргумента и формулы удвоения.
    let p = beta * s * s;
    let halvings = 0;
    while (Math.abs(p) > 0.1 && halvings < 40) { p *= 0.25; halvings++; }
    let c3 = (1 - (p / 20) * (1 - (p / 42) * (1 - (p / 72) * (1 - (p / 110) * (1 - p / 156))))) / 6;
    let c2 = (1 - (p / 12) * (1 - (p / 30) * (1 - (p / 56) * (1 - (p / 90) * (1 - p / 132))))) / 2;
    let c1 = 1 - p * c3;
    let c0 = 1 - p * c2;
    for (; halvings > 0; halvings--) { c3 = (c2 + c0 * c3) * 0.25; c2 = c1 * c1 * 0.5; c1 *= c0; c0 = 2 * c0 * c0 - 1; }
    g1 = c1 * s; g2 = c2 * s * s; g3 = c3 * s * s * s;
    const f = r0 * s + eta * g2 + zeta * g3 - dt;
    r = r0 + eta * g1 + zeta * g2;
    if (converged) break;
    const f2 = eta * c0 + zeta * g1;
    const newton = f / r;
    const step = f / (r - 0.5 * newton * f2);
    s -= Number.isFinite(step) ? step : newton;
    // После последней поправки функции пересчитываются ещё раз для новой аномалии.
    if (Math.abs(step) <= KEPLER_TOLERANCE * Math.abs(s) * 8 || step === 0) converged = true;
  }
  if (!converged || !(r > 0)) {
    const next = propagateKepler({ r: { x, y, z }, v: { x: u, y: v, z: w } }, mu, dt);
    q[0] = next.r.x; q[1] = next.r.y; q[2] = next.r.z; q[3] = next.v.x; q[4] = next.v.y; q[5] = next.v.z;
    return;
  }
  const f = (-mu * g2) / r0;
  const g = dt - mu * g3;
  const fd = (-mu * g1) / (r0 * r);
  const gd = (-mu * g2) / r;
  q[0] = x + f * x + g * u; q[1] = y + f * y + g * v; q[2] = z + f * z + g * w;
  q[3] = u + fd * x + gd * u; q[4] = v + fd * y + gd * v; q[5] = w + fd * z + gd * w;
}
