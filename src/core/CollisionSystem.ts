/**
 * Столкновения тел: слияние, кратерообразование, «удар с пролётом», эрозия и разрушение.
 *
 * Пороги и массы остатков — Leinhardt & Stewart (2012); размеры кратеров — Collins, Melosh & Marcus (2005);
 * масса и скорости выбросов — Housen & Holsapple (2011). Масса и импульс сохраняются точно.
 */
import {
  CRATER_COMPLEX_TRANSITION_EARTH_M, CRATER_SCALE, DISRUPTION_C_STAR, DISRUPTION_MU_BAR, DISRUPTION_REFERENCE_DENSITY,
  EARTH_GRAVITY, FRAGMENT_SIZE_EXPONENT, G_KM, HALF_PI, MAX_FRAGMENTS_PER_IMPACT, MIN_FRAGMENT_RADIUS_KM,
  STRENGTH_SPECIFIC_ENERGY, SUPERCATASTROPHIC_ETA, TWO_PI,
} from '../constants';
import {
  add, addScaled, anyPerpendicular, clamp, createRandom, cross, dot, hashString, length, mulMatVec, normalize, scale, sub,
  toSpherical, transpose, type Mat3, type Vec3,
} from '../utils/math';
import type { StateVector } from './OrbitalMechanics';
import type { BodyKind, CollisionMode, CollisionRegime, CollisionReport, Crater } from './types';

const G_SI = G_KM * 1e9;
const KG_PER_KM3 = 1e9;
const SUPERCATASTROPHIC_THRESHOLD = 1.8;
/** Отношение масс, ниже которого удар рассматривается как кратерообразующий. */
const CRATERING_MASS_RATIO = 1e-2;
/** Доля энергии удара, переходящая в тепло мишени. */
const HEAT_FRACTION = 0.4;
const SPECIFIC_HEAT = 1000;
/** Доля исходной кинетической энергии, доступная осколкам. */
const FRAGMENT_ENERGY_FRACTION = 0.35;
/** Параметры закона масштабирования выбросов: M(>v) = C·m·(v/U)^(−3μ). */
const EJECTA_COEFFICIENT = 0.03;
const EJECTA_EXPONENT = 1.65;
/** Наименьшая скорость отслеживаемого выброса в долях второй космической. */
const EJECTA_MIN_ESCAPE_FRACTION = 0.3;
const EJECTA_MAX_ESCAPE_FRACTION = 1.7;
const SHALLOW_DEPTH_RATIO = 0.2;
const FRAGMENT_LIFT = 1.015;
/** Доля относительной скорости, сохраняемая ударником при касательном ударе. */
const GRAZING_RETENTION = 0.93;
/** Коэффициент восстановления нормальной скорости при касательном ударе. */
const GRAZING_RESTITUTION = 0.15;
/** Доля массы ударника, срываемая при касательном ударе. */
const GRAZING_DEBRIS_FRACTION = 0.02;
/** Наименьшая скорость удара для испарения и разлёта, при которой ещё нет отскока малых тел, км/с. */
const REBOUND_SPEED = 5e-3;

export interface Collider {
  id: string;
  name: string;
  kind: BodyKind;
  /** Масса, кг, и средний радиус, км. */
  massKg: number;
  radius: number;
  state: StateVector;
  /** У тела нет твёрдой поверхности (звезда, планета-гигант). */
  fluid: boolean;
}

export interface Fragment { massKg: number; radius: number; state: StateVector }

export interface CollisionOutcome {
  report: CollisionReport;
  /** Состояние, масса и радиус наибольшего остатка (занимает место мишени). */
  remnant: { massKg: number; radius: number; state: StateVector } | null;
  /** Уцелевший ударник при «ударе с пролётом». */
  runner: { massKg: number; radius: number; state: StateVector } | null;
  fragments: Fragment[];
  /** Приращение момента импульса вращения мишени, кг·км²/с. */
  spinImpulse: Vec3;
}

export const densityOf = (massKg: number, radiusKm: number): number => massKg / ((4 / 3) * Math.PI * radiusKm ** 3 * KG_PER_KM3);
export const radiusOf = (massKg: number, density: number): number => Math.cbrt((3 * massKg) / (4 * Math.PI * density * KG_PER_KM3));

