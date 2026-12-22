/**
 * Орбитальная механика: элементы Кеплера, распространение орбит, перелёты Хохмана,
 * задача Ламберта, гравитационные манёвры, сферы влияния.
 */
import { C2, G_KM, HALF_PI, SOLAR_CONSTANT, STEFAN_BOLTZMANN, TWO_PI, AU_KM } from '../constants';
import { add, addScaled, clamp, cross, dot, length, normalize, scale, sub, wrapTwoPi, type Vec3 } from '../utils/math';

export interface StateVector { r: Vec3; v: Vec3 }

/** Классические элементы орбиты. Углы в радианах, длины в километрах. */
export interface OrbitalElements {
  /** Большая полуось, км (отрицательна для гиперболы). */
  a: number;
  /** Эксцентриситет. */
  e: number;
  /** Наклонение. */
  i: number;
  /** Долгота восходящего узла Ω. */
  Omega: number;
  /** Аргумент перицентра ω. */
  omega: number;
  /** Средняя аномалия M. */
  M: number;
  /** Эпоха t₀, секунды TDB от J2000. */
  epoch: number;
  /** Гравитационный параметр притягивающей пары μ, км³/с². */
  mu: number;
}

export interface OrbitDescription extends OrbitalElements {
  /** Истинная аномалия, рад. */
  nu: number;
  /** Эксцентрическая (гиперболическая) аномалия, рад. */
  E: number;
  /** Среднее движение, рад/с. */
  n: number;
  /** Период, с (∞ для незамкнутой орбиты). */
  period: number;
  /** Расстояние в перицентре и апоцентре, км. */
  periapsis: number;
  apoapsis: number;
  /** Фокальный параметр, км. */
  p: number;
  /** Удельная орбитальная энергия, км²/с². */
  energy: number;
  /** Удельный момент импульса, км²/с. */
  h: Vec3;
  /** Единичные векторы: на перицентр (P) и вдоль движения в перицентре (Q). */
  P: Vec3;
  Q: Vec3;
}

const KEPLER_TOLERANCE = 1e-14;
const KEPLER_MAX_ITERATIONS = 60;
const CIRCULAR_LIMIT = 1e-11;
const PARABOLIC_BAND = 1e-9;

/** Решение уравнения Кеплера M = E − e·sin E для эллипса. */
export function solveKepler(M: number, e: number): number {
  const m = wrapTwoPi(M + Math.PI) - Math.PI;
  let E = m + e * Math.sin(m) * (1 + e * Math.cos(m));
  if (e > 0.8) E = m + 0.85 * e * Math.sign(Math.sin(m) || 1);
  let lo = m - e;
  let hi = m + e;
  for (let k = 0; k < KEPLER_MAX_ITERATIONS; k++) {
    const s = e * Math.sin(E);
    const c = e * Math.cos(E);
    const f = E - s - m;
    if (f > 0) hi = E; else lo = E;
    const f1 = 1 - c;
    // Метод Галлея с защитой делением отрезка пополам.
    let step = f / (f1 - (0.5 * f * s) / f1);
    let next = E - step;
    if (!(next >= lo && next <= hi)) { next = 0.5 * (lo + hi); step = E - next; }
    E = next;
    if (Math.abs(step) < KEPLER_TOLERANCE * Math.max(1, Math.abs(E))) break;
  }
  return E + (M - m);
}

/** Решение уравнения Кеплера M = e·sinh H − H для гиперболы. */
export function solveKeplerHyperbolic(M: number, e: number): number {
  let H = Math.asinh(M / e);
  for (let k = 0; k < KEPLER_MAX_ITERATIONS; k++) {
    const s = e * Math.sinh(H);
    const c = e * Math.cosh(H);
    const f = s - H - M;
    const f1 = c - 1;
    const step = f / (f1 - (0.5 * f * s) / f1);
    H -= step;
    if (Math.abs(step) < KEPLER_TOLERANCE * Math.max(1, Math.abs(H))) break;
  }
  return H;
}

