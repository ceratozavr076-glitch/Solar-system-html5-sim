/**
 * Ориентация небесных тел: модели IAU WGCCRE, прецессия и нутация Земли,
 * произвольное вращение тел, созданных пользователем или изменённых ударом.
 */
import { ARCSEC, DAY_S, DEG, HALF_PI, OBLIQUITY_J2000_ARCSEC, TWO_PI } from '../constants';
import { IAU_ROTATION, type RotationModel } from '../data/rotation.generated';
import {
  EQUATORIAL_TO_ECLIPTIC, anyPerpendicular, basisMatrix, cross, mulMat, mulMatVec, normalize, polynomial, rotX, rotZ,
  scale, add, type Mat3, type Vec3,
} from '../utils/math';
import { centuries, earthRotationAngle, ut1DaysSinceJ2000 } from './TimeScales';

/** Свободное вращение вокруг фиксированной оси. */
export interface SpinState {
  /** Единичный вектор северного полюса в эклиптике J2000. */
  axis: Vec3;
  /** Угловая скорость, рад/с (знак — относительно оси). */
  rate: number;
  /** Фаза в эпоху, рад. */
  phase: number;
  /** Эпоха, секунды TDB. */
  epoch: number;
}

/** Матрица «тело → эклиптика J2000»: X — нулевой меридиан, Z — северный полюс. */
export function spinMatrix(spin: SpinState, t: number): Mat3 {
  const z = normalize(spin.axis, { x: 0, y: 0, z: 1 });
  const node = anyPerpendicular(z);
  const third = cross(z, node);
  const angle = (spin.phase + spin.rate * (t - spin.epoch)) % TWO_PI;
  const x = add(scale(node, Math.cos(angle)), scale(third, Math.sin(angle)));
  return basisMatrix(x, cross(z, x), z);
}

/**
 * Новое вращение с угловой скоростью omega, продолжающее текущую ориентацию m без скачка фазы.
 * Северный полюс сохраняет сторону, поэтому обратное вращение (Венера, Уран) не переворачивает тело.
 */
export function continueSpin(m: Mat3, omega: Vec3, epoch: number): SpinState {
  const pole: Vec3 = { x: m[2], y: m[5], z: m[8] };
  const speed = Math.hypot(omega.x, omega.y, omega.z);
  const sign = omega.x * pole.x + omega.y * pole.y + omega.z * pole.z < 0 ? -1 : 1;
  const axis = speed > 0 ? scale(omega, sign / speed) : pole;
  const node = anyPerpendicular(axis);
  const third = cross(axis, node);
  const phase = Math.atan2(m[0] * third.x + m[3] * third.y + m[6] * third.z, m[0] * node.x + m[3] * node.y + m[6] * node.z);
  return { axis, rate: sign * speed, phase, epoch };
}

/** Прямое восхождение, склонение полюса и угол W, рад. */
export function iauAngles(model: RotationModel, t: number): { ra: number; dec: number; w: number } {
  const T = centuries(t);
  const d = t / DAY_S;
  let ra = polynomial(model.ra, T);
  let dec = polynomial(model.dec, T);
  let w = polynomial(model.w, d);
  for (const [argument, cRa, cDec, cW] of model.terms) {
    const a = polynomial(argument, T) * DEG;
    ra += cRa * Math.sin(a);
    dec += cDec * Math.cos(a);
    w += cW * Math.sin(a);
  }
  return { ra: ra * DEG, dec: dec * DEG, w: (w % 360) * DEG };
}

function iauMatrix(model: RotationModel, t: number): Mat3 {
  const { ra, dec, w } = iauAngles(model, t);
  const toIcrf = mulMat(rotZ(ra + HALF_PI), mulMat(rotX(HALF_PI - dec), rotZ(w)));
  return mulMat(EQUATORIAL_TO_ECLIPTIC, toIcrf);
}

/** Главные члены нутации IAU 1980: [D, l', F, Ω (кратности), Δψ, Δε] — угловые секунды. */
const NUTATION_TERMS: readonly (readonly [number, number, number, number, number, number])[] = [
  [0, 0, 0, 1, -17.1996, 9.2025], [-2, 0, 2, 2, -1.3187, 0.5736], [0, 0, 2, 2, -0.2274, 0.0977],
  [0, 0, 0, 2, 0.2062, -0.0895], [0, 1, 0, 0, 0.1426, 0.0054], [-2, 1, 2, 2, -0.0517, 0.0224],
  [0, 0, 2, 1, -0.0386, 0.02], [-2, -1, 2, 2, 0.0217, -0.0095], [-2, 0, 2, 1, 0.0129, -0.007],
];

