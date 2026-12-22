/** Перелёты: Хохман, задача Ламберта для настоящих положений планет, гравитационные манёвры и запуск зонда. */
import { AU_KM, DAY_S, DEG, RAD_TO_DEG, TWO_PI } from '../constants';
import { bodyName, type App } from '../app/App';
import type { State6 } from '../core/BodySystem';
import {
  gravityAssist, hohmannTransfer, hyperbolicApproach, interplanetaryHohmann, propagateKepler, solveLambert, stateToElements, synodicPeriod, type StateVector,
} from '../core/OrbitalMechanics';
import { tdbToUtcMs } from '../core/TimeScales';
import type { BodySpec } from '../core/types';
import { L } from '../i18n';
import { add, addScaled, cross, length, normalize, rotateAround, scale, sub, wrapTwoPi, type Vec3 } from '../utils/math';
import * as U from '../utils/units';
import { button, el, Facts, FloatingWindow, numberField, section, select, tabs, type NumberField } from '../ui/dom';

const PATH_POINTS = 220;
const PARKING_ALTITUDE_KM = 300;
/** Сетка поиска окна запуска: шаг даты отправления и длительности перелёта. */
const WINDOW_STEPS = 72;
const TOF_STEPS = 28;
const PROBE_AREA_TO_MASS = 0.012;

export interface LaunchWindow { departure: number; tof: number; vInfDeparture: number; vInfArrival: number; v1: Vec3; v2: Vec3 }

/** Точки траектории от состояния s на протяжении duration секунд. */
export function sampleTrajectory(s: StateVector, mu: number, duration: number, points = PATH_POINTS): Vec3[] {
  return Array.from({ length: points }, (_, k) => propagateKepler(s, mu, (duration * k) / (points - 1)).r);
}

/**
 * Поиск окна с наименьшей суммой избытков скорости: планеты движутся по оскулирующим орбитам,
 * перелёт — решение задачи Ламберта для их действительных положений.
 */
export function findWindow(from: StateVector, to: StateVector, muSun: number, now: number, horizon: number, nominalTof: number): LaunchWindow | null {
  let best: LaunchWindow | null = null;
  const evaluate = (departure: number, tof: number): void => {
    if (tof <= 0) return;
    const a = propagateKepler(from, muSun, departure - now); const b = propagateKepler(to, muSun, departure - now + tof);
    const s = solveLambert(a.r, b.r, tof, muSun);
    if (!s) return;
    const d = length(sub(s.v1, a.v)); const c = length(sub(s.v2, b.v));
    if (!best || d + c < best.vInfDeparture + best.vInfArrival) best = { departure, tof, vInfDeparture: d, vInfArrival: c, v1: s.v1, v2: s.v2 };
  };
  for (let i = 0; i <= WINDOW_STEPS; i++) for (let j = 0; j <= TOF_STEPS; j++) evaluate(now + (horizon * i) / WINDOW_STEPS, nominalTof * (0.55 + (0.95 * j) / TOF_STEPS));
  // Уточнение вокруг найденного минимума уменьшающейся сеткой.
  let ds = horizon / WINDOW_STEPS; let dt = (nominalTof * 0.95) / TOF_STEPS;
  for (let k = 0; k < 6 && best; k++) {
    const { departure, tof }: LaunchWindow = best;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) evaluate(Math.max(now, departure + (i * ds) / 2), tof + (j * dt) / 2);
    ds /= 2; dt /= 2;
  }
  return best;
}

export class HohmannCalculator {
  private readonly window: FloatingWindow;
  private from = 'earth'; private to = 'mars';
  private assistBody = 'jupiter';
  private readonly result = new Facts();
  private readonly windowFacts = new Facts();
  private readonly assistFacts = new Facts();
  private readonly orbitFacts = new Facts();
  private readonly vInf: NumberField; private readonly periapsis: NumberField; private readonly low: NumberField; private readonly high: NumberField;
  private found: LaunchWindow | null = null;
  private probes = 0;