/** Вектор состояния → полный набор элементов орбиты. */
export function stateToElements(r: Vec3, v: Vec3, mu: number, epoch = 0): OrbitDescription {
  const rm = length(r);
  const v2 = dot(v, v);
  const h = cross(r, v);
  const hm = length(h);
  const rv = dot(r, v);
  const eVec = sub(scale(r, v2 / mu - 1 / rm), scale(v, rv / mu));
  let e = length(eVec);
  const energy = v2 / 2 - mu / rm;
  const a = Math.abs(energy) < 1e-300 ? Infinity : -mu / (2 * energy);
  const p = (hm * hm) / mu;
  const W = hm > 0 ? scale(h, 1 / hm) : { x: 0, y: 0, z: 1 };
  const i = Math.acos(clamp(W.z, -1, 1));
  const node = { x: -W.y, y: W.x, z: 0 };
  const nodeLength = Math.hypot(node.x, node.y);
  const equatorial = nodeLength < 1e-12;
  const N = equatorial ? { x: 1, y: 0, z: 0 } : scale(node, 1 / nodeLength);
  const Omega = equatorial ? 0 : wrapTwoPi(Math.atan2(N.y, N.x));
  let P: Vec3;
  if (e < CIRCULAR_LIMIT) { e = Math.max(e, 0); P = N; } else P = scale(eVec, 1 / e);
  const Q = cross(W, P);
  const omega = wrapTwoPi(Math.atan2(dot(cross(N, P), W), dot(N, P)));
  const nu = Math.atan2(dot(r, Q), dot(r, P));
  let E: number;
  let M: number;
  let n: number;
  let period = Infinity;
  if (e < 1 - PARABOLIC_BAND) {
    E = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(nu), e + Math.cos(nu));
    M = wrapTwoPi(E - e * Math.sin(E));
    n = Math.sqrt(mu / (a * a * a));
    period = TWO_PI / n;
  } else if (e > 1 + PARABOLIC_BAND) {
    E = 2 * Math.atanh(clamp(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2), -1 + 1e-15, 1 - 1e-15));
    M = e * Math.sinh(E) - E;
    n = Math.sqrt(mu / (-a * a * a));
  } else {
    const D = Math.tan(nu / 2);
    E = D;
    M = D + (D * D * D) / 3;
    n = 2 * Math.sqrt(mu / (p * p * p));
  }
  return {
    a, e, i, Omega, omega, M, epoch, mu, nu, E, n, period, p, energy, h, P, Q,
    periapsis: p / (1 + e),
    apoapsis: e < 1 ? p / (1 - e) : Infinity,
  };
}

/** Единичные векторы орбитальной плоскости по углам Ω, i, ω. */
export function perifocalBasis(i: number, Omega: number, omega: number): { P: Vec3; Q: Vec3 } {
  const cO = Math.cos(Omega); const sO = Math.sin(Omega);
  const cw = Math.cos(omega); const sw = Math.sin(omega);
  const ci = Math.cos(i); const si = Math.sin(i);
  return {
    P: { x: cO * cw - sO * sw * ci, y: sO * cw + cO * sw * ci, z: sw * si },
    Q: { x: -cO * sw - sO * cw * ci, y: -sO * sw + cO * cw * ci, z: cw * si },
  };
}

/** Элементы орбиты → вектор состояния на момент t (секунды TDB). */
export function elementsToState(el: OrbitalElements, t = el.epoch): StateVector {
  const { P, Q } = perifocalBasis(el.i, el.Omega, el.omega);
  const { a, e, mu } = el;
  if (e < 1) {
    const n = Math.sqrt(mu / (a * a * a));
    const E = solveKepler(el.M + n * (t - el.epoch), e);
    const b = a * Math.sqrt(1 - e * e);
    const cE = Math.cos(E); const sE = Math.sin(E);
    const rate = n / (1 - e * cE);
    return {
      r: add(scale(P, a * (cE - e)), scale(Q, b * sE)),
      v: add(scale(P, -a * sE * rate), scale(Q, b * cE * rate)),
    };
  }
  const n = Math.sqrt(mu / (-a * a * a));
  const H = solveKeplerHyperbolic(el.M + n * (t - el.epoch), e);
  const b = -a * Math.sqrt(e * e - 1);
  const cH = Math.cosh(H); const sH = Math.sinh(H);
  const rate = n / (e * cH - 1);
  return {
    r: add(scale(P, a * (cH - e)), scale(Q, b * sH)),
    v: add(scale(P, a * sH * rate), scale(Q, b * cH * rate)),
  };
}