/** Удельная энергия катастрофического разрушения Q*′_RD, Дж/кг, для косого удара тел разной массы. */
export function disruptionEnergy(m1: number, m2: number, r1: number, r2: number, b: number): number {
  const total = m1 + m2;
  const gamma = m2 / m1;
  const rc1 = radiusOf(total, DISRUPTION_REFERENCE_DENSITY) * 1000;
  const equal = DISRUPTION_C_STAR * 0.8 * Math.PI * DISRUPTION_REFERENCE_DENSITY * G_SI * rc1 * rc1;
  const exponent = 2 / (3 * DISRUPTION_MU_BAR) - 1;
  const ratio = ((gamma + 1) ** 2 / (4 * gamma)) ** exponent;
  // Доля массы ударника, участвующая в косом ударе.
  const l = (r1 + r2) * (1 - b);
  const alpha = l >= 2 * r2 ? 1 : (3 * r2 * l * l - l ** 3) / (4 * r2 ** 3);
  const reduced = (m1 * m2) / total;
  const reducedAlpha = (alpha * m1 * m2) / (alpha * m2 + m1);
  const oblique = (reduced / Math.max(reducedAlpha, reduced * 1e-6)) ** (2 - 1.5 * DISRUPTION_MU_BAR);
  return equal * ratio * oblique + STRENGTH_SPECIFIC_ENERGY;
}

/** Масса наибольшего остатка как доля полной массы. */
export function largestRemnant(q: number, qStar: number): number {
  const x = q / qStar;
  if (x < SUPERCATASTROPHIC_THRESHOLD) return 1 - 0.5 * x;
  return (0.1 / SUPERCATASTROPHIC_THRESHOLD ** -SUPERCATASTROPHIC_ETA) * x ** -SUPERCATASTROPHIC_ETA;
}

export interface CraterEstimate { transient: number; diameter: number; depth: number }

/**
 * Размеры кратера, км.
 * @param impactorRadius радиус ударника, км; speed — км/с; angle — к горизонту, рад; gravity — м/с².
 */
export function craterSize(
  impactorRadius: number, impactorDensity: number, targetDensity: number, speed: number, angle: number, gravity: number,
): CraterEstimate {
  const L = impactorRadius * 2000;
  const transient = CRATER_SCALE * Math.cbrt(impactorDensity / targetDensity) * L ** 0.78 * (speed * 1000) ** 0.44
    * gravity ** -0.22 * Math.cbrt(Math.max(Math.sin(angle), 0.02));
  const transition = (CRATER_COMPLEX_TRANSITION_EARTH_M * EARTH_GRAVITY) / gravity;
  let diameter = 1.25 * transient;
  let depth = SHALLOW_DEPTH_RATIO * diameter;
  if (diameter > transition) {
    diameter = (1.17 * transient ** 1.13) / transition ** 0.13;
    // Глубина сложного кратера растёт как D^0.3.
    depth = SHALLOW_DEPTH_RATIO * transition * (diameter / transition) ** 0.3;
  }
  return { transient: transient / 1000, diameter: diameter / 1000, depth: depth / 1000 };
}

/** Радиусы осколков по степенному закону N(>R) ∝ R^(−β), нормированные на суммарную массу. */
export function fragmentMasses(total: number, density: number, count: number, rnd: () => number): number[] {
  if (total <= 0 || count <= 0) return [];
  const smallest = radiusOf(total / count, density) * 0.35;
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const r = Math.min(smallest * (1 - rnd()) ** (-1 / FRAGMENT_SIZE_EXPONENT), radiusOf(total * 0.2, density));
    const m = r ** 3;
    weights.push(m); sum += m;
  }
  return weights.map((w) => (w / sum) * total).sort((p, q) => q - p);
}

interface Geometry { normal: Vec3; direction: Vec3; speed: number; b: number; angle: number }

/** Геометрия контакта: нормаль от мишени к ударнику, прицельный параметр, угол к горизонту. */
function contactGeometry(target: StateVector, impactor: StateVector): Geometry {
  const normal = normalize(sub(impactor.r, target.r));
  const v = sub(impactor.v, target.v);
  const speed = length(v);
  const direction = speed > 0 ? scale(v, 1 / speed) : scale(normal, -1);
  const c = clamp(-dot(direction, normal), 0, 1);
  return { normal, direction, speed, b: Math.sqrt(1 - c * c), angle: Math.asin(c) };
}

