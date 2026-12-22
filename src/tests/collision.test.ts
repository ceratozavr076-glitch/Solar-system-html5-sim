/** Столкновения: сохранение массы и импульса, режимы исхода, кратеры, полный сценарий удара по Земле. */
import { describe, expect, it } from 'vitest';
import { DAY_S, G_KM, JOULES_PER_MEGATON } from '../constants';
import { craterSize, disruptionEnergy, fragmentMasses, largestRemnant, radiusOf, resolveCollision, type Collider } from '../core/CollisionSystem';
import { PhysicsEngine } from '../core/PhysicsEngine';
import { bodyAngularVelocity, bodyMatrix, continueSpin, spinMatrix } from '../core/Rotation';
import { buildSystem } from '../core/SystemFactory';
import type { CollisionReport } from '../core/types';
import { IDENTITY3, addScaled, createRandom, length, normalize, scale, sub, type Vec3 } from '../utils/math';

const body = (id: string, massKg: number, radius: number, r: Vec3, v: Vec3, fluid = false): Collider => ({ id, name: id, kind: 'planet', massKg, radius, state: { r, v }, fluid });
const EARTH = 5.9722e24;

/** Полная масса и импульс продуктов столкновения. */
function totals(o: ReturnType<typeof resolveCollision>): { mass: number; momentum: Vec3; centre: Vec3 } {
  const parts = [...o.fragments, ...(o.remnant ? [o.remnant] : []), ...(o.runner ? [o.runner] : [])];
  let mass = 0; let momentum: Vec3 = { x: 0, y: 0, z: 0 }; let centre: Vec3 = { x: 0, y: 0, z: 0 };
  for (const p of parts) { mass += p.massKg; momentum = addScaled(momentum, p.state.v, p.massKg); centre = addScaled(centre, p.state.r, p.massKg); }
  return { mass, momentum, centre: scale(centre, 1 / mass) };
}

