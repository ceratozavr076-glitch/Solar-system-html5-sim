/**
 * Векторная и матричная математика двойной точности.
 * Структура {x, y, z} совместима с THREE.Vector3, но все вычисления идут в float64.
 */
import { OBLIQUITY_J2000, TWO_PI } from '../constants';

export interface Vec3 { x: number; y: number; z: number }

/** Матрица 3×3 по строкам: [m00, m01, m02, m10, …]. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface Quat { x: number; y: number; z: number; w: number }

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
/** a + b·s */
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const negate = (a: Vec3): Vec3 => ({ x: -a.x, y: -a.y, z: -a.z });

/** Единичный вектор; для нулевого входа возвращает запасное направление. */
export function normalize(a: Vec3, fallback: Vec3 = { x: 1, y: 0, z: 0 }): Vec3 {
  const l = length(a);
  return l > 0 ? scale(a, 1 / l) : clone(fallback);
}

/** Угол между векторами, рад; устойчив при малых углах. */
export function angleBetween(a: Vec3, b: Vec3): number {
  return Math.atan2(length(cross(a, b)), dot(a, b));
}

/** Любой единичный вектор, перпендикулярный данному. */
export function anyPerpendicular(a: Vec3): Vec3 {
  const ref = Math.abs(a.z) < 0.9 * length(a) ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  return normalize(cross(ref, a));
}

/** Поворот вектора вокруг единичной оси (формула Родрига). */
export function rotateAround(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = dot(axis, v) * (1 - c);
  const w = cross(axis, v);
  return { x: v.x * c + w.x * s + axis.x * k, y: v.y * c + w.y * s + axis.y * k, z: v.z * c + w.z * s + axis.z * k };
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const saturate = (v: number): number => clamp(v, 0, 1);

export function smoothstep(lo: number, hi: number, v: number): number {
  const t = saturate((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

/** Плавный разгон и торможение пятого порядка: нулевые скорость и ускорение на концах. */
export const easeInOut = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Приведение угла к диапазону [0, 2π). */
export function wrapTwoPi(a: number): number {
  const r = a % TWO_PI;
  return r < 0 ? r + TWO_PI : r;
}

/** Приведение угла к диапазону [−π, π). */
export function wrapPi(a: number): number {
  return wrapTwoPi(a + Math.PI) - Math.PI;
}

/** Сферическая интерполяция направлений (единичные векторы). */
export function slerpDirection(a: Vec3, b: Vec3, t: number): Vec3 {
  const angle = angleBetween(a, b);
  if (angle < 1e-9) return clone(b);
  let axis = cross(a, b);
  if (length(axis) < 1e-12) axis = anyPerpendicular(a);
  return rotateAround(a, normalize(axis), angle * t);
}

// ─── Матрицы 3×3 ────────────────────────────────────────────────────────────
export const IDENTITY3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Активный поворот вокруг оси X. */
export function rotX(a: number): Mat3 {
  const c = Math.cos(a); const s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
/** Активный поворот вокруг оси Z. */
export function rotZ(a: number): Mat3 {
  const c = Math.cos(a); const s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export function mulMat(a: Mat3, b: Mat3): Mat3 {
  const r = new Array<number>(9) as Mat3;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  }
  return r;
}

export const mulMatVec = (m: Mat3, v: Vec3): Vec3 => ({
  x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
  y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
  z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
});

export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

/** Матрица, столбцы которой — заданные базисные векторы. */
export const basisMatrix = (x: Vec3, y: Vec3, z: Vec3): Mat3 => [x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z];

/** Кватернион поворота, соответствующий ортогональной матрице. */
export function quatFromMat3(m: Mat3): Quat {
  const trace = m[0] + m[4] + m[8];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return { w: 0.25 / s, x: (m[7] - m[5]) * s, y: (m[2] - m[6]) * s, z: (m[3] - m[1]) * s };
  }
  if (m[0] > m[4] && m[0] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[4] - m[8]);
    return { w: (m[7] - m[5]) / s, x: 0.25 * s, y: (m[1] + m[3]) / s, z: (m[2] + m[6]) / s };
  }
  if (m[4] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[4] - m[0] - m[8]);
    return { w: (m[2] - m[6]) / s, x: (m[1] + m[3]) / s, y: 0.25 * s, z: (m[5] + m[7]) / s };
  }
  const s = 2 * Math.sqrt(1 + m[8] - m[0] - m[4]);
  return { w: (m[3] - m[1]) / s, x: (m[2] + m[6]) / s, y: (m[5] + m[7]) / s, z: 0.25 * s };
}

export function mat3FromQuat(q: Quat): Mat3 {
  const { x, y, z, w } = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

export const mulQuat = (a: Quat, b: Quat): Quat => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});

export function normalizeQuat(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export const conjugate = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

export const quatFromAxisAngle = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(angle / 2) };
};