/** Функции Штумпфа c₂ и c₃. */
function stumpff(psi: number): { c2: number; c3: number } {
  if (psi > 1e-3) {
    const s = Math.sqrt(psi);
    return { c2: (1 - Math.cos(s)) / psi, c3: (s - Math.sin(s)) / (s * psi) };
  }
  if (psi < -1e-3) {
    const s = Math.sqrt(-psi);
    return { c2: (1 - Math.cosh(s)) / psi, c3: (Math.sinh(s) - s) / (s * -psi) };
  }
  return {
    c2: 1 / 2 - psi / 24 + (psi * psi) / 720 - (psi * psi * psi) / 40320,
    c3: 1 / 6 - psi / 120 + (psi * psi) / 5040 - (psi * psi * psi) / 362880,
  };
}

/**
 * Распространение состояния по невозмущённой орбите любого типа
 * (универсальные переменные, метод Лагерра — Конвея).
 */
export function propagateKepler(state: StateVector, mu: number, dt: number): StateVector {
  const { r, v } = state;
  if (dt === 0) return { r: { ...r }, v: { ...v } };
  const r0 = length(r);
  const sqrtMu = Math.sqrt(mu);
  const sigma = dot(r, v) / sqrtMu;
  const alpha = 2 / r0 - dot(v, v) / mu;
  let time = dt;
  if (alpha > 0) {
    const period = TWO_PI / (sqrtMu * alpha * Math.sqrt(alpha));
    time = dt - Math.trunc(dt / period) * period;
  }
  let chi = alpha > 0 ? sqrtMu * time * alpha : Math.sign(time) * Math.min(Math.abs(sqrtMu * time) / r0, Math.sqrt(1 / Math.max(-alpha, 1e-30)) * 30);
  let c2 = 0.5; let c3 = 1 / 6; let rNow = r0;
  const target = sqrtMu * time;
  const order = 5;
  for (let k = 0; k < 80; k++) {
    const chi2 = chi * chi;
    const psi = alpha * chi2;
    ({ c2, c3 } = stumpff(psi));
    const f = sigma * chi2 * c2 + (1 - alpha * r0) * chi2 * chi * c3 + r0 * chi - target;
    const f1 = sigma * chi * (1 - psi * c3) + (1 - alpha * r0) * chi2 * c2 + r0;
    const f2 = sigma * (1 - psi * c2) + (1 - alpha * r0) * chi * (1 - psi * c3);
    rNow = f1;
    const root = Math.sqrt(Math.abs((order - 1) * ((order - 1) * f1 * f1 - order * f * f2)));
    const step = (order * f) / (f1 + Math.sign(f1) * root);
    chi -= step;
    if (Math.abs(step) < 1e-13 * Math.max(1, Math.abs(chi))) break;
  }
  const chi2 = chi * chi;
  const psi = alpha * chi2;
  ({ c2, c3 } = stumpff(psi));
  rNow = sigma * chi * (1 - psi * c3) + (1 - alpha * r0) * chi2 * c2 + r0;
  const f = 1 - (chi2 / r0) * c2;
  const g = time - (chi2 * chi * c3) / sqrtMu;
  const gd = 1 - (chi2 / rNow) * c2;
  const fd = (sqrtMu / (rNow * r0)) * chi * (psi * c3 - 1);
  return {
    r: { x: f * r.x + g * v.x, y: f * r.y + g * v.y, z: f * r.z + g * v.z },
    v: { x: fd * r.x + gd * v.x, y: fd * r.y + gd * v.y, z: fd * r.z + gd * v.z },
  };
}

/**
 * Время до достижения расстояния distance при сближении (задача двух тел), с.
 * Возвращает Infinity, если перицентр выше заданного расстояния или тело удаляется навсегда.
 */