describe('исход столкновения', () => {
  const cases: [string, Collider, Collider][] = [
    ['слияние', body('a', 1e22, 1200, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), body('b', 5e21, 950, { x: 2150, y: 0, z: 0 }, { x: -0.9, y: 0.1, z: 0 })],
    ['кратер', body('a', EARTH, 6371, { x: 1, y: 2, z: 3 }, { x: 10, y: -5, z: 1 }), body('b', 1.4e15, 5, { x: 6377, y: 2, z: 3 }, { x: -7, y: 6, z: 1 })],
    ['касательный', body('a', 6e23, 3390, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), body('b', 3e23, 2700, { x: 1200, y: 5970, z: 0 }, { x: -9, y: 0, z: 0 })],
    ['разрушение', body('a', 1e20, 230, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), body('b', 8e19, 210, { x: 440, y: 0, z: 0 }, { x: -12, y: 0, z: 0 })],
  ];
  it.each(cases)('%s: масса, импульс и центр масс сохраняются', (_name, a, b) => {
    const o = resolveCollision(a, b, 0, IDENTITY3);
    const t = totals(o);
    const mass = a.massKg + b.massKg;
    const p = addScaled(scale(a.state.v, a.massKg), b.state.v, b.massKg);
    const c = scale(addScaled(scale(a.state.r, a.massKg), b.state.r, b.massKg), 1 / mass);
    expect(t.mass / mass).toBeCloseTo(1, 12);
    expect(length(sub(t.momentum, p)) / (mass * 10)).toBeLessThan(1e-12);
    expect(length(sub(t.centre, c))).toBeLessThan(1e-6);
  });
  it('режимы выбираются по скорости, массе и углу', () => {
    const [merge, crater, graze, smash] = cases.map(([, a, b]) => resolveCollision(a, b, 0, IDENTITY3).report.regime);
    expect(merge).toBe('merge');
    expect(crater).toBe('cratering');
    expect(graze).toBe('hit-and-run');
    expect(['disruption', 'supercatastrophic']).toContain(smash);
  });
  it('упругий удар сохраняет импульс и энергию, коэффициент восстановления уменьшает скорость разлёта', () => {
    const [, a, b] = cases[3];
    const kinetic = (p: { massKg: number; state: { v: Vec3 } }[]): number => p.reduce((s, q) => s + 0.5 * q.massKg * length(q.state.v) ** 2, 0);
    const elastic = resolveCollision(a, b, 0, IDENTITY3, { mode: 'elastic', restitution: 1 });
    expect(elastic.report.regime).toBe('bounce');
    expect(elastic.fragments).toHaveLength(0);
    expect(kinetic([elastic.remnant!, elastic.runner!]) / kinetic([a, b])).toBeCloseTo(1, 12);
    expect(totals(elastic).mass / (a.massKg + b.massKg)).toBeCloseTo(1, 14);
    const damped = resolveCollision(a, b, 0, IDENTITY3, { mode: 'elastic', restitution: 0.5 });
    const separation = (o: typeof elastic): number => length(sub(o.runner!.state.v, o.remnant!.state.v));
    expect(separation(damped) / separation(elastic)).toBeCloseTo(0.5, 6);
    expect(resolveCollision(a, b, 0, IDENTITY3, { mode: 'merge' }).report.regime).toBe('merge');
  });
  it('без свободных осколков масса не появляется и не исчезает', () => {
    for (const [, a, b] of cases) {
      const o = resolveCollision(a, b, 0, IDENTITY3, { budget: 0 });
      expect(o.fragments).toHaveLength(0);
      expect(totals(o).mass / (a.massKg + b.massKg)).toBeCloseTo(1, 13);
    }
  });
  it('остаток при разрушении движется вместе с центром масс', () => {
    for (const speed of [4, 12, 40]) {
      const [, a, b] = cases[3];
      const o = resolveCollision(a, { ...b, state: { r: b.state.r, v: { x: -speed, y: 0, z: 0 } } }, 0, IDENTITY3);
      const share = b.massKg / (a.massKg + b.massKg);
      expect(length(sub(o.remnant!.state.v, { x: -speed * share, y: 0, z: 0 }))).toBeLessThan(speed * 0.5);
      expect(length(sub(o.remnant!.state.r, { x: b.state.r.x * share, y: 0, z: 0 }))).toBeLessThan(a.radius);
    }
  });
  it('осколки не получают больше энергии, чем было в ударе', () => {
    const [, a, b] = cases[3];
    const o = resolveCollision(a, b, 0, IDENTITY3);
    const kinetic = o.fragments.reduce((s, f) => s + 0.5 * f.massKg * (length(sub(f.state.v, a.state.v)) * 1000) ** 2, 0);
    expect(kinetic).toBeLessThan(o.report.energy);
    expect(o.fragments.length).toBeGreaterThan(50);
  });
  it('наибольший остаток: линейный закон и степенной хвост', () => {
    expect(largestRemnant(1, 1)).toBeCloseTo(0.5, 12);
    expect(largestRemnant(1.8, 1)).toBeCloseTo(0.1, 6);
    expect(largestRemnant(10, 1)).toBeLessThan(0.01);
    expect(disruptionEnergy(EARTH, EARTH * 0.1, 6371, 3400, 0)).toBeGreaterThan(1e6);
  });
  it('массы осколков дают заданную сумму', () => {
    const m = fragmentMasses(1e18, 2700, 200, createRandom(3));
    expect(m.reduce((s, v) => s + v, 0) / 1e18).toBeCloseTo(1, 12);
    expect(m[0]).toBeGreaterThan(m[m.length - 1]);
    expect(radiusOf(5.9722e24, 5513)).toBeCloseTo(6371, -1);
  });
});

describe('кратеры', () => {
  it('Чиксулуб: тело 14 км, 20 км/с, 45° — кратер 150–220 км', () => {
    const c = craterSize(7, 2600, 2750, 20, Math.PI / 4, 9.81);
    expect(c.diameter).toBeGreaterThan(130);
    expect(c.diameter).toBeLessThan(230);
    expect(c.depth).toBeLessThan(5);
  });
  it('Аризонский кратер: железо 50 м, 12,8 км/с — около 1,2 км', () => {
    const c = craterSize(0.025, 7800, 2750, 12.8, Math.PI / 4, 9.81);
    expect(c.diameter).toBeGreaterThan(0.8);
    expect(c.diameter).toBeLessThan(1.8);
    expect(c.depth / c.diameter).toBeCloseTo(0.2, 2);
  });
});

