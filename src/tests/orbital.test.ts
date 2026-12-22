/** Орбитальная механика, шкалы времени, вращение тел, точность относительно JPL Horizons. */
import { describe, expect, it } from 'vitest';
import { AU_KM, ARCSEC, C_LIGHT, DAY_S, DEG, GM_SUN, JD_UNIX_EPOCH, JULIAN_CENTURY_S, RAD_TO_ARCSEC } from '../constants';
import { PhysicsEngine } from '../core/PhysicsEngine';
import {
  circularSpeed, elementsToState, gravityAssist, hillRadius, hohmannTransfer, hyperbolicApproach, propagateKepler, solveKepler,
  solveKeplerHyperbolic, solveLambert, stateToElements, tidalHeating, timeToRadius,
} from '../core/OrbitalMechanics';
import { bodyMatrix, bodyPole, earthNutation } from '../core/Rotation';
import { buildSystem } from '../core/SystemFactory';
import { deltaT, tdbToUtcMs, utcMsToTdb } from '../core/TimeScales';
import { CATALOG } from '../data/bodies';
import { STATES_2019_07_15, STATES_J2000 } from '../data/ephemeris.generated';
import { angleBetween, eclipticToEquatorial, length, sub, toSpherical, wrapPi, type Vec3 } from '../utils/math';
import fixtures from './fixtures/horizons.json';

type Six = readonly number[];
const states = fixtures.states as unknown as Record<string, Record<string, Six>>;
const sky = fixtures.astrometric20190715 as unknown as Record<string, { ra: number; dec: number; distanceAu: number }>;
const position = (s: ArrayLike<number>, o = 0): Vec3 => ({ x: s[o], y: s[o + 1], z: s[o + 2] });
const jdUtcToTdb = (jd: number): number => utcMsToTdb((jd - JD_UNIX_EPOCH) * DAY_S * 1000);

describe('уравнение Кеплера', () => {
  it('решается с машинной точностью для любых эксцентриситетов', () => {
    for (const e of [0, 0.0167, 0.2, 0.6, 0.9, 0.967, 0.999]) {
      for (let m = -7; m <= 7; m += 0.37) {
        const E = solveKepler(m, e);
        expect(Math.abs(E - e * Math.sin(E) - m)).toBeLessThan(5e-14 * Math.max(1, Math.abs(m)) + 1e-14);
      }
    }
  });
  it('решается для гипербол', () => {
    for (const e of [1.05, 1.5, 3.36, 6]) for (const m of [-40, -1, 0.01, 2, 90]) {
      const H = solveKeplerHyperbolic(m, e);
      expect(Math.abs(e * Math.sinh(H) - H - m) / Math.max(1, Math.abs(m))).toBeLessThan(1e-13);
    }
  });
});

describe('элементы орбиты', () => {
  it('преобразование «состояние → элементы → состояние» обратимо', () => {
    for (const id of ['mercury', 'earth', 'pluto', 'eris', 'halley', 'halebopp', 'borisov']) {
      const s = STATES_2019_07_15[id]; const c = STATES_2019_07_15.sun;
      const r = sub(position(s), position(c)); const v = sub(position(s, 3), position(c, 3));
      const el = stateToElements(r, v, GM_SUN);
      const back = elementsToState(el);
      expect(length(sub(back.r, r)) / length(r)).toBeLessThan(1e-11);
      expect(length(sub(back.v, v)) / length(v)).toBeLessThan(1e-11);
    }
  });
  it('совпадает со справочными элементами планет на J2000', () => {
    const el = (id: string) => {
      const s = STATES_J2000[id]; const c = STATES_J2000.sun;
      return stateToElements(sub(position(s), position(c)), sub(position(s, 3), position(c, 3)), GM_SUN);
    };
    expect(el('mercury').a / AU_KM).toBeCloseTo(0.387098, 4);
    expect(el('mercury').e).toBeCloseTo(0.20563, 4);
    expect(el('mars').i / DEG).toBeCloseTo(1.8497, 3);
    expect(el('jupiter').a / AU_KM).toBeCloseTo(5.2044, 1);
    expect(el('borisov').e).toBeGreaterThan(3.3);
  });
  it('аналитическое распространение совпадает с элементами для эллипса и гиперболы', () => {
    for (const id of ['mercury', 'halley', 'borisov']) {
      const s = STATES_2019_07_15[id]; const c = STATES_2019_07_15.sun;
      const st = { r: sub(position(s), position(c)), v: sub(position(s, 3), position(c, 3)) };
      const el = stateToElements(st.r, st.v, GM_SUN);
      for (const days of [-900, -3, 0.5, 40, 2500]) {
        const a = propagateKepler(st, GM_SUN, days * DAY_S);
        const b = elementsToState(el, days * DAY_S);
        expect(length(sub(a.r, b.r)) / length(a.r)).toBeLessThan(2e-9);
      }
    }
  });
});