export function timeToRadius(r: Vec3, v: Vec3, mu: number, distance: number): number {
  const rm = length(r);
  if (rm <= distance) return 0;
  const v2 = dot(v, v);
  const rv = dot(r, v);
  const h2 = Math.max(0, rm * rm * v2 - rv * rv);
  const energy = v2 / 2 - mu / rm;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / (mu * mu)));
  const q = h2 / (mu * (1 + e));
  if (q >= distance) return Infinity;
  if (energy >= 0 && rv >= 0) return Infinity;
  if (energy < 0) {
    const a = -mu / (2 * energy);
    const n = Math.sqrt(mu / (a * a * a));
    const anomaly = (radius: number): number => {
      const E = Math.acos(clamp((1 - radius / a) / Math.max(e, 1e-12), -1, 1));
      return E - e * Math.sin(E);
    };
    const now = rv < 0 ? TWO_PI - anomaly(rm) : anomaly(rm);
    const contact = TWO_PI - anomaly(distance);
    return (contact - now) / n;
  }
  if (energy < 1e-12 * v2) {
    // Почти параболическое падение.
    const p = h2 / mu;
    const barker = (radius: number): number => {
      const D = Math.sqrt(Math.max(0, (2 * radius) / p - 1));
      return (Math.sqrt((p * p * p) / mu) / 2) * (D + (D * D * D) / 3);
    };
    return p > 1e-9 ? barker(rm) - barker(distance)
      : (Math.sqrt(2 / mu) / 3) * (rm ** 1.5 - distance ** 1.5);
  }
  const a = mu / (2 * energy);
  const n = Math.sqrt(mu / (a * a * a));
  const mean = (radius: number): number => {
    const H = Math.acosh(Math.max(1, (radius / a + 1) / Math.max(e, 1e-12)));
    return e * Math.sinh(H) - H;
  };
  return (mean(rm) - mean(distance)) / n;
}

// ─── Характерные величины ───────────────────────────────────────────────────
export const orbitalPeriod = (a: number, mu: number): number => TWO_PI * Math.sqrt((a * a * a) / mu);
export const circularSpeed = (mu: number, r: number): number => Math.sqrt(mu / r);
export const escapeSpeed = (mu: number, r: number): number => Math.sqrt((2 * mu) / r);
export const visViva = (mu: number, r: number, a: number): number => Math.sqrt(mu * (2 / r - 1 / a));
/** Синодический период, с. */
export const synodicPeriod = (p1: number, p2: number): number => Math.abs(1 / (1 / p1 - 1 / p2));
/** Радиус сферы Хилла, км. */
export const hillRadius = (a: number, e: number, mu: number, muPrimary: number): number => a * (1 - e) * Math.cbrt(mu / (3 * muPrimary));
/** Радиус сферы действия (Лаплас), км. */
export const sphereOfInfluence = (a: number, mu: number, muPrimary: number): number => a * (mu / muPrimary) ** 0.4;
/** Предел Роша, км: твёрдый и жидкий спутник. */
export function rocheLimit(radius: number, densityPrimary: number, densitySatellite: number): { rigid: number; fluid: number } {
  const k = Math.cbrt(densityPrimary / densitySatellite);
  return { rigid: 1.26 * radius * k, fluid: 2.44 * radius * k };
}
/** Равновесная температура, К. */
export const equilibriumTemperature = (distanceKm: number, bondAlbedo: number, luminosity = 1): number =>
  ((SOLAR_CONSTANT * luminosity * (1 - bondAlbedo) * (AU_KM / distanceKm) ** 2) / (4 * STEFAN_BOLTZMANN)) ** 0.25;

// ─── Перелёт Хохмана ────────────────────────────────────────────────────────
export interface HohmannTransfer {
  /** Большая полуось переходного эллипса, км. */
  a: number;
  e: number;
  /** Гелиоцентрические импульсы в начале и конце, км/с. */
  dv1: number;
  dv2: number;
  total: number;
  /** Время перелёта, с. */
  duration: number;
  /** Требуемый угол опережения цели в момент старта, рад (−π…π). */
  phaseAngle: number;
}

/** Двухимпульсный перелёт Хохмана между круговыми компланарными орбитами. */
export function hohmannTransfer(mu: number, r1: number, r2: number): HohmannTransfer {
  const a = (r1 + r2) / 2;
  const v1 = circularSpeed(mu, r1);
  const v2 = circularSpeed(mu, r2);
  const dv1 = visViva(mu, r1, a) - v1;
  const dv2 = v2 - visViva(mu, r2, a);
  const duration = Math.PI * Math.sqrt((a * a * a) / mu);
  const n2 = Math.sqrt(mu / (r2 * r2 * r2));
  return {
    a,
    e: Math.abs(r2 - r1) / (r1 + r2),
    dv1: Math.abs(dv1),
    dv2: Math.abs(dv2),
    total: Math.abs(dv1) + Math.abs(dv2),
    duration,
    phaseAngle: wrapTwoPi(Math.PI - n2 * duration + Math.PI) - Math.PI,
  };
}

