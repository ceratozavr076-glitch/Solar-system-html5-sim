/** Интегратор, законы сохранения, релятивистские эффекты, октодерево, приливы и торможение. */
import { describe, expect, it } from 'vitest';
import { AU_KM, C2, DAY_S, ENERGY_DRIFT_LIMIT, GM_SUN, G_KM, JULIAN_YEAR_S, RAD_TO_ARCSEC } from '../constants';
import type { State6 } from '../core/BodySystem';
import { BarnesHutTree } from '../core/Octree';
import { Integrator } from '../core/Integrator';
import { lagrangePoints } from '../core/Lagrange';
import { circularSpeed, stateToElements } from '../core/OrbitalMechanics';
import { atmosphericDensity, DENSITY_PROFILES } from '../core/Atmospheres';
import { PhysicsEngine, spinFromPeriod } from '../core/PhysicsEngine';
import { gravitationalRedshift, lightDeflection, periapsisAdvancePerCentury, properTimeRate } from '../core/Relativity';
import { buildSystem } from '../core/SystemFactory';
import { TimeController } from '../core/TimeController';
import type { BodySpec, SchemeName } from '../core/types';
import { createRandom, length, sub, wrapPi, type Vec3 } from '../utils/math';

const spec = (id: string, mu: number, radius = 1, extra: Partial<BodySpec> = {}): BodySpec => ({ id, name: id, kind: 'planet', mu, radius, ...extra });
const vec = (s: ArrayLike<number>, o: number): Vec3 => ({ x: s[o], y: s[o + 1], z: s[o + 2] });
const relative = (e: PhysicsEngine, states: Float64Array, a: string, b: string) => {
  const i = e.system.indexOf(a) * 6; const j = e.system.indexOf(b) * 6;
  return { r: sub(vec(states, i), vec(states, j)), v: sub(vec(states, i + 3), vec(states, j + 3)) };
};

describe('законы сохранения', () => {
  it('полная система за 100 лет: дрейф энергии меньше 1e-9, импульс сохраняется точно', () => {
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine();
    engine.load(bodies, time);
    let worst = 0;
    for (let year = 5; year <= 100; year += 5) {
      engine.advanceTo(time + year * JULIAN_YEAR_S);
      const d = engine.diagnostics();
      // maxEnergyDrift — наибольшее отклонение по всем шагам, а не только в точках опроса.
      worst = Math.max(worst, d.maxEnergyDrift);
      expect(d.momentumDrift).toBeLessThan(1e-12);
      expect(d.angularMomentumDrift).toBeLessThan(1e-8);
    }
    expect(worst).toBeLessThan(ENERGY_DRIFT_LIMIT);
  }, 240_000);

  it('Солнце и планеты за 1000 лет: дрейф энергии меньше 1e-9, орбиты устойчивы', () => {
    const keep = new Set(['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']);
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine();
    engine.load(bodies.filter((b) => keep.has(b.spec.id)), time);
    let worst = 0;
    let states = engine.advanceTo(time).snapshot.states;
    const before = stateToElements(...Object.values(relative(engine, states, 'earth', 'sun')) as [Vec3, Vec3], GM_SUN);
    for (let year = 100; year <= 1000; year += 100) {
      states = engine.advanceTo(time + year * JULIAN_YEAR_S).snapshot.states;
      worst = Math.max(worst, engine.diagnostics().maxEnergyDrift);
    }
    const { r, v } = relative(engine, states, 'earth', 'sun');
    const after = stateToElements(r, v, GM_SUN);
    expect(worst).toBeLessThan(ENERGY_DRIFT_LIMIT);
    expect(Math.abs(after.a / before.a - 1)).toBeLessThan(2e-4);
    expect(after.e).toBeLessThan(0.02);
  }, 240_000);

  it('схемы симметричны: шаг −H отменяет шаг H', () => {
    for (const scheme of ['wisdomHolman', 'yoshida4'] as SchemeName[]) {
      const { bodies, time } = buildSystem('start2019');
      const engine = new PhysicsEngine({ scheme, tides: false });
      engine.load(bodies, time);
      const start = engine.system.save(new Float64Array(bodies.length * 6)).slice();
      const integrator = new Integrator(engine.system, engine.forces);
      for (let k = 0; k < 5; k++) { engine.forces.prepare(time); integrator.step(DAY_S, scheme, 1); integrator.step(-DAY_S, scheme, 1); }
      const back = engine.system.save(new Float64Array(bodies.length * 6));
      for (const id of ['earth', 'moon', 'io', 'mimas', 'halley']) {
        const i = engine.system.indexOf(id) * 6;
        expect(length(sub(vec(start, i), vec(back, i))), `${scheme} ${id}`).toBeLessThan(0.05);
      }
    }
  });

  it('обратный ход времени возвращает систему в исходное состояние', () => {
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine({ tides: false });
    engine.load(bodies, time);
    const start = engine.advanceTo(time).snapshot.states;
    engine.advanceTo(time + 100 * DAY_S);
    const back = engine.advanceTo(time).snapshot.states;
    for (const id of ['earth', 'moon', 'io', 'titan', 'mimas']) {
      const i = engine.system.indexOf(id) * 6;
      // За 100 суток Ио проходит 1,5·10⁸ км.
      expect(length(sub(vec(start, i), vec(back, i))), id).toBeLessThan(2);
    }
  });

  it('частота кадров не влияет на траекторию', () => {
    const run = (frames: number): Float64Array => {
      const { bodies, time } = buildSystem('start2019');
      const engine = new PhysicsEngine();
      engine.load(bodies, time);
      let s = new Float64Array();
      for (let k = 1; k <= frames; k++) s = engine.advanceTo(time + (3.3 * DAY_S * k) / frames).snapshot.states as Float64Array<ArrayBuffer>;
      return s;
    };
    const a = run(1); const b = run(97);
    for (let i = 0; i < a.length; i += 6) expect(length(sub(vec(a, i), vec(b, i)))).toBeLessThan(1e-3);
  });
});