/** Направление выброса под углом elevation к поверхности с азимутом azimuth. */
function ejectaDirection(normal: Vec3, downrange: Vec3, elevation: number, azimuth: number): Vec3 {
  const side = cross(normal, downrange);
  const horizontal = add(scale(downrange, Math.cos(azimuth)), scale(side, Math.sin(azimuth)));
  return add(scale(horizontal, Math.cos(elevation)), scale(normal, Math.sin(elevation)));
}

export interface CollisionOptions {
  /** Наибольшее число создаваемых осколков. */
  budget?: number;
  mode?: CollisionMode;
  /** Коэффициент восстановления для режима «elastic». */
  restitution?: number;
}

/**
 * Рассчитывает исход столкновения.
 * @param orientation матрица «мишень → эклиптика», нужна для координат кратера.
 */
export function resolveCollision(
  a: Collider, b: Collider, time: number, orientation: Mat3,
  { budget = MAX_FRAGMENTS_PER_IMPACT, mode = 'realistic', restitution = 1 }: CollisionOptions = {},
): CollisionOutcome {
  const target = a.massKg >= b.massKg ? a : b;
  const impactor = target === a ? b : a;
  const rnd = createRandom(hashString(`${target.id}|${impactor.id}|${Math.round(time)}`));
  const m1 = target.massKg; const m2 = impactor.massKg; const total = m1 + m2;
  const g = contactGeometry(target.state, impactor.state);
  const separation = target.radius + impactor.radius;
  const vEsc = Math.sqrt((2 * G_KM * total) / separation);
  const reduced = (m1 * m2) / total;
  const energy = 0.5 * reduced * (g.speed * 1000) ** 2;
  const q = energy / total;
  const rho1 = densityOf(m1, target.radius);
  const rho2 = m2 > 0 ? densityOf(m2, impactor.radius) : rho1;
  const qStar = m2 > 0 ? disruptionEnergy(m1, m2, target.radius, impactor.radius, g.b) : Infinity;
  const gamma = m2 / m1;
  const comR = addScaled(target.state.r, sub(impactor.state.r, target.state.r), m2 / total);
  const comV = addScaled(target.state.v, sub(impactor.state.v, target.state.v), m2 / total);
  const mergedDensity = total / (m1 / rho1 + m2 / rho2);
  const downrange = normalize(sub(g.direction, scale(g.normal, dot(g.direction, g.normal))), anyPerpendicular(g.normal));

  let regime: CollisionRegime;
  let remnantFraction = 1;
  const critical = target.radius / separation;
  // Отскок: выбранный пользователем упругий режим или медленное касание малых тел с прочностью.
  const gentle = !target.fluid && g.speed < REBOUND_SPEED && g.speed > vEsc * 1.5;
  if (mode === 'elastic' || (mode === 'realistic' && gentle)) regime = 'bounce';
  else if (mode === 'merge') regime = 'merge';
  else if (target.fluid || m2 === 0) regime = gamma < CRATERING_MASS_RATIO ? 'cratering' : 'merge';
  else if (gamma < CRATERING_MASS_RATIO && q < 0.1 * qStar) regime = 'cratering';
  else if (g.speed <= vEsc * 1.05) regime = 'merge';
  else {
    remnantFraction = largestRemnant(q, qStar);
    if (g.b > critical && remnantFraction * total > m1 * 0.9) regime = 'hit-and-run';
    else if (q >= SUPERCATASTROPHIC_THRESHOLD * qStar) regime = 'supercatastrophic';
    else if (remnantFraction < 0.5) regime = 'disruption';
    else regime = remnantFraction * total >= m1 ? 'partial-accretion' : 'erosion';
  }

  // ─── Кратер ─────────────────────────────────────────────────────────────
  let crater: Crater | null = null;
  const gravity = (G_SI * m1) / (target.radius * 1000) ** 2;
  if ((regime === 'cratering' || (regime !== 'merge' && regime !== 'bounce' && gamma < 0.1)) && remnantFraction > 0.5) {
    const local = toSpherical(mulMatVec(transpose(orientation), g.normal));
    const size = craterSize(impactor.radius, rho2, target.fluid ? 1000 : rho1, g.speed, Math.max(g.angle, 0.1), gravity);
    crater = {
      lon: local.lon, lat: local.lat,
      diameter: Math.min(size.diameter, target.radius * 1.6),
      depth: target.fluid ? 0 : Math.min(size.depth, target.radius * 0.12),
      time, energy,
    };
  }

  // ─── Масса осколков ─────────────────────────────────────────────────────
  let debris = 0;
  const targetEscape = Math.sqrt((2 * G_KM * m1) / target.radius);
  if (regime === 'cratering' && !target.fluid && m2 > 0) {
    const vMin = Math.max(targetEscape * EJECTA_MIN_ESCAPE_FRACTION, g.speed * 0.002);
    debris = Math.min(EJECTA_COEFFICIENT * m2 * Math.max(1, g.speed / vMin) ** EJECTA_EXPONENT, m1 * 0.05);
    remnantFraction = (total - debris) / total;
  } else if (regime === 'hit-and-run') debris = GRAZING_DEBRIS_FRACTION * m2;
  else if (regime !== 'merge' && regime !== 'bounce' && regime !== 'cratering') debris = (1 - remnantFraction) * total;
  const survives = regime === 'hit-and-run' || regime === 'bounce';
  if (survives) remnantFraction = m1 / total;

  const fragments: Fragment[] = [];
  const fragmentDensity = regime === 'cratering' ? rho1 : mergedDensity;
  let count = 0;
  if (debris > 0) {
    const largeEnough = debris / ((4 / 3) * Math.PI * MIN_FRAGMENT_RADIUS_KM ** 3 * KG_PER_KM3 * fragmentDensity);
    count = Math.floor(clamp(largeEnough * 0.02, 12, Math.min(MAX_FRAGMENTS_PER_IMPACT, budget)));
    if (budget < 1) count = 0;
  }
  if (count === 0) debris = 0;
  const survivors = total - debris - (survives ? m2 - debris : 0);
  const keepsShape = regime === 'cratering' || survives;
  const remnantRadius = keepsShape ? Math.cbrt(target.radius ** 3 * (survivors / m1)) : radiusOf(survivors, mergedDensity);
  const catastrophic = regime === 'disruption' || regime === 'supercatastrophic';
  const base = Math.max(remnantRadius, keepsShape ? target.radius : 0);
  // Выбросы кратера летят от мишени; при разрушении облако разлетается от общего центра масс.
  const frame: StateVector = keepsShape ? target.state : { r: comR, v: comV };
  if (count > 0) {
    const masses = fragmentMasses(debris, fragmentDensity, count, rnd);
    const reference = catastrophic ? vEsc : targetEscape;
    const vMax = clamp(g.speed / Math.max(reference, 1e-6), 1.05, EJECTA_MAX_ESCAPE_FRACTION + (catastrophic ? 1 : 0));
    const vMin = regime === 'cratering' ? EJECTA_MIN_ESCAPE_FRACTION : 1.02;
    const spread = crater ? Math.min(crater.diameter * 0.35, base * 0.5) : base;
    for (const m of masses) {
      const u = rnd();
      // Степенное распределение скоростей: большая часть массы выбрасывается медленно.
      const k = EJECTA_EXPONENT;
      const speed = reference * (vMin ** -k + u * (vMax ** -k - vMin ** -k)) ** (-1 / k);
      const azimuth = (rnd() * 2 - 1) * Math.PI * (g.angle < 0.6 ? 0.65 : 1);
      let direction: Vec3; let origin: Vec3;
      if (catastrophic) {
        const z = rnd() * 2 - 1; const phi = rnd() * TWO_PI; const s = Math.sqrt(1 - z * z);
        direction = { x: s * Math.cos(phi), y: s * Math.sin(phi), z };
        origin = scale(direction, Math.max(base, target.radius * 0.5) * (1.05 + 1.2 * Math.cbrt(rnd())));
      } else {
        direction = ejectaDirection(g.normal, downrange, HALF_PI * (0.38 + 0.24 * rnd()), azimuth);
        const offset = scale(ejectaDirection(g.normal, downrange, 0, azimuth), spread * Math.sqrt(rnd()));
        origin = scale(normalize(addScaled(offset, g.normal, base)), base * FRAGMENT_LIFT);
      }
      fragments.push({
        massKg: m,
        radius: radiusOf(m, fragmentDensity),
        state: { r: add(frame.r, origin), v: add(frame.v, scale(direction, speed)) },
      });
    }
    if (catastrophic) balanceCloud(fragments, frame, remnantRadius);
    limitEnergy(fragments, frame.v, energy);
  }

  // ─── Уцелевший ударник ──────────────────────────────────────────────────
  let runner: CollisionOutcome['runner'] = null;
  if (survives) {
    const mass = m2 - debris;
    const relative = sub(impactor.state.v, target.state.v);
    const normalSpeed = dot(relative, g.normal);
    // Нормальная составляющая меняет знак с коэффициентом восстановления, касательная теряет часть на трение.
    const elastic = regime === 'bounce';
    const after = elastic
      ? addScaled(relative, g.normal, -(1 + (mode === 'elastic' ? restitution : 0.5)) * normalSpeed)
      : scale(addScaled(relative, g.normal, -(1 + GRAZING_RESTITUTION) * normalSpeed), GRAZING_RETENTION);
    runner = {
      massKg: mass, radius: Math.cbrt(impactor.radius ** 3 * (m2 > 0 ? mass / m2 : 1)),
      // Скорости обоих тел отсчитываются от центра масс, поэтому упругий удар сохраняет энергию.
      state: { r: addScaled(target.state.r, g.normal, separation * 1.0005), v: addScaled(comV, after, m1 / total) },
    };
  }

  // ─── Остаток: точное сохранение массы, импульса и центра масс ──────────
  let pr = scale(comR, total); let pv = scale(comV, total);
  for (const f of fragments) { pr = addScaled(pr, f.state.r, -f.massKg); pv = addScaled(pv, f.state.v, -f.massKg); }
  if (runner) { pr = addScaled(pr, runner.state.r, -runner.massKg); pv = addScaled(pv, runner.state.v, -runner.massKg); }
  const remnant = survivors > 0
    ? { massKg: survivors, radius: remnantRadius, state: { r: scale(pr, 1 / survivors), v: scale(pv, 1 / survivors) } }
    : null;
  const arm = scale(g.normal, target.radius);
  const grip = regime === 'bounce' ? 0 : runner ? 1 - GRAZING_RETENTION : 1;
  const spinImpulse = scale(cross(arm, scale(g.direction, g.speed)), m2 * grip);

  const heating = (HEAT_FRACTION * energy) / (total * SPECIFIC_HEAT);
  const report: CollisionReport = {
    time, regime,
    targetId: target.id, targetName: target.name, impactorId: impactor.id, impactorName: impactor.name,
    targetRadius: target.radius, impactorRadius: impactor.radius, impactorMassKg: m2,
    contact: scale(g.normal, target.radius), direction: g.direction,
    speed: g.speed, escapeSpeed: vEsc, angle: g.angle, energy, specificEnergy: q, disruptionThreshold: qStar,
    largestRemnantFraction: survivors / total, crater,
    fragments: fragments.length, fragmentMassKg: debris, heating,
  };
  return { report, remnant, runner, fragments, spinImpulse };
}