export interface InterplanetaryTransfer extends HohmannTransfer {
  /** Скорости на бесконечности, км/с. */
  vInfDeparture: number;
  vInfArrival: number;
  /** Импульс ухода с опорной орбиты и торможения на орбиту цели, км/с. */
  departureBurn: number;
  captureBurn: number;
  missionTotal: number;
}

/** Импульс ухода с круговой орбиты радиуса rp на гиперболу с избытком vInf. */
export const oberthBurn = (mu: number, rp: number, vInf: number): number => Math.sqrt(vInf * vInf + (2 * mu) / rp) - Math.sqrt(mu / rp);

/** Межпланетный перелёт методом сшитых конических сечений. */
export function interplanetaryHohmann(
  muSun: number, r1: number, r2: number,
  departure: { mu: number; parkingRadius: number }, arrival: { mu: number; parkingRadius: number },
): InterplanetaryTransfer {
  const t = hohmannTransfer(muSun, r1, r2);
  const departureBurn = departure.mu > 0 ? oberthBurn(departure.mu, departure.parkingRadius, t.dv1) : t.dv1;
  const captureBurn = arrival.mu > 0 ? oberthBurn(arrival.mu, arrival.parkingRadius, t.dv2) : t.dv2;
  return { ...t, vInfDeparture: t.dv1, vInfArrival: t.dv2, departureBurn, captureBurn, missionTotal: departureBurn + captureBurn };
}

// ─── Задача Ламберта (алгоритм Иццо, 2015) ─────────────────────────────────
function lambertTof(x: number, lambda: number): number {
  const l2 = lambda * lambda;
  const dist = Math.abs(x - 1);
  if (dist > 0.01 && dist < 0.2) {
    const a = 1 / (1 - x * x);
    if (a > 0) {
      const alpha = 2 * Math.acos(x);
      const beta = 2 * Math.asin(Math.sqrt(l2 / a)) * (lambda < 0 ? -1 : 1);
      return (a * Math.sqrt(a) * (alpha - Math.sin(alpha) - (beta - Math.sin(beta)))) / 2;
    }
    const alpha = 2 * Math.acosh(x);
    const beta = 2 * Math.asinh(Math.sqrt(-l2 / a)) * (lambda < 0 ? -1 : 1);
    return (-a * Math.sqrt(-a) * (beta - Math.sinh(beta) - (alpha - Math.sinh(alpha)))) / 2;
  }
  const E = x * x - 1;
  const z = Math.sqrt(1 + l2 * E);
  if (dist <= 0.01) {
    // Окрестность параболы: гипергеометрический ряд Баттина.
    const eta = z - lambda * x;
    const s1 = 0.5 * (1 - lambda - x * eta);
    let sum = 1; let term = 1;
    for (let j = 0; j < 60; j++) {
      term *= ((3 + j) * (1 + j) * s1) / ((2.5 + j) * (j + 1));
      sum += term;
      if (Math.abs(term) < 1e-14) break;
    }
    return (eta * eta * eta * (4 / 3) * sum + 4 * lambda * eta) / 2;
  }
  const y = Math.sqrt(Math.abs(E));
  const g = x * z - lambda * E;
  const d = E < 0 ? Math.acos(clamp(g, -1, 1)) : Math.log(y * (z - lambda * x) + g);
  return (x - lambda * z - d / y) / E;
}

/**
 * Краевая задача: скорости, переводящие r1 в r2 за время tof (менее одного оборота).
 * prograde — движение против часовой стрелки относительно оси Z эклиптики.
 */