  constructor(private readonly app: App, host: HTMLElement, onClose: () => void) {
    this.vInf = numberField(L('Избыток скорости v∞', 'Excess speed v∞'), 10, () => this.updateAssist(), { min: 0.1, max: 100, unit: L('км/с', 'km/s') });
    this.periapsis = numberField(L('Высота перицентра', 'Periapsis altitude'), 100000, () => this.updateAssist(), { min: 0, unit: L('км', 'km') });
    this.low = numberField(L('Высота начальной орбиты', 'Initial altitude'), 300, () => this.updateOrbits(), { min: 1, unit: L('км', 'km') }); this.high = numberField(L('Высота конечной орбиты', 'Final altitude'), 35786, () => this.updateOrbits(), { min: 1, unit: L('км', 'km') });
    this.window = new FloatingWindow(host, L('Перелёты и манёвры', 'Transfers and manoeuvres'), { width: 440 });
    this.window.onClose = () => { for (const id of ['transfer', 'window', 'assist']) app.scene.orbits.setPath({ id, points: [], origin: null, color: '#fff' }); onClose(); };
    if (app.selected && app.selected.spec.parent === 'sun' && app.selectedId !== 'earth') this.to = app.selectedId!;
    this.build();
  }

  private siblings(): BodySpec[] { return this.app.ordered().filter((s) => s.parent === 'sun' && s.kind !== 'spacecraft' && s.kind !== 'comet'); }

  private build(): void {
    const planets = this.siblings().map((s) => [s.id, bodyName(s)] as const);
    const heavy = this.app.ordered().filter((s) => s.mu > 1 && s.kind !== 'star').map((s) => [s.id, bodyName(s)] as const);
    const hohmann = el('div', {}, el('div', { class: 'grid2' }, select(L('Откуда', 'From'), planets, this.from, (v) => { this.from = v; this.update(); }), select(L('Куда', 'To'), planets, this.to, (v) => { this.to = v; this.update(); })),
      this.result.root, el('div', { class: 'row' }, button(L('Показать траекторию', 'Show trajectory'), () => this.drawHohmann(), { icon: 'transfer' }), button(L('Найти окно запуска', 'Find launch window'), () => this.search(), { class: 'primary' })),
      this.windowFacts.root);
    const orbits = el('div', {}, el('p', { class: 'muted' }, L('Перелёт между круговыми орбитами выбранного тела.', 'Transfer between circular orbits of the selected body.')), el('div', { class: 'grid2' }, this.low.root, this.high.root), this.orbitFacts.root);
    const assist = el('div', {}, select(L('Тело манёвра', 'Flyby body'), heavy, this.assistBody, (v) => { this.assistBody = v; this.updateAssist(); }), el('div', { class: 'grid2' }, this.vInf.root, this.periapsis.root), this.assistFacts.root,
      el('div', { class: 'row' }, button(L('Запустить зонд на пролёт', 'Launch flyby probe'), () => this.launchFlyby(), { class: 'primary' })));
    this.window.body.append(tabs([['hohmann', L('Между планетами', 'Interplanetary'), hohmann], ['orbits', L('Вокруг тела', 'Around a body'), orbits], ['assist', L('Гравитационный манёвр', 'Gravity assist'), assist]], (id) => { if (id === 'orbits') this.updateOrbits(); if (id === 'assist') this.updateAssist(); }));
    this.update();
  }

  private relative(id: string): StateVector | null { const b = this.app.body(id); const sun = this.app.body('sun'); return b && sun ? { r: sub(b.position, sun.position), v: sub(b.velocity, sun.velocity) } : null; }

