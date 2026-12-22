/** Вращение тел, для которых нет модели IAU в pck00011: оси и периоды по наблюдениям. */
import { DAY_S, DEG, HOUR_S, TWO_PI } from '../constants';
import type { SpinState } from '../core/Rotation';
import { equatorialToEcliptic, fromSpherical } from '../utils/math';

const spin = (raDeg: number, decDeg: number, periodSeconds: number, phaseDeg = 0): SpinState => ({
  axis: equatorialToEcliptic(fromSpherical(raDeg * DEG, decDeg * DEG)),
  rate: TWO_PI / periodSeconds,
  phase: phaseDeg * DEG,
  epoch: 0,
});

export const SPIN_OVERRIDES: Readonly<Record<string, SpinState>> = {
  // Ortiz et al. 2017: ось совпадает с полюсом кольца, период 3,915341 ч.
  haumea: spin(285.1, -10.6, 3.915341 * HOUR_S),
  // Hromakina et al. 2019: период 22,83 ч; ось не измерена, принята нормаль к эклиптике.
  makemake: spin(270, 66.56, 22.8266 * HOUR_S),
  // Szakáts et al. 2023: вращение синхронно с орбитой Дисномии (15,774 сут).
  eris: spin(275.0, 61.6, 15.774 * DAY_S),
};
