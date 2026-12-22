/**
 * Физический движок: продвигает систему N тел к заданному моменту, находит контакты,
 * обрабатывает столкновения и контролирует сохранение энергии и импульса.
 * Не зависит от DOM и рендера: работает в Web Worker и в Node.
 */
import {
  CONTACT_STEP_FRACTION, CONTACT_TIME_EPSILON_S, DAY_S, ENERGY_DRIFT_LIMIT, FRAGMENT_OUTER_STEP_S, G_KM, MAX_ACTIVE_FRAGMENTS,
  MIN_OUTER_STEP_S, SINGLE_STEP_FRACTION, TWO_PI,
} from '../constants';
import { addScaled, length, normalize, scale, type Vec3 } from '../utils/math';
import { BodySystem, type State6 } from './BodySystem';
import { resolveCollision, type Collider, type CollisionOutcome } from './CollisionSystem';
import { ForceModel } from './ForceModel';
import { Integrator, SCHEMES } from './Integrator';
import { timeToRadius } from './OrbitalMechanics';
import { bodyAngularVelocity, bodyMatrix, continueSpin, type SpinState } from './Rotation';
import { DEFAULT_PHYSICS, type BodySpec, type Diagnostics, type EngineEvent, type PhysicsConfig, type Snapshot } from './types';

/** Доля времени сближения r/|ṙ|, проходимая за внешний шаг. */
const APPROACH_FRACTION = 0.3;
/** Сближения медленнее этого порога не ограничивают шаг, с. */
const APPROACH_WINDOW_S = 6 * DAY_S;
/** Прогноз сближения двух спутников верен только в пределах этой доли характерного времени системы. */
const GROUP_FORECAST_FRACTION = 0.5;
/** Орбита, меняющая расстояние слабее этой доли, не требует уменьшения шага. */
const ORBIT_CHANGE_FRACTION = 0.6;
/** Нижняя граница внешнего шага при сближении в долях √(r³/μ). */
const MIN_ORBITAL_FRACTION = 0.2;
/** Безразмерный момент инерции каменной планеты. */
const INERTIA_FACTOR = 0.33;
/** Дрейф энергии при активной диссипации оценивается грубее: предел предупреждения умножается на это число. */
const DISSIPATIVE_DRIFT_FACTOR = 1000;
/** Относительное изменение вращения, которым можно пренебречь. */
const SPIN_CHANGE_THRESHOLD = 1e-5;
/** Предельная скорость вращения в долях скорости разрыва. */
const ROTATION_LIMIT_FRACTION = 0.95;
/** Тела без твёрдой поверхности. */
const FLUID_IDS = new Set(['sun', 'jupiter', 'saturn', 'uranus', 'neptune']);

interface Contact { i: number; j: number }

export interface AdvanceResult {
  snapshot: Snapshot;
  events: EngineEvent[];
  /** Достигнут ли запрошенный момент (false — исчерпан бюджет времени). */
  reached: boolean;
}

export class PhysicsEngine {
  readonly system = new BodySystem();
  readonly forces: ForceModel;
  /** Момент последнего зафиксированного шага, секунды TDB от J2000. */
  time = 0;
  config: PhysicsConfig = { ...DEFAULT_PHYSICS };
  private readonly integrator: Integrator;
  private events: EngineEvent[] = [];
  private backup = new Float64Array(6 * 256);
  private backupMu = new Float64Array(256);
  private fragmentCounter = 0;
  private runnerCounter = 0;

  private referenceEnergy = 0;
  private referenceMomentum: Vec3 = { x: 0, y: 0, z: 0 };
  private referenceAngular: Vec3 = { x: 0, y: 0, z: 0 };
  private referenceTime = 0;
  private steps = 0;
  private maxDrift = 0;
  private lastOuterStep = 0;
  private computeMs = 0;
  private warned = false;
  /** Тела, чьё вращение изменили приливы после последнего снимка. */
  private readonly spinning = new Set<string>();
  /** Не проверять сохранение энергии на каждом шаге (для черновых прогнозов). */
  unchecked = false;