  private update(): void {
    const { app, result: f } = this; const sun = app.body('sun'); const a = app.body(this.from); const b = app.body(this.to); const s1 = this.relative(this.from); const s2 = this.relative(this.to);
    this.windowFacts.clear(); this.found = null; f.clear();
    if (!sun || !a || !b || !s1 || !s2 || a === b) { f.set(L('Перелёт', 'Transfer'), L('выберите два разных тела', 'choose two different bodies')); return; }
    const e1 = stateToElements(s1.r, s1.v, sun.spec.mu + a.spec.mu); const e2 = stateToElements(s2.r, s2.v, sun.spec.mu + b.spec.mu);
    const t = interplanetaryHohmann(sun.spec.mu, e1.a, e2.a, { mu: a.spec.mu, parkingRadius: a.spec.radius + PARKING_ALTITUDE_KM }, { mu: b.spec.mu, parkingRadius: b.spec.radius + PARKING_ALTITUDE_KM });
    const lead = wrapTwoPi(Math.atan2(s2.r.y, s2.r.x) - Math.atan2(s1.r.y, s1.r.x));
    f.set(L('Гелиоцентрические ΔV₁ и ΔV₂', 'Heliocentric ΔV₁ and ΔV₂'), `${U.speed(t.dv1, 4)} + ${U.speed(t.dv2, 4)} = ${U.speed(t.total, 4)}`);
    f.set(L('Старт с орбиты 300 км', 'Burn from 300 km orbit'), U.speed(t.departureBurn, 4)); f.set(L('Торможение у цели', 'Capture burn'), U.speed(t.captureBurn, 4)); f.set(L('Всего ΔV', 'Total ΔV'), U.speed(t.missionTotal, 4));
    f.set(L('Длительность перелёта', 'Flight time'), U.duration(t.duration)); f.set(L('Нужный угол упреждения', 'Required phase angle'), `${U.fixed(t.phaseAngle * RAD_TO_DEG, 1)}°`); f.set(L('Угол сейчас', 'Current phase angle'), `${U.fixed(lead * RAD_TO_DEG, 1)}°`);
    const synodic = synodicPeriod(e1.period, e2.period); f.set(L('Окна повторяются каждые', 'Windows repeat every'), U.duration(synodic));
    const drift = TWO_PI / e2.period - TWO_PI / e1.period; const wait = wrapTwoPi((t.phaseAngle - lead) * Math.sign(drift)) / Math.abs(drift);
    f.set(L('Ближайшее окно (круговые орбиты)', 'Next window (circular orbits)'), `${U.dateOnly(tdbToUtcMs(app.time.time + wait))}, ${L('через', 'in')} ${U.duration(wait)}`);
  }

  /** Полуэллипс Хохмана от текущего положения планеты отправления. */
  private drawHohmann(): void {
    const sun = this.app.body('sun'); const s1 = this.relative(this.from); const s2 = this.relative(this.to);
    if (!sun || !s1 || !s2) return;
    const r1 = length(s1.r); const e2 = stateToElements(s2.r, s2.v, sun.spec.mu); const t = hohmannTransfer(sun.spec.mu, r1, e2.a);
    const h = normalize(cross(s1.r, s1.v)); const along = normalize(cross(h, s1.r)); const a = (r1 + e2.a) / 2; const speed = Math.sqrt(sun.spec.mu * (2 / r1 - 1 / a));
    this.app.scene.orbits.setPath({ id: 'transfer', points: sampleTrajectory({ r: s1.r, v: scale(along, speed) }, sun.spec.mu, t.duration), origin: 'sun', color: '#ffb648' });
    this.app.settings.update('overlays', { orbits: true });
    this.app.camera.setMode('overview');
    this.app.notify(L('Траектория Хохмана показана для старта сейчас: цель встретится только в окне запуска', 'The Hohmann path is shown for a departure now; the target will be there only in the launch window'), 'info');
  }

