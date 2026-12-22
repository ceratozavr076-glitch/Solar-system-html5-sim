/** Плотность атмосфер для расчёта аэродинамического торможения. */
export interface DensityProfile {
  /** Плотность на поверхности (или уровне 1 бар), кг/м³. */
  surfaceDensity: number;
  /** Высоты узлов, км, и шкалы высот между ними, км. */
  altitudes: readonly number[];
  scaleHeights: readonly number[];
  /** Высота, выше которой торможение не учитывается, км. */
  top: number;
}

export const DENSITY_PROFILES: Readonly<Record<string, DensityProfile>> = {
  earth: { surfaceDensity: 1.225, altitudes: [0, 25, 50, 80, 110, 150, 250, 400], scaleHeights: [7.6, 6.8, 7.6, 5.9, 8.5, 26, 45, 60], top: 700 },
  venus: { surfaceDensity: 65, altitudes: [0, 50, 100], scaleHeights: [15.5, 6.2, 4.6], top: 220 },
  mars: { surfaceDensity: 0.02, altitudes: [0, 60, 130], scaleHeights: [10.5, 8.0, 14], top: 260 },
  titan: { surfaceDensity: 5.4, altitudes: [0, 40, 200], scaleHeights: [18, 40, 58], top: 1100 },
  jupiter: { surfaceDensity: 0.16, altitudes: [0, 300], scaleHeights: [27, 120], top: 1800 },
  saturn: { surfaceDensity: 0.19, altitudes: [0, 400], scaleHeights: [59, 180], top: 2500 },
  uranus: { surfaceDensity: 0.42, altitudes: [0, 300], scaleHeights: [28, 150], top: 2500 },
  neptune: { surfaceDensity: 0.45, altitudes: [0, 300], scaleHeights: [20, 130], top: 2200 },
  sun: { surfaceDensity: 2e-4, altitudes: [0, 500], scaleHeights: [140, 900], top: 8000 },
};

/** Плотность на высоте altitude (км), кг/м³. */
export function atmosphericDensity(profile: DensityProfile, altitude: number): number {
  if (altitude > profile.top) return 0;
  let exponent = 0;
  const h = Math.max(altitude, 0);
  for (let k = 0; k < profile.altitudes.length; k++) {
    const lo = profile.altitudes[k];
    if (h <= lo) break;
    const hi = profile.altitudes[k + 1] ?? Infinity;
    exponent += (Math.min(h, hi) - lo) / profile.scaleHeights[k];
  }
  return profile.surfaceDensity * Math.exp(-exponent);
}