  constructor(config?: Partial<PhysicsConfig>) {
    this.config = { ...DEFAULT_PHYSICS, ...config };
    this.forces = new ForceModel(this.system, this.config);
    this.integrator = new Integrator(this.system, this.forces);
  }

  // ─── Состав системы ───────────────────────────────────────────────────────
  load(bodies: readonly { spec: BodySpec; state: State6 }[], time: number): void {
    this.system.clear();
    for (const { spec, state } of bodies) this.system.add({ ...spec }, state);
    this.time = time;
    this.resetReference();
  }

  addBody(spec: BodySpec, state: State6): void {
    this.system.add({ ...spec }, state);
    this.resetReference();
    this.events.push({ type: 'bodies' });
  }

  removeBody(id: string): boolean {
    const removed = this.system.remove(id);
    if (removed) { this.resetReference(); this.events.push({ type: 'bodies' }); }
    return removed;
  }

  updateBody(id: string, patch: Partial<BodySpec>, state?: State6): void {
    this.system.update(id, patch);
    if (state) this.system.setState(this.system.indexOf(id), state);
    this.resetReference();
    this.events.push({ type: 'bodies' });
  }

  setConfig(patch: Partial<PhysicsConfig>): void {
    this.config = { ...this.config, ...patch };
    this.forces.config = this.config;
    this.system.revision++;
    this.resetReference();
  }

  /** Перенос начала координат в барицентр с нулевым полным импульсом. */
  recentre(): void {
    const { system: s } = this;
    let m = 0; let x = 0; let y = 0; let z = 0; let vx = 0; let vy = 0; let vz = 0;
    for (let i = 0; i < s.count; i++) {
      const w = s.mu[i];
      m += w; x += w * s.x[i]; y += w * s.y[i]; z += w * s.z[i]; vx += w * s.vx[i]; vy += w * s.vy[i]; vz += w * s.vz[i];
    }
    if (m === 0) return;
    for (let i = 0; i < s.count; i++) {
      s.x[i] -= x / m; s.y[i] -= y / m; s.z[i] -= z / m; s.vx[i] -= vx / m; s.vy[i] -= vy / m; s.vz[i] -= vz / m;
    }
    this.resetReference();
  }

  // ─── Интегрирование ───────────────────────────────────────────────────────
  /**
   * Продвигает систему к моменту target. Полные шаги фиксируются; последний неполный шаг
   * выполняется на копии, поэтому частота кадров не влияет на траекторию.
   */
  advanceTo(target: number, budgetMs = Infinity): AdvanceResult {
    const started = performance.now();
    const direction = target >= this.time ? 1 : -1;
    let reached = true;
    let pending = 0;
    let approaching: ReadonlySet<number> = new Set();
    for (let guard = 0; ; guard++) {
      this.forces.prepare(this.time);
      const { step, contact, close } = this.chooseStep(direction);
      if (contact && this.config.collisions) { this.collide(contact); continue; }
      const remaining = (target - this.time) * direction;
      if (remaining < step) { pending = remaining * direction; approaching = close; break; }
      this.integrator.step(step * direction, this.config.scheme, this.config.stepScale, close);
      this.time += step * direction;
      this.steps++;
      this.lastOuterStep = step;
      this.forces.absorbByCentral();
      this.settleAbsorbed();
      this.applyTidalTorques();
      if (!this.unchecked) this.validateStep();
      if (performance.now() - started > budgetMs) { reached = false; break; }
    }
    const snapshot = this.peek(pending, approaching);
    if (this.spinning.size > 0) {
      snapshot.spins = [...this.spinning].flatMap((id) => {
        const index = this.system.indexOf(id);
        const spin = index >= 0 ? this.system.specs[index].spin : null;
        return spin ? [{ index, spin }] : [];
      });
      this.spinning.clear();
    }
    this.computeMs = performance.now() - started;
    const events = this.events;
    this.events = [];
    return { snapshot, events, reached };
  }