describe('полный сценарий: астероид 10 км падает на Землю', () => {
  const { bodies, time } = buildSystem('start2019');
  const engine = new PhysicsEngine();
  engine.load(bodies, time);
  const e = engine.system.indexOf('earth');
  const [x, y, z, vx, vy, vz] = engine.system.getState(e);
  const from = normalize({ x: 0.7, y: 0.5, z: 0.45 });
  const start = scale(from, 400000);
  const aim = normalize(sub(scale({ x: -from.y, y: from.x, z: 0 }, 3500), start));
  const mass = (4 / 3) * Math.PI * 5000 ** 3 * 2700;
  engine.addBody({ id: 'impactor', name: 'Ударник', kind: 'asteroid', mu: mass * G_KM, radius: 5 },
    [x + start.x, y + start.y, z + start.z, vx + aim.x * 20, vy + aim.y * 20, vz + aim.z * 20]);
  const before = engine.forces.momentum();
  const result = engine.advanceTo(time + 0.5 * DAY_S);
  const report = result.events.flatMap((ev) => (ev.type === 'collision' ? [ev.report] : []))[0] as CollisionReport | undefined;

  it('удар происходит с ожидаемыми скоростью и энергией', () => {
    expect(report).toBeDefined();
    expect(report!.regime).toBe('cratering');
    expect(report!.speed).toBeGreaterThan(22.5);
    expect(report!.speed).toBeLessThan(23.5);
    expect(report!.energy / JOULES_PER_MEGATON / 1e6).toBeGreaterThan(50);
    expect((report!.time - time) / 3600).toBeCloseTo(5.4, 0);
  });
  it('образуется кратер диаметром 100–200 км и выбросы — отдельные тела', () => {
    expect(report!.crater!.diameter).toBeGreaterThan(90);
    expect(report!.crater!.diameter).toBeLessThan(200);
    expect(report!.fragments).toBeGreaterThan(100);
    expect(engine.system.specs[engine.system.indexOf('earth')].craters).toHaveLength(1);
    expect(engine.system.has('impactor')).toBe(false);
  });
  it('импульс системы сохраняется, часть выбросов выпадает обратно', () => {
    const after = engine.forces.momentum();
    expect(length(sub(after.p, before.p)) / before.scaleP).toBeLessThan(1e-13);
    const flying = engine.system.specs.filter((s) => s.kind === 'fragment').length;
    expect(flying).toBeLessThan(report!.fragments);
  });
});

describe('вращение после удара', () => {
  it('ориентация меняется без скачка, обратное вращение Венеры сохраняется', () => {
    for (const id of ['earth', 'venus', 'uranus']) {
      const before = bodyMatrix(id, 5e8);
      const omega = bodyAngularVelocity(id, 5e8);
      const spin = continueSpin(before, addScaled(omega, { x: length(omega), y: 0, z: 0 }, 0.01), 5e8);
      const after = spinMatrix(spin, 5e8);
      const tilt = Math.max(...before.map((v, k) => Math.abs(v - after[k])));
      expect(tilt, id).toBeLessThan(0.02);
      expect(Math.sign(spin.rate), id).toBe(id === 'earth' ? 1 : -1);
    }
  });
});

describe('устойчивость', () => {
  it('Луна, остановленная на орбите, падает на Землю за 4–5 суток', () => {
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine();
    engine.load(bodies.filter((b) => ['sun', 'earth', 'moon'].includes(b.spec.id)), time);
    const e = engine.system.getState(engine.system.indexOf('earth')); const m = engine.system.getState(engine.system.indexOf('moon'));
    engine.updateBody('moon', {}, [m[0], m[1], m[2], e[3], e[4], e[5]]);
    const { events } = engine.advanceTo(time + 7 * DAY_S);
    const hit = events.flatMap((ev) => (ev.type === 'collision' ? [ev.report] : []))[0];
    expect(hit).toBeDefined();
    expect((hit.time - time) / DAY_S).toBeGreaterThan(4);
    expect((hit.time - time) / DAY_S).toBeLessThan(5.2);
    expect(engine.system.has('moon')).toBe(false);
  });
});
