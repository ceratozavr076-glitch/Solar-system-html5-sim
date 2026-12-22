/**
 * Шкалы времени: UTC ↔ TT ↔ TDB.
 * Время симуляции — секунды TDB от эпохи J2000.0 (как в эфемеридах JPL).
 */
import { DAY_S, JD_J2000, JD_UNIX_EPOCH, JULIAN_CENTURY_S, TT_MINUS_TAI, TWO_PI } from '../constants';
import { polynomial } from '../utils/math';

/** Таблица секунд координации: [начало действия (UTC, мс), TAI − UTC]. */
const LEAP_SECONDS: readonly (readonly [number, number])[] = ([
  [1972, 1, 10], [1972, 7, 11], [1973, 1, 12], [1974, 1, 13], [1975, 1, 14], [1976, 1, 15], [1977, 1, 16],
  [1978, 1, 17], [1979, 1, 18], [1980, 1, 19], [1981, 7, 20], [1982, 7, 21], [1983, 7, 22], [1985, 7, 23],
  [1988, 1, 24], [1990, 1, 25], [1991, 1, 26], [1992, 7, 27], [1993, 7, 28], [1994, 7, 29], [1996, 1, 30],
  [1997, 7, 31], [1999, 1, 32], [2006, 1, 33], [2009, 1, 34], [2012, 7, 35], [2015, 7, 36], [2017, 1, 37],
] as const).map(([y, m, s]) => [Date.UTC(y, m - 1, 1), s] as const);

const J2000_UNIX_MS = (JD_J2000 - JD_UNIX_EPOCH) * DAY_S * 1000;

/** Участки аппроксимации ΔT = TT − UT (Espenak & Meeus 2006): [год конца, опорный год, делитель, коэффициенты]. */
const DELTA_T_SEGMENTS: readonly (readonly [number, number, number, readonly number[]])[] = [
  [-500, 1820, 100, [-20, 0, 32]],
  [500, 0, 100, [10583.6, -1014.41, 33.78311, -5.952053, -0.1798452, 0.022174192, 0.0090316521]],
  [1600, 1000, 100, [1574.2, -556.01, 71.23472, 0.319781, -0.8503463, -0.005050998, 0.0083572073]],
  [1700, 1600, 1, [120, -0.9808, -0.01532, 1 / 7129]],
  [1800, 1700, 1, [8.83, 0.1603, -0.0059285, 0.00013336, -1 / 1174000]],
  [1860, 1800, 1, [13.72, -0.332447, 0.0068612, 0.0041116, -0.00037436, 0.0000121272, -0.0000001699, 0.000000000875]],
  [1900, 1860, 1, [7.62, 0.5737, -0.251754, 0.01680668, -0.0004473624, 1 / 233174]],
  [1920, 1900, 1, [-2.79, 1.494119, -0.0598939, 0.0061966, -0.000197]],
  [1941, 1920, 1, [21.2, 0.84493, -0.0761, 0.0020936]],
  [1961, 1950, 1, [29.07, 0.407, -1 / 233, 1 / 2547]],
  [1973, 1975, 1, [45.45, 1.067, -1 / 260, -1 / 718]],
];

/** ΔT = TT − UT, с. С 1972 года — точно по секундам координации, раньше — по аппроксимации. */
export function deltaT(utcMs: number): number {
  if (utcMs >= LEAP_SECONDS[0][0]) {
    let tai = LEAP_SECONDS[0][1];
    for (const [start, value] of LEAP_SECONDS) {
      if (utcMs < start) break;
      tai = value;
    }
    return tai + TT_MINUS_TAI;
  }
  const year = 1970 + utcMs / (365.2425 * DAY_S * 1000);
  const [, origin, divisor, coefficients] = DELTA_T_SEGMENTS.find(([end]) => year < end) ?? DELTA_T_SEGMENTS[DELTA_T_SEGMENTS.length - 1];
  return polynomial(coefficients, (year - origin) / divisor);
}

/** Периодическая разность TDB − TT, с (главные члены, точность около 10 мкс). */
export function tdbMinusTt(tt: number): number {
  const t = tt / JULIAN_CENTURY_S;
  return 0.001657 * Math.sin(628.3076 * t + 6.2401)
    + 0.000022 * Math.sin(575.3385 * t + 4.2970)
    + 0.000014 * Math.sin(1256.6152 * t + 6.1969);
}

/** Момент UTC (мс Unix) → секунды TDB от J2000. */
export function utcMsToTdb(utcMs: number): number {
  const tt = (utcMs - J2000_UNIX_MS) / 1000 + deltaT(utcMs);
  return tt + tdbMinusTt(tt);
}

/** Секунды TDB от J2000 → момент UTC (мс Unix). */
export function tdbToUtcMs(tdb: number): number {
  const tt = tdb - tdbMinusTt(tdb);
  let utc = J2000_UNIX_MS + (tt - deltaT(J2000_UNIX_MS + tt * 1000)) * 1000;
  // Вторая итерация снимает неоднозначность рядом со сменой ΔT.
  utc = J2000_UNIX_MS + (tt - deltaT(utc)) * 1000;
  return utc;
}

export const tdbToJd = (tdb: number): number => JD_J2000 + tdb / DAY_S;
export const jdToTdb = (jd: number): number => (jd - JD_J2000) * DAY_S;
/** Юлианские столетия TDB от J2000. */
export const centuries = (tdb: number): number => tdb / JULIAN_CENTURY_S;

/** Дни UT1 от J2000 (UT1 ≈ UTC с точностью 0,9 с). */
export const ut1DaysSinceJ2000 = (tdb: number): number => (tdbToUtcMs(tdb) - J2000_UNIX_MS) / (DAY_S * 1000);

/** Угол поворота Земли (IAU 2000), рад. */
export function earthRotationAngle(ut1Days: number): number {
  const fraction = ut1Days - Math.floor(ut1Days);
  return TWO_PI * ((0.779057273264 + 0.00273781191135448 * ut1Days + fraction) % 1);
}