export interface EarthNutation { dPsi: number; dEps: number; meanObliquity: number }

/** Нутация в долготе и наклоне и средний наклон эклиптики к экватору, рад. */
export function earthNutation(T: number): EarthNutation {
  const D = (297.85036 + 445267.11148 * T) * DEG;
  const lp = (357.52772 + 35999.05034 * T) * DEG;
  const F = (93.27191 + 483202.017538 * T) * DEG;
  const Om = (125.04452 - 1934.136261 * T) * DEG;
  let dPsi = 0;
  let dEps = 0;
  for (const [cD, cM, cF, cO, sPsi, cEps] of NUTATION_TERMS) {
    const a = cD * D + cM * lp + cF * F + cO * Om;
    dPsi += sPsi * Math.sin(a);
    dEps += cEps * Math.cos(a);
  }
  const eps = OBLIQUITY_J2000_ARCSEC - 46.836769 * T - 0.0001831 * T * T + 0.0020034 * T * T * T;
  return { dPsi: dPsi * ARCSEC, dEps: dEps * ARCSEC, meanObliquity: eps * ARCSEC };
}

/** Матрица прецессии (IAU 2006): средний экватор даты → экватор J2000. */
export function precessionMatrix(T: number): Mat3 {
  const zeta = (2.650545 + (2306.083227 + (0.2988499 + 0.01801828 * T) * T) * T) * ARCSEC;
  const z = (-2.650545 + (2306.077181 + (1.0927348 + 0.01826837 * T) * T) * T) * ARCSEC;
  const theta = (2004.191903 + (-0.4294934 - 0.04182264 * T) * T) * T * ARCSEC;
  // Активный поворот на θ вокруг оси Y средней системы.
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const rotY: Mat3 = [c, 0, -s, 0, 1, 0, s, 0, c];
  const daily = mulMat(rotZ(z), mulMat(rotY, rotZ(zeta)));
  return [daily[0], daily[3], daily[6], daily[1], daily[4], daily[7], daily[2], daily[5], daily[8]];
}

/** Ориентация Земли с прецессией, нутацией и звёздным временем. */
export function earthMatrix(t: number): Mat3 {
  const T = centuries(t);
  const { dPsi, dEps, meanObliquity } = earthNutation(T);
  const gmst = earthRotationAngle(ut1DaysSinceJ2000(t))
    + (0.014506 + (4612.156534 + 1.3915817 * T) * T) * ARCSEC;
  const gast = gmst + dPsi * Math.cos(meanObliquity);
  // Истинный экватор даты → истинная эклиптика → средняя точка весны → средний экватор даты.
  const trueToMean = mulMat(rotX(meanObliquity), mulMat(rotZ(-dPsi), rotX(-(meanObliquity + dEps))));
  return mulMat(EQUATORIAL_TO_ECLIPTIC, mulMat(precessionMatrix(T), mulMat(trueToMean, rotZ(gast))));
}

/** Есть ли для тела модель вращения IAU. */
export const hasIauRotation = (id: string): boolean => id in IAU_ROTATION;

/** Ориентация тела каталога в момент t; spin перекрывает модель IAU. */
export function bodyMatrix(id: string, t: number, spin?: SpinState | null): Mat3 {
  if (spin) return spinMatrix(spin, t);
  if (id === 'earth') return earthMatrix(t);
  const model = IAU_ROTATION[id];
  if (model) return iauMatrix(model, t);
  return [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

/** Направление северного полюса (ось +Z тела) в эклиптике J2000. */
export function bodyPole(id: string, t: number, spin?: SpinState | null): Vec3 {
  if (spin) return normalize(spin.axis, { x: 0, y: 0, z: 1 });
  const m = bodyMatrix(id, t);
  return { x: m[2], y: m[5], z: m[8] };
}

/** Вектор угловой скорости вращения, рад/с. */
export function bodyAngularVelocity(id: string, t: number, spin?: SpinState | null): Vec3 {
  if (spin) return scale(normalize(spin.axis, { x: 0, y: 0, z: 1 }), spin.rate);
  const model = IAU_ROTATION[id];
  if (!model) return { x: 0, y: 0, z: 0 };
  return scale(bodyPole(id, t), ((model.w[1] ?? 0) * DEG) / DAY_S);
}

/** Точка поверхности (долгота, широта — рад; радиус — км) в осях эклиптики относительно центра тела. */
export const surfacePoint = (m: Mat3, lon: number, lat: number, r: number): Vec3 =>
  mulMatVec(m, { x: r * Math.cos(lat) * Math.cos(lon), y: r * Math.cos(lat) * Math.sin(lon), z: r * Math.sin(lat) });