  /** Состояние через dt секунд после последнего зафиксированного шага без его изменения. */
  private peek(dt: number, close: ReadonlySet<number>): Snapshot {
    const { system: s, forces } = this;
    const n = s.count;
    if (dt === 0) return { time: this.time, revision: s.revision, states: s.save(new Float64Array(n * 6)).slice(0, n * 6) };
    this.backup = s.save(this.backup);
    if (this.backupMu.length < n) this.backupMu = new Float64Array(n * 2);
    this.backupMu.set(s.mu.subarray(0, n));
    const work = forces.work;
    const torques = [...forces.tidalTorque].map(([i, t]) => [i, { torque: { ...t.torque }, orbital: t.orbital }] as const);
    this.integrator.step(dt, this.config.scheme, this.config.stepScale, close);
    // Осколки, поглощённые в пробном шаге, показываются внутри тела до фиксации шага.
    for (const [l, p] of forces.absorbed) { s.x[l] = s.x[p]; s.y[l] = s.y[p]; s.z[l] = s.z[p]; }
    const states = s.save(new Float64Array(n * 6)).slice(0, n * 6);
    s.restore(this.backup);
    s.mu.set(this.backupMu.subarray(0, n));
    forces.work = work;
    forces.tidalTorque.clear();
    for (const [i, t] of torques) forces.tidalTorque.set(i, t);
    forces.dead.fill(0);
    forces.absorbed.length = 0;
    return { time: this.time + dt, revision: s.revision, states };
  }

