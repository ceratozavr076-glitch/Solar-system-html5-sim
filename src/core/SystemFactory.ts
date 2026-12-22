/** Сборка начальной системы тел из каталога и эфемерид JPL. */
import { COMET_DENSITY, START_UTC_MS } from '../constants';
import { CATALOG, CATALOG_BY_ID } from '../data/bodies';
import { COMETS } from '../data/comets';
import { STATES_2019_07_15, STATES_J2000, type StateTuple } from '../data/ephemeris.generated';
import { SPIN_OVERRIDES } from '../data/spin';
import type { State6 } from './BodySystem';
import { sphereMu } from './OrbitalMechanics';
import { utcMsToTdb } from './TimeScales';
import type { BodySpec } from './types';

export type EpochName = 'j2000' | 'start2019';

/** Момент эпохи в секундах TDB от J2000. */
export const epochTime = (epoch: EpochName): number => (epoch === 'j2000' ? 0 : utcMsToTdb(START_UTC_MS));

/** Физические описания всех тел каталога (планеты, спутники, астероиды, кометы). */
export function catalogSpecs(): BodySpec[] {
  const bodies: BodySpec[] = CATALOG.map((b) => ({
    id: b.id, name: b.name.ru, kind: b.kind, parent: b.parent, mu: b.mu, radius: b.radius,
    zonal: b.zonal, tide: b.tide, color: b.color, spin: SPIN_OVERRIDES[b.id] ?? null, temperature: b.temperature[1],
  }));
  for (const c of COMETS) {
    bodies.push({ id: c.id, name: c.name.ru, kind: 'comet', parent: 'sun', mu: sphereMu(c.radius, COMET_DENSITY), radius: c.radius, color: c.color, spin: null, temperature: 200 });
  }
  return bodies;
}

/** Полный набор тел с начальными состояниями на выбранную эпоху. */
export function buildSystem(epoch: EpochName = 'start2019'): { bodies: { spec: BodySpec; state: State6 }[]; time: number } {
  const states: Readonly<Record<string, StateTuple>> = epoch === 'j2000' ? STATES_J2000 : STATES_2019_07_15;
  const bodies = catalogSpecs().map((spec) => {
    const state = states[spec.id];
    if (!state) throw new Error(`Нет эфемерид для тела «${spec.id}»`);
    return { spec, state };
  });
  return { bodies, time: epochTime(epoch) };
}

/** Входит ли тело в исходный каталог. */
export const isCatalogId = (id: string): boolean => CATALOG_BY_ID.has(id) || COMETS.some((c) => c.id === id);