/**
 * Уравновешивает облако осколков: его центр масс и средняя скорость совпадают с центром масс системы,
 * поэтому малый остаток не получает нефизичной отдачи.
 */
function balanceCloud(fragments: Fragment[], frame: StateVector, coreRadius: number): void {
  const mass = fragments.reduce((sum, f) => sum + f.massKg, 0);
  let dr: Vec3 = { x: 0, y: 0, z: 0 }; let dv: Vec3 = { x: 0, y: 0, z: 0 };
  for (const f of fragments) {
    dr = addScaled(dr, sub(f.state.r, frame.r), f.massKg / mass);
    dv = addScaled(dv, sub(f.state.v, frame.v), f.massKg / mass);
  }
  for (const f of fragments) {
    const r = sub(sub(f.state.r, frame.r), dr);
    const clear = coreRadius * FRAGMENT_LIFT + f.radius;
    f.state = { r: add(frame.r, length(r) < clear ? scale(normalize(r), clear) : r), v: sub(f.state.v, dv) };
  }
}

/** Ограничивает кинетическую энергию осколков доступной долей энергии удара. */
function limitEnergy(fragments: Fragment[], frame: Vec3, available: number): void {
  let kinetic = 0;
  for (const f of fragments) kinetic += 0.5 * f.massKg * (length(sub(f.state.v, frame)) * 1000) ** 2;
  const limit = available * FRAGMENT_ENERGY_FRACTION;
  if (kinetic <= limit || kinetic === 0) return;
  const k = Math.sqrt(limit / kinetic);
  for (const f of fragments) f.state.v = addScaled(frame, sub(f.state.v, frame), k);
}