  /** Внешний шаг, согласованный со сближениями тел, и наступивший контакт. */
  private chooseStep(direction: number): { step: number; contact: Contact | null; close: Set<number> } {
    const { system: s } = this;
    const { x, y, z, vx, vy, vz, mu, radius } = s;
    let step = SCHEMES[this.config.scheme].maxStep * Math.min(1, this.config.stepScale);
    if (this.forces.hasFragments) step = Math.min(step, FRAGMENT_OUTER_STEP_S);
    step = Math.min(step, this.singleStep());
    const close = new Set<number>();
    const limit = (i: number, j: number, h: number): void => { if (h < step) { step = h; close.add(i); close.add(j); } };
    let contact: Contact | null = null;
    const n = s.count;
    for (let i = 0; i < n; i++) {
      if (s.specs[i].kind === 'fragment') continue;
      for (let j = i + 1; j < n; j++) {
        if (s.specs[j].kind === 'fragment' || (mu[i] === 0 && mu[j] === 0)) continue;
        const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i];
        const ux = (vx[j] - vx[i]) * direction; const uy = (vy[j] - vy[i]) * direction; const uz = (vz[j] - vz[i]) * direction;
        const r2 = dx * dx + dy * dy + dz * dz;
        const rv = dx * ux + dy * uy + dz * uz;
        const touching = radius[i] + radius[j];
        const near = r2 < touching * touching * 4;
        // Перекрывающиеся, но расходящиеся тела уже прошли обработку контакта.
        if (rv >= 0 && r2 < touching * touching) continue;
        const window = rv < 0 ? APPROACH_WINDOW_S : APPROACH_WINDOW_S * APPROACH_FRACTION;
        if (r2 > Math.abs(rv) * window && !(rv < 0 && near)) continue;
        if (!near && !this.changesFast(i, j, r2, rv, ux * ux + uy * uy + uz * uz)) continue;
        limit(i, j, this.passageStep(r2, Math.abs(rv), mu[i] + mu[j]));
        if (rv >= 0) continue;
        const t = timeToRadius({ x: dx, y: dy, z: dz }, { x: ux, y: uy, z: uz }, Math.max(mu[i] + mu[j], 1e-12), touching);
        if (t <= CONTACT_TIME_EPSILON_S) { contact = { i, j }; return { step, contact, close }; }
        if (t < Infinity) limit(i, j, Math.max(t * CONTACT_STEP_FRACTION, CONTACT_TIME_EPSILON_S / 2));
      }
    }
    return { step: Math.max(step, MIN_OUTER_STEP_S), contact, close };
  }

  /**
   * Меняется ли расстояние пары настолько, что шаг нужно уменьшить. Регулярные движения спутников
   * не считаются сближениями: прогноз по двум телам не учитывает притяжение планеты.
   */
  private changesFast(i: number, j: number, r2: number, rv: number, v2: number): boolean {
    const group = this.forces.groupOf(i);
    const shared = group !== undefined && group === this.forces.groupOf(j);
    if (shared && group.dominant !== i && group.dominant !== j) return r2 < Math.abs(rv) * group.timescale * GROUP_FORECAST_FRACTION;
    const mu = this.system.mu[i] + this.system.mu[j];
    if (mu <= 0) return true;
    // Перицентр и апоцентр относительной орбиты: почти круговая орбита шага не ограничивает.
    const r = Math.sqrt(r2);
    const energy = 0.5 * v2 - mu / r;
    const h2 = r2 * v2 - rv * rv;
    const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / (mu * mu)));
    if (rv < 0) return h2 / (mu * (1 + e)) < r * ORBIT_CHANGE_FRACTION;
    return energy >= 0 || h2 / (mu * Math.max(1 - e, 1e-12)) > r / ORBIT_CHANGE_FRACTION;
  }

  /** Ограничение шага для тел на тесных орбитах вокруг звезды. */
  private singleStep(): number {
    const { system: s, forces: { central: c } } = this;
    if (c < 0) return Infinity;
    let shortest = Infinity;
    for (let i = 0; i < s.count; i++) {
      if (i === c) continue;
      const r2 = (s.x[i] - s.x[c]) ** 2 + (s.y[i] - s.y[c]) ** 2 + (s.z[i] - s.z[c]) ** 2;
      if (r2 < shortest) shortest = r2;
    }
    const r = Math.max(Math.sqrt(shortest), s.radius[c]);
    return SINGLE_STEP_FRACTION * Math.sqrt(r ** 3 / s.mu[c]);
  }

  private passageStep(r2: number, rv: number, mu: number): number {
    const approach = (APPROACH_FRACTION * r2) / rv;
    const orbital = Math.sqrt((r2 * Math.sqrt(r2)) / Math.max(mu, 1e-12));
    return Math.max(approach, MIN_ORBITAL_FRACTION * orbital);
  }

  // ─── Столкновения ─────────────────────────────────────────────────────────
  private collider(i: number): Collider {
    const s = this.system;
    const spec = s.specs[i];
    const [x, y, z, vx, vy, vz] = s.getState(i);
    return {
      id: spec.id, name: spec.name, kind: spec.kind, massKg: s.mu[i] / G_KM, radius: s.radius[i],
      state: { r: { x, y, z }, v: { x: vx, y: vy, z: vz } },
      fluid: FLUID_IDS.has(spec.appearance ?? spec.id) || spec.kind === 'star',
    };
  }

  private collide({ i, j }: Contact): void {
    const s = this.system;
    const a = this.collider(i); const b = this.collider(j);
    const active = s.specs.reduce((n, spec) => n + (spec.kind === 'fragment' ? 1 : 0), 0);
    const targetIndex = a.massKg >= b.massKg ? i : j;
    const spec = s.specs[targetIndex];
    const orientation = bodyMatrix(spec.id, this.time, spec.spin);
    const outcome = resolveCollision(a, b, this.time, orientation, {
      budget: Math.max(0, MAX_ACTIVE_FRAGMENTS - active), mode: this.config.collisionMode, restitution: this.config.restitution,
    });
    this.applyOutcome(outcome);
  }

  private applyOutcome(o: CollisionOutcome): void {
    const s = this.system;
    const { report } = o;
    const targetSpec = s.specs[s.indexOf(report.targetId)];
    const impactorSpec = s.specs[s.indexOf(report.impactorId)];
    const toState = (st: { r: Vec3; v: Vec3 }): State6 => [st.r.x, st.r.y, st.r.z, st.v.x, st.v.y, st.v.z];
    if (o.remnant) {
      const mu = o.remnant.massKg * G_KM;
      const spin = this.spunUp(targetSpec, o.spinImpulse, o.remnant.massKg, o.remnant.radius);
      const craters = report.crater ? [...(targetSpec.craters ?? []), report.crater] : targetSpec.craters;
      s.update(report.targetId, { mu, radius: o.remnant.radius, spin, craters });
      s.setState(s.indexOf(report.targetId), toState(o.remnant.state));
    } else s.remove(report.targetId);
    if (o.runner) {
      s.update(report.impactorId, { mu: o.runner.massKg * G_KM, radius: o.runner.radius });
      s.setState(s.indexOf(report.impactorId), toState(o.runner.state));
      this.runnerCounter++;
    } else s.remove(report.impactorId);
    for (const f of o.fragments) {
      this.fragmentCounter++;
      s.add({
        id: `fragment-${this.fragmentCounter}`, name: `Осколок ${this.fragmentCounter}`, kind: 'fragment', parent: report.targetId,
        mu: f.massKg * G_KM, radius: f.radius, temperature: 1400 + Math.min(1600, report.heating),
        areaToMass: (Math.PI * (f.radius * 1000) ** 2) / f.massKg,
        appearance: targetSpec.appearance ?? targetSpec.id, color: impactorSpec.color,
      }, toState(f.state));
    }
    // Спутники исчезнувшего тела и вращение остатка пересчитываются при следующем prepare().
    this.resetReference();
    this.events.push({ type: 'collision', report }, { type: 'bodies' });
  }

  /** Новое вращение мишени после передачи момента импульса удара (импульс — кг·км²/с). */
  private spunUp(spec: BodySpec, impulse: Vec3, massKg: number, radius: number): SpinState | null | undefined {
    const omega = bodyAngularVelocity(spec.id, this.time, spec.spin);
    const change = scale(impulse, 1 / (INERTIA_FACTOR * massKg * radius * radius));
    if (length(change) < SPIN_CHANGE_THRESHOLD * Math.max(length(omega), 1e-9)) return spec.spin;
    const after = addScaled(omega, change, 1);
    // Предел устойчивости: быстрее вращающееся тело сбросило бы вещество с экватора.
    const limit = Math.sqrt((G_KM * massKg) / radius ** 3) * ROTATION_LIMIT_FRACTION;
    const rate = length(after);
    return continueSpin(bodyMatrix(spec.id, this.time, spec.spin), rate > limit ? scale(after, limit / rate) : after, this.time);
  }

  /**
   * Приливное изменение вращения. Планеты и спутники каталога вращаются по моделям IAU, где вековое
   * замедление уже учтено; у тел, созданных или изменённых пользователем, вращение интегрируется
   * и со временем приходит к захвату 1:1.
   */
  private applyTidalTorques(): void {
    const { tidalTorque } = this.forces;
    if (tidalTorque.size === 0) return;
    const s = this.system;
    for (const [i, { torque, orbital }] of tidalTorque) {
      const spec = s.specs[i];
      if (!spec?.spin) continue;
      const omega = bodyAngularVelocity(spec.id, this.time, spec.spin);
      let change = scale(torque, 1 / (INERTIA_FACTOR * s.mu[i] * spec.radius * spec.radius));
      // Быстрый захват: за шаг вращение проходит не более половины пути к орбитальной скорости.
      const allowed = 0.5 * length(addScaled(orbital, omega, -1));
      const size = length(change);
      if (size > allowed) change = scale(change, allowed / size);
      if (size < Number.EPSILON * length(omega)) continue;
      const after = addScaled(omega, change, 1);
      spec.spin = continueSpin(bodyMatrix(spec.id, this.time, spec.spin), after, this.time);
      this.forces.setAngularVelocity(i, after);
      this.spinning.add(spec.id);
    }
    tidalTorque.clear();
  }

  /** Удаление осколков, выпавших на тела во время быстрых шагов. */
  private settleAbsorbed(): void {
    const { forces, system: s } = this;
    if (forces.absorbed.length === 0) return;
    const ids = new Set<string>();
    for (const [l, p] of forces.absorbed) { ids.add(s.specs[l].id); s.specs[p] = { ...s.specs[p], mu: s.mu[p] }; }
    forces.absorbed.length = 0;
    forces.dead.fill(0);
    s.removeMany(ids);
    this.resetReference();
    this.events.push({ type: 'bodies' });
  }

  // ─── Контроль законов сохранения ──────────────────────────────────────────
  /** Проверка энергии после каждого зафиксированного шага; превышение предела попадает в журнал событий. */
  private validateStep(): void {
    const scaleE = Math.abs(this.referenceEnergy) || 1;
    const drift = Math.abs(this.forces.energy() - this.referenceEnergy - this.forces.work) / scaleE;
    if (drift > this.maxDrift) this.maxDrift = drift;
    const limit = ENERGY_DRIFT_LIMIT * (Math.abs(this.forces.work) > 0 && this.forces.hasFragments ? DISSIPATIVE_DRIFT_FACTOR : 1);
    if (drift <= limit || this.warned) return;
    this.warned = true;
    this.events.push({ type: 'warning', message: `Дрейф энергии ${drift.toExponential(1)} превысил допуск ${limit.toExponential(0)}: уменьшите шаг в настройках физики` });
  }

  resetReference(): void {
    this.forces.work = 0;
    this.maxDrift = 0;
    this.warned = false;
    this.referenceTime = this.time;
    if (this.system.count === 0) return;
    this.forces.prepare(this.time);
    this.referenceEnergy = this.forces.energy();
    const { p, l } = this.forces.momentum();
    this.referenceMomentum = p;
    this.referenceAngular = l;
  }

  diagnostics(): Diagnostics {
    this.forces.prepare(this.time);
    const scaleE = Math.abs(this.referenceEnergy) || 1;
    const energy = this.forces.energy();
    const energyDrift = (energy - this.referenceEnergy - this.forces.work) / scaleE;
    this.maxDrift = Math.max(this.maxDrift, Math.abs(energyDrift));
    const { p, l, scaleP } = this.forces.momentum();
    return {
      energyDrift,
      maxEnergyDrift: this.maxDrift,
      momentumDrift: length(addScaled(p, this.referenceMomentum, -1)) / (scaleP || 1),
      angularMomentumDrift: length(addScaled(l, this.referenceAngular, -1)) / (length(this.referenceAngular) || 1),
      dissipated: this.forces.work / scaleE,
      outerStep: this.lastOuterStep,
      innerStep: this.integrator.innerStep,
      steps: this.steps,
      bodies: this.system.count,
      computeMs: this.computeMs,
    };
  }

  /** Время, прошедшее с последнего сброса контроля энергии, с. */
  get elapsedSinceReference(): number { return this.time - this.referenceTime; }

  /** Полное состояние для сохранения сеанса. */
  export(): { time: number; bodies: { spec: BodySpec; state: State6 }[] } {
    return { time: this.time, bodies: this.system.specs.map((spec, i) => ({ spec: { ...spec }, state: this.system.getState(i) })) };
  }

  /**
   * Прогноз траекторий тел ids относительно reference на duration секунд вперёд; основная система не меняется.
   * Возвращает samples точек на тело и время первого столкновения, если оно найдено.
   */
  predict(ids: readonly string[], reference: string | null, duration: number, samples: number): { tracks: Float64Array[]; impact: number | null } {
    const copy = new PhysicsEngine(this.config);
    copy.unchecked = true;
    const { time, bodies } = this.export();
    copy.load(bodies.filter((b) => b.spec.kind !== 'fragment'), time);
    const tracks = ids.map(() => new Float64Array(samples * 3));
    let impact: number | null = null;
    let filled = 0;
    for (let k = 0; k < samples; k++) {
      const { snapshot, events } = copy.advanceTo(time + (duration * k) / (samples - 1));
      const hit = events.find((e) => e.type === 'collision');
      if (hit && hit.type === 'collision' && ids.some((id) => id === hit.report.targetId || id === hit.report.impactorId)) impact ??= hit.report.time;
      const o = reference ? copy.system.indexOf(reference) * 6 : -1;
      ids.forEach((id, q) => {
        const i = copy.system.indexOf(id) * 6;
        for (let a = 0; a < 3; a++) tracks[q][k * 3 + a] = i < 0 ? NaN : snapshot.states[i + a] - (o >= 0 ? snapshot.states[o + a] : 0);
      });
      filled = k + 1;
      if (impact !== null) break;
    }
    return { tracks: tracks.map((t) => t.subarray(0, filled * 3).slice()), impact };
  }
}

/** Вращение по периоду (часы) и направлению полюса. */
export function spinFromPeriod(axis: Vec3, periodHours: number, epoch = 0): SpinState {
  return { axis: normalize(axis, { x: 0, y: 0, z: 1 }), rate: TWO_PI / (periodHours * 3600), phase: 0, epoch };
}