describe('общая теория относительности', () => {
  it('перигелий Меркурия смещается на 43″ за столетие', () => {
    const { bodies, time } = buildSystem('j2000');
    const mercury = bodies.filter((b) => b.spec.id === 'sun' || b.spec.id === 'mercury').map((b) => ({ ...b, spec: { ...b.spec, zonal: undefined } }));
    const perihelion = (relativity: boolean): number => {
      const engine = new PhysicsEngine({ relativity });
      engine.load(mercury, time);
      const angle = (years: number): number => {
        const { snapshot } = engine.advanceTo(time + years * JULIAN_YEAR_S);
        const { r, v } = relative(engine, snapshot.states, 'mercury', 'sun');
        const el = stateToElements(r, v, GM_SUN + 22031.87);
        return Math.atan2(el.P.y, el.P.x);
      };
      // Усреднение по обороту убирает периодическую часть оскулирующих элементов.
      const mean = (year: number): number => { let s = 0; const a0 = angle(year); for (let k = 0; k < 24; k++) s += wrapPi(angle(year + (k / 24) * 0.2408467) - a0); return a0 + s / 24; };
      const first = mean(0);
      return wrapPi(mean(50) - first) * RAD_TO_ARCSEC * 2;
    };
    expect(perihelion(true)).toBeCloseTo(42.98, 0);
    expect(Math.abs(perihelion(false))).toBeLessThan(0.3);
    expect(periapsisAdvancePerCentury(GM_SUN, 0.387098 * AU_KM, 0.20563)).toBeCloseTo(42.98, 1);
  });
  it('отклонение света у края Солнца 1,75″, красное смещение Солнца 2,12e-6', () => {
    expect(lightDeflection(GM_SUN, 695700) * RAD_TO_ARCSEC).toBeCloseTo(1.75, 2);
    expect(gravitationalRedshift(GM_SUN, 695700) * 1e6).toBeCloseTo(2.12, 1);
  });
  it('часы спутника GPS спешат на 38 мкс в сутки', () => {
    const mu = 398600.44; const r = 26561.75;
    const satellite = properTimeRate(mu / r, circularSpeed(mu, r));
    const ground = properTimeRate(mu / 6371, 0.4651);
    expect((satellite - ground) * DAY_S * 1e6).toBeCloseTo(38.5, 0);
    expect(properTimeRate(C2, 0)).toBe(0);
  });
});