export function solveLambert(r1: Vec3, r2: Vec3, tof: number, mu: number, prograde = true): { v1: Vec3; v2: Vec3 } | null {
  if (tof <= 0) return null;
  const R1 = length(r1);
  const R2 = length(r2);
  const chord = length(sub(r2, r1));
  const s = (R1 + R2 + chord) / 2;
  const ir1 = scale(r1, 1 / R1);
  const ir2 = scale(r2, 1 / R2);
  let ih = cross(ir1, ir2);
  if (length(ih) < 1e-10) return null;
  ih = normalize(ih);
  const l2 = Math.max(0, 1 - chord / s);
  let lambda = Math.sqrt(l2);
  let it1: Vec3; let it2: Vec3;
  if (ih.z < 0) { lambda = -lambda; it1 = cross(ir1, ih); it2 = cross(ir2, ih); } else { it1 = cross(ih, ir1); it2 = cross(ih, ir2); }
  if (!prograde) { lambda = -lambda; it1 = scale(it1, -1); it2 = scale(it2, -1); }
  const l3 = lambda * lambda * lambda;
  const T = Math.sqrt((2 * mu) / (s * s * s)) * tof;
  const T00 = Math.acos(clamp(lambda, -1, 1)) + lambda * Math.sqrt(1 - l2);
  const T1 = (2 / 3) * (1 - l3);
  let x: number;
  if (T >= T00) x = -(T - T00) / (T - T00 + 4);
  else if (T <= T1) x = (T1 * (T1 - T)) / ((2 / 5) * (1 - l2 * l3) * T) + 1;
  else x = (T / T00) ** (Math.LN2 / Math.log(T1 / T00)) - 1;
  for (let k = 0; k < 20; k++) {
    const tNow = lambertTof(x, lambda);
    const umx2 = 1 - x * x;
    const y = Math.sqrt(1 - l2 * umx2);
    const d1 = (3 * tNow * x - 2 + (2 * l3 * x) / y) / umx2;
    const d2 = (3 * tNow + 5 * x * d1 + (2 * (1 - l2) * l3) / (y * y * y)) / umx2;
    const d3 = (7 * x * d2 + 8 * d1 - (6 * (1 - l2) * l2 * l3 * x) / y ** 5) / umx2;
    const delta = tNow - T;
    const next = x - (delta * (d1 * d1 - (delta * d2) / 2)) / (d1 * (d1 * d1 - delta * d2) + (d3 * delta * delta) / 6);
    const change = Math.abs(next - x);
    x = next;
    if (change < 1e-13) break;
  }
  if (!Number.isFinite(x)) return null;
  const gamma = Math.sqrt((mu * s) / 2);
  const rho = (R1 - R2) / chord;
  const sigma = Math.sqrt(Math.max(0, 1 - rho * rho));
  const y = Math.sqrt(1 - l2 + l2 * x * x);
  const vr1 = (gamma * (lambda * y - x - rho * (lambda * y + x))) / R1;
  const vr2 = (-gamma * (lambda * y - x + rho * (lambda * y + x))) / R2;
  const vt = gamma * sigma * (y + lambda * x);
  return {
    v1: add(scale(ir1, vr1), scale(it1, vt / R1)),
    v2: add(scale(ir2, vr2), scale(it2, vt / R2)),
  };
}

// ─── Гравитационный манёвр ──────────────────────────────────────────────────
export interface FlybyResult {
  /** Угол поворота вектора vInf, рад. */
  turnAngle: number;
  /** Модуль изменения гелиоцентрической скорости, км/с. */
  deltaV: number;
  /** Эксцентриситет гиперболы пролёта. */
  e: number;
  /** Прицельная дальность, км. */
  impactParameter: number;
  /** Скорость в перицентре, км/с. */
  periapsisSpeed: number;
}

/** Параметры пролётной гиперболы по избытку скорости и высоте перицентра. */
export function gravityAssist(mu: number, vInf: number, periapsis: number): FlybyResult {
  const e = 1 + (periapsis * vInf * vInf) / mu;
  const turnAngle = 2 * Math.asin(1 / e);
  return {
    e,
    turnAngle,
    deltaV: 2 * vInf * Math.sin(turnAngle / 2),
    impactParameter: periapsis * Math.sqrt(1 + (2 * mu) / (periapsis * vInf * vInf)),
    periapsisSpeed: Math.sqrt(vInf * vInf + (2 * mu) / periapsis),
  };
}

/**
 * Состояние аппарата на входящей ветви гиперболы с заданным перицентром.
 * Асимптота s выражается через базис перицентра: s = P/e + Q·√(1 − 1/e²), откуда находится P.
 */