describe('перелёты и манёвры', () => {
  it('перелёт Хохмана Земля — Марс', () => {
    const t = hohmannTransfer(GM_SUN, AU_KM, 1.523679 * AU_KM);
    expect(t.dv1).toBeCloseTo(2.945, 2);
    expect(t.dv2).toBeCloseTo(2.649, 2);
    expect(t.duration / DAY_S).toBeCloseTo(258.9, 0);
    expect(t.phaseAngle / DEG).toBeCloseTo(44.3, 0);
  });
  it('низкая орбита — геостационар: 3,94 км/с', () => {
    expect(hohmannTransfer(398600.4418, 6563, 42164).total).toBeCloseTo(3.94, 1);
  });
  it('задача Ламберта восстанавливает скорость на орбите', () => {
    const s = STATES_2019_07_15.mars; const c = STATES_2019_07_15.sun;
    const st = { r: sub(position(s), position(c)), v: sub(position(s, 3), position(c, 3)) };
    for (const days of [30, 120, 250, 500]) {
      const end = propagateKepler(st, GM_SUN, days * DAY_S);
      const sol = solveLambert(st.r, end.r, days * DAY_S, GM_SUN);
      expect(sol).not.toBeNull();
      expect(length(sub(sol!.v1, st.v))).toBeLessThan(1e-7);
      expect(length(sub(sol!.v2, end.v))).toBeLessThan(1e-7);
    }
  });
  it('гравитационный манёвр у Юпитера: угол поворота и подлётная гипербола согласованы', () => {
    const mu = 126686531.9; const f = gravityAssist(mu, 10, 200000);
    expect(f.turnAngle / DEG).toBeCloseTo(119.4, 0);
    const s = hyperbolicApproach(mu, { x: 10, y: 0, z: 0 }, 200000, { x: 0, y: 0, z: 1 }, 5e7);
    const el = stateToElements(s.r, s.v, mu);
    expect(el.periapsis).toBeCloseTo(200000, 0);
    expect(Math.sqrt(2 * el.energy)).toBeCloseTo(10, 6);
    expect(angleBetween(s.v, { x: 1, y: 0, z: 0 }) / DEG).toBeLessThan(2);
  });
  it('сфера Хилла Земли около 1,5 млн км, время падения Луны — 4,8 суток', () => {
    expect(hillRadius(AU_KM, 0.0167, 398600.4, GM_SUN) / 1e6).toBeCloseTo(1.47, 1);
    const fall = timeToRadius({ x: 384400, y: 0, z: 0 }, { x: 0, y: 1e-9, z: 0 }, 403503, 1);
    expect(fall / DAY_S).toBeCloseTo(4.8, 1);
  });
  it('приливный нагрев Ио — порядка 10¹⁴ Вт', () => {
    const power = tidalHeating(126686531.9, 1821.5, 421800, 0.0041, 0.015);
    expect(power).toBeGreaterThan(5e13);
    expect(power).toBeLessThan(2e14);
  });
  it('первая космическая скорость Земли', () => expect(circularSpeed(398600.44, 6378.137)).toBeCloseTo(7.905, 3));
});

describe('шкалы времени и вращение', () => {
  it('UTC ↔ TDB обратимы, ΔT верна', () => {
    for (const iso of ['1850-06-01', '1969-07-20', '2000-01-01', '2019-07-15', '2026-12-22']) {
      const ms = Date.parse(`${iso}T00:00:00Z`);
      expect(Math.abs(tdbToUtcMs(utcMsToTdb(ms)) - ms)).toBeLessThan(0.05);
    }
    expect(deltaT(Date.UTC(2019, 6, 15))).toBeCloseTo(69.184, 6);
    expect(deltaT(Date.UTC(1900, 0, 1))).toBeCloseTo(-2.8, 0);
  });
  it('наклоны осей: Земля 23,4°, Венера и Уран вращаются обратно', () => {
    const tilt = (id: string): number => {
      const c = STATES_J2000.sun; const s = STATES_J2000[id];
      const el = stateToElements(sub(position(s), position(c)), sub(position(s, 3), position(c, 3)), GM_SUN);
      const spin = bodyMatrix(id, 60); const before = bodyMatrix(id, 0);
      // Ось собственного вращения по правилу правой руки: поворот нулевого меридиана за минуту.
      const x0 = { x: before[0], y: before[3], z: before[6] }; const x1 = { x: spin[0], y: spin[3], z: spin[6] };
      const axis = { x: x0.y * x1.z - x0.z * x1.y, y: x0.z * x1.x - x0.x * x1.z, z: x0.x * x1.y - x0.y * x1.x };
      return angleBetween(axis, el.h) / DEG;
    };
    expect(tilt('earth')).toBeCloseTo(23.44, 1);
    expect(tilt('mars')).toBeCloseTo(25.19, 1);
    expect(tilt('venus')).toBeGreaterThan(177);
    expect(tilt('uranus')).toBeCloseTo(97.8, 0);
  });
  it('прецессия смещает полюс мира на 20″ в год, нутация достигает 17″', () => {
    const a = bodyPole('earth', 0); const b = bodyPole('earth', JULIAN_CENTURY_S);
    expect((angleBetween(a, b) / ARCSEC) / 100).toBeCloseTo(20.04, 0);
    let max = 0;
    for (let y = 0; y < 19; y += 0.05) max = Math.max(max, Math.abs(earthNutation(y / 100).dPsi / ARCSEC));
    expect(max).toBeGreaterThan(16.5);
    expect(max).toBeLessThan(19.5);
  });
  it('Гринвич в полдень 21 марта обращён к Солнцу, Луна повёрнута к Земле нулевым меридианом', () => {
    const t = jdUtcToTdb(fixtures.epochsUtcJd['2020-07-15T00:00Z']);
    const s = states.sun['2020-07-15T00:00Z']; const e = states.earth['2020-07-15T00:00Z']; const m = states.moon['2020-07-15T00:00Z'];
    const lon = (id: string, from: Six, to: Six): number => {
      const q = bodyMatrix(id, t); const d = sub(position(to), position(from));
      return Math.atan2(q[1] * d.x + q[4] * d.y + q[7] * d.z, q[0] * d.x + q[3] * d.y + q[6] * d.z);
    };
    // 00:00 UTC: Солнце над линией перемены дат (уравнение времени ±4°).
    expect(Math.abs(wrapPi(lon('earth', e, s) - Math.PI)) / DEG).toBeLessThan(4.5);
    expect(Math.abs(lon('moon', m, e)) / DEG).toBeLessThan(8.5);
  });
});