describe('октодерево Барнса — Хата', () => {
  it('ускорения совпадают с прямым суммированием в пределах 0,5 %', () => {
    const n = 1500; const rnd = createRandom(7);
    const x = new Float64Array(n); const y = new Float64Array(n); const z = new Float64Array(n); const mu = new Float64Array(n);
    const ids = new Int32Array(n).map((_, i) => i);
    for (let i = 0; i < n; i++) { x[i] = rnd() * 1000; y[i] = rnd() * 1000; z[i] = rnd() * 400; mu[i] = rnd(); }
    const tree = new BarnesHutTree(0.5);
    tree.build(ids, n, x, y, z, mu);
    let error = 0; let norm = 0;
    const out = new Float64Array(4);
    for (let i = 0; i < n; i += 7) {
      out.fill(0);
      tree.accelerate(x[i], y[i], z[i], i, x, y, z, mu, out);
      let ax = 0; let ay = 0; let az = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const dx = x[j] - x[i]; const dy = y[j] - y[i]; const dz = z[j] - z[i]; const r2 = dx * dx + dy * dy + dz * dz;
        const k = mu[j] / (r2 * Math.sqrt(r2)); ax += k * dx; ay += k * dy; az += k * dz;
      }
      error += (out[0] - ax) ** 2 + (out[1] - ay) ** 2 + (out[2] - az) ** 2; norm += ax * ax + ay * ay + az * az;
    }
    expect(Math.sqrt(error / norm)).toBeLessThan(5e-3);
  });
  it('совпадающие координаты не приводят к зацикливанию', () => {
    const n = 20; const same = new Float64Array(n).fill(5); const mu = new Float64Array(n).fill(1);
    const tree = new BarnesHutTree(0.5);
    tree.build(new Int32Array(n).map((_, i) => i), n, same, same, same, mu);
    const out = new Float64Array(4);
    tree.accelerate(0, 0, 0, -1, same, same, same, mu, out);
    expect(out[0]).toBeGreaterThan(0);
  });
});