/** Сферическая интерполяция поворотов по кратчайшей дуге. */
export function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const s = d < 0 ? -1 : 1;
  d = Math.abs(d);
  let ka = 1 - t;
  let kb = t;
  if (d < 0.99995) {
    const th = Math.acos(d);
    const inv = 1 / Math.sin(th);
    ka = Math.sin((1 - t) * th) * inv;
    kb = Math.sin(t * th) * inv;
  }
  kb *= s;
  return normalizeQuat({ x: a.x * ka + b.x * kb, y: a.y * ka + b.y * kb, z: a.z * ka + b.z * kb, w: a.w * ka + b.w * kb });
}

/**
 * Ориентация камеры (ось взгляда −Z, верх +Y) по направлению взгляда и вектору «вверх».
 */
export function lookRotation(forward: Vec3, up: Vec3): Quat {
  const f = normalize(forward);
  let r = cross(f, up);
  if (length(r) < 1e-9) r = anyPerpendicular(f);
  r = normalize(r);
  const u = cross(r, f);
  return normalizeQuat(quatFromMat3(basisMatrix(r, u, negate(f))));
}

// ─── Астрономические системы координат ─────────────────────────────────────
const EQ_TO_ECL = rotX(-OBLIQUITY_J2000);
const ECL_TO_EQ = rotX(OBLIQUITY_J2000);
export const EQUATORIAL_TO_ECLIPTIC: Mat3 = EQ_TO_ECL;
/** ICRF (экватор J2000) → эклиптика J2000. */
export const equatorialToEcliptic = (v: Vec3): Vec3 => mulMatVec(EQ_TO_ECL, v);
/** Эклиптика J2000 → ICRF. */
export const eclipticToEquatorial = (v: Vec3): Vec3 => mulMatVec(ECL_TO_EQ, v);

/** Единичный вектор по сферическим координатам (долгота, широта), рад. */
export const fromSpherical = (lon: number, lat: number, r = 1): Vec3 => ({
  x: r * Math.cos(lat) * Math.cos(lon),
  y: r * Math.cos(lat) * Math.sin(lon),
  z: r * Math.sin(lat),
});

/** Сферические координаты вектора: долгота [0, 2π), широта, расстояние. */
export function toSpherical(v: Vec3): { lon: number; lat: number; r: number } {
  const r = length(v);
  return { lon: wrapTwoPi(Math.atan2(v.y, v.x)), lat: r > 0 ? Math.atan2(v.z, Math.hypot(v.x, v.y)) : 0, r };
}

// ─── Прочее ─────────────────────────────────────────────────────────────────
/** Воспроизводимый генератор случайных чисел (mulberry32). */
export function createRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Случайное направление, равномерное по сфере. */
export function randomDirection(rnd: () => number): Vec3 {
  const z = rnd() * 2 - 1;
  const a = rnd() * TWO_PI;
  const s = Math.sqrt(1 - z * z);
  return { x: s * Math.cos(a), y: s * Math.sin(a), z };
}

/** Детерминированный хеш строки для начальных чисел генератора. */
export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Значение многочлена по возрастающим степеням (схема Горнера). */
export function polynomial(coefficients: readonly number[], x: number): number {
  let r = 0;
  for (let i = coefficients.length - 1; i >= 0; i--) r = r * x + coefficients[i];
  return r;
}

/** Экспоненциальное сглаживание, не зависящее от частоты кадров. */
export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));