export function hyperbolicApproach(
  mu: number, vInfVector: Vec3, periapsis: number, planeNormal: Vec3, distance: number,
): StateVector {
  const vInf = length(vInfVector);
  const s = scale(vInfVector, 1 / vInf);
  const w = normalize(sub(planeNormal, scale(s, dot(planeNormal, s))), { x: 0, y: 0, z: 1 });
  const { e } = gravityAssist(mu, vInf, periapsis);
  const P = addScaled(scale(s, 1 / e), cross(w, s), -Math.sqrt(1 - 1 / (e * e)));
  const Q = cross(w, P);
  const p = periapsis * (1 + e);
  const nu = -Math.acos(clamp((p / Math.max(distance, periapsis) - 1) / e, -1, 1));
  const radius = p / (1 + e * Math.cos(nu));
  const k = Math.sqrt(mu / p);
  return {
    r: add(scale(P, radius * Math.cos(nu)), scale(Q, radius * Math.sin(nu))),
    v: add(scale(P, -k * Math.sin(nu)), scale(Q, k * (e + Math.cos(nu)))),
  };
}

// ─── Приливы ────────────────────────────────────────────────────────────────
/** Приливное ускорение на поверхности тела радиуса radius от источника mu на расстоянии d, км/с². */
export const tidalAcceleration = (mu: number, radius: number, d: number): number => (2 * mu * radius) / (d * d * d);

/** Мощность приливного нагрева синхронного спутника, Вт (e² -приближение). */
export function tidalHeating(muPrimary: number, radiusKm: number, a: number, e: number, k2OverQ: number): number {
  const n = Math.sqrt(muPrimary / (a * a * a));
  const massKg = muPrimary / G_KM;
  const r5 = (radiusKm * 1000) ** 5;
  const a6 = (a * 1000) ** 6;
  const G = G_KM * 1e9;
  return ((21 / 2) * k2OverQ * G * massKg * massKg * r5 * n * e * e) / a6;
}

/** Время приливной синхронизации вращения, с. */
export function tidalLockingTime(
  a: number, radiusKm: number, massKg: number, muPrimary: number, k2: number, Q: number, omega: number, inertiaFactor = 0.4,
): number {
  const primaryMass = muPrimary / G_KM;
  const G = G_KM * 1e9;
  const inertia = inertiaFactor * massKg * (radiusKm * 1000) ** 2;
  return (Math.abs(omega) * (a * 1000) ** 6 * inertia * Q) / (3 * G * primaryMass ** 2 * k2 * (radiusKm * 1000) ** 5);
}

/** Радиус Шварцшильда, км. */
export const schwarzschildRadius = (mu: number): number => (2 * mu) / C2;

/** Точка на орбите с эксцентрической аномалией E относительно фокуса. */
export function pointOnOrbit(el: OrbitDescription, anomaly: number): Vec3 {
  if (el.e < 1) {
    const b = el.a * Math.sqrt(1 - el.e * el.e);
    return add(scale(el.P, el.a * (Math.cos(anomaly) - el.e)), scale(el.Q, b * Math.sin(anomaly)));
  }
  const b = -el.a * Math.sqrt(el.e * el.e - 1);
  return add(scale(el.P, el.a * (Math.cosh(anomaly) - el.e)), scale(el.Q, b * Math.sinh(anomaly)));
}

/** Угол траектории к местному горизонту, рад. */
export function flightPathAngle(r: Vec3, v: Vec3): number {
  return HALF_PI - Math.acos(clamp(dot(r, v) / (length(r) * length(v)), -1, 1));
}

/** Состояние на круговой орбите заданного радиуса, наклонённой к оси axis. */
export function circularOrbitState(mu: number, radius: number, axis: Vec3, inclination: number, phase = 0): StateVector {
  const w0 = normalize(axis, { x: 0, y: 0, z: 1 });
  const node = normalize(cross({ x: 0, y: 0, z: 1 }, w0), { x: 1, y: 0, z: 0 });
  const inPlane = cross(w0, node);
  const up = addScaled(scale(inPlane, Math.cos(inclination)), w0, Math.sin(inclination));
  const speed = circularSpeed(mu, radius);
  const c = Math.cos(phase); const s = Math.sin(phase);
  return {
    r: add(scale(node, radius * c), scale(up, radius * s)),
    v: add(scale(node, -speed * s), scale(up, speed * c)),
  };
}

/** μ однородного шара по радиусу (км) и плотности (кг/м³), км³/с². */
export const sphereMu = (radius: number, density: number): number => (4 / 3) * Math.PI * radius ** 3 * density * 1e9 * G_KM;