describe('диссипативные силы', () => {
  const earth = spec('earth', 398600.4355, 6371, { zonal: { refRadius: 6378.137, j2: 1.0826e-3 }, tide: { k2: 0.3, lag: 638 } });
  it('приливы удаляют Луну на 3,8 см в год', () => {
    const { bodies, time } = buildSystem('start2019');
    const pair = bodies.filter((b) => b.spec.id === 'earth' || b.spec.id === 'moon');
    const semiMajor = (tides: boolean): number => {
      const engine = new PhysicsEngine({ tides, relativity: false });
      engine.load(pair, time);
      const { snapshot } = engine.advanceTo(time + 40 * JULIAN_YEAR_S);
      const { r, v } = relative(engine, snapshot.states, 'moon', 'earth');
      return stateToElements(r, v, 398600.4355 + 4902.8).a;
    };
    const rate = ((semiMajor(true) - semiMajor(false)) / 40) * 1e5;
    expect(rate).toBeGreaterThan(2.5);
    expect(rate).toBeLessThan(5.5);
  });
  it('спутник в верхней атмосфере снижается, выше неё — нет', () => {
    const semiMajor = (altitude: number, drag: boolean): number => {
      const engine = new PhysicsEngine({ drag });
      const r = 6371 + altitude;
      engine.load([
        { spec: earth, state: [0, 0, 0, 0, 0, 0] },
        { spec: spec('sat', 0, 0.002, { kind: 'spacecraft', areaToMass: 0.01 }), state: [r, 0, 0, 0, circularSpeed(398600.4355, r) * 0.6, circularSpeed(398600.4355, r) * 0.8] },
      ], 0);
      const { snapshot } = engine.advanceTo(2 * DAY_S);
      const s = relative(engine, snapshot.states, 'sat', 'earth');
      return stateToElements(s.r, s.v, 398600.4355).a;
    };
    expect(semiMajor(300, false) - semiMajor(300, true)).toBeGreaterThan(1);
    expect(Math.abs(semiMajor(1500, false) - semiMajor(1500, true))).toBeLessThan(1e-3);
  });
  it('спутник вокруг планеты без звезды сохраняет орбиту', () => {
    const engine = new PhysicsEngine({ drag: false, oblateness: false, tides: false, relativity: false });
    const r = 7000;
    engine.load([
      { spec: earth, state: [0, 0, 0, 0, 0, 0] },
      { spec: spec('sat', 0, 0.002, { kind: 'spacecraft' }), state: [r, 0, 0, 0, circularSpeed(398600.4355, r) * 1.05, 0] },
    ], 0);
    const { snapshot } = engine.advanceTo(30 * DAY_S);
    const s = relative(engine, snapshot.states, 'sat', 'earth');
    const el = stateToElements(s.r, s.v, 398600.4355);
    expect(el.periapsis).toBeCloseTo(r, 1);
  });
  it('торможение соответствует прошедшему времени при любом разбиении на шаги', () => {
    // Круговая орбита на высоте 400 км: da/dt = −(C_d·A/m)·ρ·√(μa) при неподвижной атмосфере.
    const still = { ...earth, zonal: undefined, spin: { axis: { x: 0, y: 0, z: 1 }, rate: 0, phase: 0, epoch: 0 } };
    const r = 6771;
    const engine = new PhysicsEngine({ oblateness: false, tides: false, relativity: false });
    engine.load([
      { spec: still, state: [0, 0, 0, 0, 0, 0] },
      { spec: spec('sat', 0, 0.002, { kind: 'spacecraft', areaToMass: 0.02 }), state: [r, 0, 0, 0, circularSpeed(398600.4355, r), 0] },
    ], 0);
    const { snapshot } = engine.advanceTo(DAY_S);
    const s = relative(engine, snapshot.states, 'sat', 'earth');
    const loss = r - stateToElements(s.r, s.v, 398600.4355).a;
    const expected = 2 * 0.02 * atmosphericDensity(DENSITY_PROFILES.earth, 400) * Math.sqrt(398600.4355e9 * 6771e3) * DAY_S * 1e-3;
    expect(loss / expected).toBeGreaterThan(0.95);
    expect(loss / expected).toBeLessThan(1.1);
  });
  it('приливы приводят вращение близкого спутника к захвату 1:1', () => {
    const engine = new PhysicsEngine({ relativity: false, oblateness: false });
    const r = 24000; const mu = 5;
    const period = (2 * Math.PI * Math.sqrt(r ** 3 / (398600.4355 + mu))) / 3600;
    engine.load([
      { spec: earth, state: [0, 0, 0, 0, 0, 0] },
      { spec: spec('m', mu, 300, { kind: 'moon', tide: { k2: 0.3, lag: 3 }, spin: spinFromPeriod({ x: 0, y: 0, z: 1 }, period / 3) }), state: [r, 0, 0, 0, circularSpeed(398600.4355 + mu, r), 0] },
    ], 0);
    const rate = (): number => (engine.system.specs[1].spin!.rate * period * 3600) / (2 * Math.PI);
    expect(rate()).toBeCloseTo(3, 6);
    engine.advanceTo(JULIAN_YEAR_S);
    const middle = rate();
    engine.advanceTo(15 * JULIAN_YEAR_S);
    expect(middle).toBeLessThan(2.5);
    expect(middle).toBeGreaterThan(1.1);
    expect(rate()).toBeCloseTo(1, 1);
  });
  it('пылинка приближается к Солнцу из-за эффекта Пойнтинга — Робертсона', () => {
    const run = (radiation: boolean): number => {
      const engine = new PhysicsEngine({ radiation, relativity: false });
      engine.load([
        { spec: spec('sun', GM_SUN, 695700, { kind: 'star' }), state: [0, 0, 0, 0, 0, 0] },
        { spec: spec('dust', 0, 1e-7, { kind: 'spacecraft', areaToMass: 20 }), state: [AU_KM, 0, 0, 0, circularSpeed(GM_SUN, AU_KM) * Math.sqrt(1 - 0.0153), 0] },
      ], 0);
      const { snapshot } = engine.advanceTo(3 * JULIAN_YEAR_S);
      const s = relative(engine, snapshot.states, 'dust', 'sun');
      const h = { x: s.r.y * s.v.z - s.r.z * s.v.y, y: s.r.z * s.v.x - s.r.x * s.v.z, z: s.r.x * s.v.y - s.r.y * s.v.x };
      return length(h);
    };
    expect(run(true)).toBeLessThan(run(false) * (1 - 1e-5));
  });
});