  private search(): void {
    const { app, windowFacts: f } = this; const sun = app.body('sun'); const s1 = this.relative(this.from); const s2 = this.relative(this.to);
    if (!sun || !s1 || !s2 || this.from === this.to) return;
    const mu = sun.spec.mu; const e1 = stateToElements(s1.r, s1.v, mu); const e2 = stateToElements(s2.r, s2.v, mu);
    if (!(e1.a > 0 && e2.a > 0)) return;
    const nominal = hohmannTransfer(mu, e1.a, e2.a).duration; const horizon = Math.min(synodicPeriod(e1.period, e2.period) * 1.1, 60 * 365.25 * DAY_S);
    const w = findWindow(s1, s2, mu, app.time.time, horizon, nominal);
    f.clear(); this.found = w;
    if (!w) { f.set(L('Окно запуска', 'Launch window'), L('не найдено', 'not found')); return; }
    f.set(L('Лучшее отправление', 'Best departure'), U.dateOnly(tdbToUtcMs(w.departure))); f.set(L('Прибытие', 'Arrival'), U.dateOnly(tdbToUtcMs(w.departure + w.tof))); f.set(L('В пути', 'Flight time'), U.duration(w.tof));
    f.set(L('v∞ отправления / C₃', 'Departure v∞ / C₃'), `${U.speed(w.vInfDeparture, 4)} / ${U.number(w.vInfDeparture ** 2, 4)} ${L('км²/с²', 'km²/s²')}`); f.set(L('v∞ прибытия', 'Arrival v∞'), U.speed(w.vInfArrival, 4));
    const start = propagateKepler(s1, mu, w.departure - app.time.time);
    app.scene.orbits.setPath({ id: 'window', points: sampleTrajectory({ r: start.r, v: w.v1 }, mu, w.tof), origin: 'sun', color: '#7fe0a8' });
    if (!f.root.parentElement?.querySelector('.launch')) f.root.after(el('div', { class: 'row launch' }, button(L('Перейти к дате и запустить зонд', 'Go to date and launch a probe'), () => void this.launchTransfer(), { class: 'primary' })));
  }

  /** Перенос в окно запуска и старт зонда с гелиоцентрической скоростью решения Ламберта. */
  private async launchTransfer(): Promise<void> {
    const w = this.found; const { app } = this;
    if (!w) return;
    app.time.setPaused(true);
    await app.seek(w.departure);
    // Положения планет к дате старта рассчитаны полной моделью: решение Ламберта уточняется по ним.
    await new Promise<void>((resolve) => { const check = (): void => { if (Math.abs((app.snapshot?.time ?? 0) - w.departure) < 1) { app.onFrame.delete(check); resolve(); } }; app.onFrame.add(check); });
    const sun = app.body('sun'); const home = app.body(this.from); const s1 = this.relative(this.from); const s2 = this.relative(this.to);
    if (!sun || !home || !s1 || !s2) return;
    const lambert = solveLambert(s1.r, propagateKepler(s2, sun.spec.mu, w.tof).r, w.tof, sun.spec.mu);
    if (!lambert) { app.notify(L('Не удалось рассчитать перелёт', 'The transfer could not be computed'), 'error'); return; }
    // Зонд стартует за сферой действия планеты, иначе её тяготение исказило бы переход.
    const vInf = sub(lambert.v1, s1.v); const outside = addScaled(home.position, normalize(vInf), home.spec.radius * 150);
    this.addProbe(outside, add(sun.velocity, lambert.v1), 'sun', `${bodyName(home.spec)} → ${bodyName(app.body(this.to)?.spec)}`);
    app.time.setRate(10 * DAY_S); app.time.setPaused(false);
    app.notify(L(`Зонд запущен, прибытие ${U.dateOnly(tdbToUtcMs(w.departure + w.tof))}`, `Probe launched, arrival ${U.dateOnly(tdbToUtcMs(w.departure + w.tof))}`), 'success');
  }

  private addProbe(position: Vec3, velocity: Vec3, parent: string, name: string): void {
    const { app } = this; let id = ''; do { this.probes++; id = `probe-${this.probes}`; } while (app.specs.some((s) => s.id === id));
    const spec: BodySpec = { id, name: `${L('Зонд', 'Probe')} ${this.probes}: ${name}`, kind: 'spacecraft', parent, mu: 0, radius: 0.005, color: '#e8eef5', areaToMass: PROBE_AREA_TO_MASS, appearance: 'cratered', custom: true, temperature: 280, spin: null };
    const state: State6 = [position.x, position.y, position.z, velocity.x, velocity.y, velocity.z];
    app.physics.add(spec, state); app.trailed.add(id);
  }

