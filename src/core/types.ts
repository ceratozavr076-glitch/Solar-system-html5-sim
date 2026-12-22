/** Общие типы ядра: описания тел, снимки состояния, события, команды потока физики. */
import type { Vec3 } from '../utils/math';
import type { SpinState } from './Rotation';

export type BodyKind = 'star' | 'planet' | 'dwarf' | 'moon' | 'asteroid' | 'comet' | 'spacecraft' | 'fragment';

/** Гармоники гравитационного поля: зональные J₂–J₆ и секториальные C₂₂, S₂₂ (трёхосность). */
export interface ZonalField { refRadius: number; j2?: number; j3?: number; j4?: number; j6?: number; c22?: number; s22?: number }

/** Секториальное поле, вращающееся вместе с телом. */
export interface SectorialField {
  /** Оси экватора тела на начало внешнего шага. */
  e1: Vec3;
  e2: Vec3;
  /** Угловая скорость вращения, рад/с. */
  rate: number;
}

/** Несферическое поле тела в составе планетной системы. */
export interface FieldSource { body: number; field: ZonalField; pole: Vec3; sectorial: SectorialField | null }

/** Приливная деформация: число Лява k₂ и постоянная запаздывания прилива, с. */
export interface TidalResponse { k2: number; lag: number }

/** Кратер в системе координат тела. */
export interface Crater {
  lon: number;
  lat: number;
  /** Диаметр по гребню и глубина, км. */
  diameter: number;
  depth: number;
  /** Момент образования, секунды TDB. */
  time: number;
  /** Энергия удара, Дж. */
  energy: number;
}

/** Описание тела, необходимое физике. */
export interface BodySpec {
  id: string;
  name: string;
  kind: BodyKind;
  parent?: string | null;
  /** μ = GM, км³/с² (0 — пробная частица). */
  mu: number;
  /** Средний радиус, км. */
  radius: number;
  zonal?: ZonalField;
  tide?: TidalResponse;
  /** Отношение площади сечения к массе, м²/кг (торможение, давление света). */
  areaToMass?: number;
  spin?: SpinState | null;
  craters?: Crater[];
  /** Ссылка на тело каталога, чей внешний вид наследуется. */
  appearance?: string;
  color?: string;
  temperature?: number;
  /** Тело добавлено или изменено пользователем. */
  custom?: boolean;
}

export type CollisionRegime = 'merge' | 'bounce' | 'cratering' | 'partial-accretion' | 'hit-and-run' | 'erosion' | 'disruption' | 'supercatastrophic';

/** Подробности столкновения для интерфейса и визуальных эффектов. */
export interface CollisionReport {
  time: number;
  regime: CollisionRegime;
  targetId: string;
  targetName: string;
  impactorId: string;
  impactorName: string;
  targetRadius: number;
  impactorRadius: number;
  impactorMassKg: number;
  /** Точка контакта относительно центра мишени в момент удара, км. */
  contact: Vec3;
  /** Направление скорости ударника относительно мишени. */
  direction: Vec3;
  /** Относительная скорость, км/с. */
  speed: number;
  /** Взаимная вторая космическая скорость, км/с. */
  escapeSpeed: number;
  /** Угол к горизонту, рад. */
  angle: number;
  /** Кинетическая энергия в системе центра масс, Дж. */
  energy: number;
  /** Удельная энергия удара и порог разрушения, Дж/кг. */
  specificEnergy: number;
  disruptionThreshold: number;
  largestRemnantFraction: number;
  crater: Crater | null;
  fragments: number;
  fragmentMassKg: number;
  /** Нагрев мишени, К (оценка по массе расплава и излучению). */
  heating: number;
}

export type EngineEvent =
  | { type: 'collision'; report: CollisionReport }
  | { type: 'bodies' }
  | { type: 'warning'; message: string };

/** Диагностика сохранения законов движения. */
export interface Diagnostics {
  /** Относительный дрейф энергии с начала отсчёта. */
  energyDrift: number;
  /** Наибольший по модулю дрейф. */
  maxEnergyDrift: number;
  momentumDrift: number;
  angularMomentumDrift: number;
  /** Работа неконсервативных сил, отнесённая к полной энергии. */
  dissipated: number;
  /** Шаги интегратора, с. */
  outerStep: number;
  innerStep: number;
  /** Число выполненных внешних шагов. */
  steps: number;
  bodies: number;
  /** Время расчёта последнего запроса, мс. */
  computeMs: number;
}

export type SchemeName = 'wisdomHolman' | 'yoshida4';

/** Модель столкновений: реалистичная, упругий отскок, полное слияние. */
export type CollisionMode = 'realistic' | 'elastic' | 'merge';

export interface PhysicsConfig {
  scheme: SchemeName;
  /** Множитель точности шага: 1 — стандарт, меньше — точнее. */
  stepScale: number;
  relativity: boolean;
  oblateness: boolean;
  tides: boolean;
  radiation: boolean;
  drag: boolean;
  collisions: boolean;
  collisionMode: CollisionMode;
  /** Коэффициент восстановления скорости при упругом режиме (1 — абсолютно упругий удар). */
  restitution: number;
}

export const DEFAULT_PHYSICS: PhysicsConfig = {
  scheme: 'wisdomHolman', stepScale: 1, relativity: true, oblateness: true, tides: true, radiation: true, drag: true, collisions: true,
  collisionMode: 'realistic', restitution: 1,
};

/** Снимок состояния: по 6 чисел (x, y, z, vx, vy, vz) на тело, км и км/с. */
export interface Snapshot {
  time: number;
  /** Версия списка тел; при расхождении клиент запрашивает описания. */
  revision: number;
  states: Float64Array;
  /** Вращение, изменившееся под действием приливов: индекс тела и новое состояние. */
  spins?: { index: number; spin: SpinState }[];
}