describe('точки Лагранжа', () => {
  it('L1 и L2 системы Солнце — Земля в 1,49 и 1,50 млн км, L4 образует равносторонний треугольник', () => {
    const points = lagrangePoints(GM_SUN, 403503, { x: AU_KM, y: 0, z: 0 }, { x: 0, y: 29.78, z: 0 });
    expect((AU_KM - points.L1.x) / 1e6).toBeCloseTo(1.49, 1);
    expect((points.L2.x - AU_KM) / 1e6).toBeCloseTo(1.5, 1);
    expect(points.L3.x / AU_KM).toBeCloseTo(-1, 3);
    expect(length(points.L4)).toBeCloseTo(length(sub(points.L4, { x: AU_KM, y: 0, z: 0 })), 0);
    expect(points.L4.y).toBeGreaterThan(0);
  });
  it('троянец у L4 Юпитера остаётся рядом 200 лет', () => {
    const { bodies, time } = buildSystem('start2019');
    const keep = bodies.filter((b) => ['sun', 'jupiter', 'saturn'].includes(b.spec.id));
    const sun = keep[0].state; const jup = keep[1].state;
    const r = sub(vec(jup, 0), vec(sun, 0)); const v = sub(vec(jup, 3), vec(sun, 3));
    const c = Math.cos(Math.PI / 3); const s = Math.sin(Math.PI / 3);
    const state: State6 = [sun[0] + r.x * c - r.y * s, sun[1] + r.x * s + r.y * c, sun[2] + r.z, sun[3] + v.x * c - v.y * s, sun[4] + v.x * s + v.y * c, sun[5] + v.z];
    const engine = new PhysicsEngine();
    engine.load([...keep, { spec: spec('trojan', 0, 5, { kind: 'comet' }), state }], time);
    for (let y = 10; y <= 200; y += 10) {
      const { snapshot } = engine.advanceTo(time + y * JULIAN_YEAR_S);
      const a = relative(engine, snapshot.states, 'trojan', 'sun').r; const b = relative(engine, snapshot.states, 'jupiter', 'sun').r;
      const lead = wrapPi(Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
      expect(Math.abs(lead - Math.PI / 3)).toBeLessThan(0.6);
    }
  });
});

describe('управление временем', () => {
  it('скорость ограничена диапазоном 0,001x…1e6x, пауза и обратный ход работают', () => {
    const t = new TimeController(0);
    t.setRate(1e9); expect(t.rate).toBe(1e6);
    t.setRate(1e-9); expect(t.rate).toBe(1e-3);
    t.setRate(3600); t.setDirection(-1);
    expect(t.target(0.05)).toBeCloseTo(-180, 9);
    t.togglePause(); expect(t.target(0.05)).toBe(0);
    t.togglePause(); t.stepRate(1); expect(t.rate).toBe(21600);
    t.setRealtime(true); expect(t.direction).toBe(1); expect(t.target(1)).toBeGreaterThan(8e8);
  });
  it('масса из μ согласована с гравитационной постоянной', () => expect(398600.4355 / G_KM).toBeCloseTo(5.9722e24, -21));
});