describe('соответствие JPL Horizons', () => {
  it('начальное состояние 15.07.2019: все 30 тел в пределах 1″', () => {
    const { bodies, time } = buildSystem('start2019');
    expect(tdbToUtcMs(time)).toBeCloseTo(Date.UTC(2019, 6, 15), 0);
    const engine = new PhysicsEngine();
    engine.load(bodies, time);
    const { snapshot } = engine.advanceTo(time);
    const at = (id: string): Vec3 => position(snapshot.states, engine.system.indexOf(id) * 6);
    const primary = CATALOG.filter((b) => b.primary);
    expect(primary).toHaveLength(30);
    const earth = at('earth');
    for (const b of primary) {
      if (b.id === 'earth') { expect(length(sub(earth, position(STATES_2019_07_15.earth)))).toBeLessThan(1); continue; }
      const ref = sky[b.id];
      // Horizons выдаёт астрометрическое место: тело видно там, где оно было в момент излучения света.
      // Движок рассчитывает это прошлое положение обратным интегрированием.
      let seen = at(b.id);
      for (let k = 0; k < 3; k++) {
        const back = new PhysicsEngine();
        back.load(bodies, time);
        const past = back.advanceTo(time - length(sub(seen, earth)) / C_LIGHT).snapshot.states;
        seen = position(past, back.system.indexOf(b.id) * 6);
      }
      const { lon, lat, r } = toSpherical(eclipticToEquatorial(sub(seen, earth)));
      const dRa = wrapPi(lon - ref.ra * DEG) * Math.cos(lat) * RAD_TO_ARCSEC;
      const dDec = (lat - ref.dec * DEG) * RAD_TO_ARCSEC;
      expect(Math.hypot(dRa, dDec), b.id).toBeLessThan(0.05);
      expect(Math.abs(r / AU_KM - ref.distanceAu) * AU_KM, `${b.id}, расстояние`).toBeLessThan(5);
    }
  });
  it('через год планеты — в пределах 0,1″, Луна — 5 км; через 7 лет планеты — 1″', () => {
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine();
    engine.load(bodies, time);
    const planets = ['sun', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'ceres', 'vesta', 'pallas', 'eris', 'makemake', 'haumea'];
    for (const [key, limit] of [['2020-07-15T00:00Z', 0.1], ['2026-12-22T00:00Z', 1]] as const) {
      const { snapshot } = engine.advanceTo(jdUtcToTdb(fixtures.epochsUtcJd[key]));
      const at = (id: string): Vec3 => position(snapshot.states, engine.system.indexOf(id) * 6);
      for (const id of planets) {
        const model = sub(at(id), at('earth')); const real = sub(position(states[id][key]), position(states.earth[key]));
        expect(angleBetween(model, real) * RAD_TO_ARCSEC, `${id} ${key}`).toBeLessThan(limit);
      }
      const moon = length(sub(sub(at('moon'), at('earth')), sub(position(states.moon[key]), position(states.earth[key]))));
      expect(moon).toBeLessThan(5);
    }
  });
  it('солнечное затмение 8 апреля 2024: Луна проходит точно перед Солнцем', () => {
    const { bodies, time } = buildSystem('start2019');
    const engine = new PhysicsEngine();
    engine.load(bodies, time);
    const { snapshot } = engine.advanceTo(jdUtcToTdb(fixtures.epochsUtcJd['2024-04-08T18:17:16Z']));
    const at = (id: string): Vec3 => position(snapshot.states, engine.system.indexOf(id) * 6);
    const separation = angleBetween(sub(at('moon'), at('earth')), sub(at('sun'), at('earth')));
    // Наименьшее расстояние тени от центра Земли γ = 0,343 земного радиуса ≈ 0,35°·(параллакс).
    expect(separation / DEG).toBeLessThan(0.4);
  });
});