  private updateOrbits(): void {
    const b = this.app.selected; const f = this.orbitFacts; const lo = this.low.get(); const hi = this.high.get(); f.clear();
    if (!b || !(b.spec.mu > 0) || !Number.isFinite(lo + hi)) return;
    const t = hohmannTransfer(b.spec.mu, b.spec.radius + lo, b.spec.radius + hi);
    f.set(L('Тело', 'Body'), bodyName(b.spec)); f.set(L('Первый импульс', 'First burn'), U.speed(t.dv1, 4)); f.set(L('Второй импульс', 'Second burn'), U.speed(t.dv2, 4)); f.set(L('Всего ΔV', 'Total ΔV'), U.speed(t.total, 4)); f.set(L('Время перелёта', 'Transfer time'), U.duration(t.duration)); f.set(L('Эксцентриситет переходной орбиты', 'Transfer eccentricity'), U.fixed(Math.abs(hi - lo) / (2 * b.spec.radius + hi + lo), 4));
  }

  private updateAssist(): void {
    const b = this.app.body(this.assistBody); const f = this.assistFacts; const v = this.vInf.get(); const h = this.periapsis.get(); f.clear();
    if (!b || !Number.isFinite(v + h)) return;
    const r = gravityAssist(b.spec.mu, v, b.spec.radius + h);
    f.set(L('Поворот скорости', 'Turn angle'), `${U.fixed(r.turnAngle * RAD_TO_DEG, 2)}°`); f.set(L('Изменение скорости относительно Солнца', 'Heliocentric speed change'), `${L('до', 'up to')} ${U.speed(r.deltaV, 4)}`); f.set(L('Скорость в перицентре', 'Periapsis speed'), U.speed(r.periapsisSpeed, 4)); f.set(L('Прицельная дальность', 'Impact parameter'), U.distance(r.impactParameter, 4)); f.set(L('Эксцентриситет гиперболы', 'Hyperbola eccentricity'), U.fixed(r.e, 4));
  }

  /** Зонд пролетает позади планеты по её движению и получает прибавку скорости. */
  private launchFlyby(): void {
    const { app } = this; const b = app.body(this.assistBody); const primary = app.body(b?.spec.parent ?? null); const v = this.vInf.get(); const h = this.periapsis.get();
    if (!b || !Number.isFinite(v + h)) return;
    const orbital = primary ? sub(b.velocity, primary.velocity) : { x: 0, y: 1, z: 0 }; const outward = primary ? normalize(sub(b.position, primary.position)) : { x: 1, y: 0, z: 0 };
    const incoming = scale(rotateAround(outward, { x: 0, y: 0, z: 1 }, 25 * DEG), v); const normal = normalize(cross(orbital, outward));
    const distance = Math.min(b.spec.radius * 400, 0.05 * AU_KM);
    const s = hyperbolicApproach(b.spec.mu, incoming, b.spec.radius + h, scale(normal, -1), distance);
    this.addProbe(add(b.position, s.r), add(b.velocity, s.v), b.id, `${L('пролёт', 'flyby')} ${bodyName(b.spec)}`);
    const duration = (2 * distance) / v; app.scene.orbits.setPath({ id: 'assist', points: sampleTrajectory(s, b.spec.mu, duration), origin: b.id, color: '#7fe0a8' });
    app.select(b.id); app.time.setRate(Math.min(DAY_S * 2, duration / 25)); app.time.setPaused(false);
    app.notify(L('Зонд запущен на пролётную траекторию: следите за скоростью в инспекторе', 'Probe launched on a flyby: watch its speed in the inspector'), 'success');
  }

  close(): void { this.window.close(); }
}
