/** Инспектор выбранного тела: справка, элементы орбиты, физика, живые графики, след. */
import { AU_KM, C2, C_LIGHT, DAY_S, G_KM, HOUR_S, JULIAN_YEAR_S, RAD_TO_ARCSEC, RAD_TO_DEG, TWO_PI } from '../constants';
import { bodyName, type App } from '../app/App';
import {
  equilibriumTemperature, escapeSpeed, hillRadius, rocheLimit, schwarzschildRadius, sphereOfInfluence, stateToElements, tidalHeating, tidalLockingTime,
} from '../core/OrbitalMechanics';
import { gravitationalRedshift, lightDeflection, periapsisAdvancePerCentury, properTimeRate } from '../core/Relativity';
import { bodyAngularVelocity, bodyPole } from '../core/Rotation';
import { CATALOG_BY_ID } from '../data/bodies';
import { COMETS } from '../data/comets';
import { CREDITS } from '../data/credits';
import { L, localized } from '../i18n';
import type { RenderBody } from '../rendering/frame';
import { mapInfo } from '../rendering/TextureLibrary';
import { angleBetween, length, sub } from '../utils/math';
import * as U from '../utils/units';
import { kindName, swatch } from './BodyList';
import { Chart } from './Charts';
import { button, el, Facts, section, slider, tabs, toggle } from './dom';
import { obliquity } from './HUD';

const M3_PER_KM3 = 1e9;
const LOCKED_TOLERANCE = 0.02;
/** k₂/Q для тел без собственной оценки. */
const DEFAULT_TIDAL_QUALITY = 1e-3;
/** Число Лява и добротность для оценки времени захвата каменных и ледяных спутников. */
const DEFAULT_LOVE_NUMBER = 0.03;
const DEFAULT_DISSIPATION_Q = 100;

export class Inspector {
  readonly root = el('aside', { class: 'inspector panel', aria: { label: L('Свойства тела', 'Body properties') } });
  private readonly overview = new Facts();
  private readonly orbit = new Facts();
  private readonly physics = new Facts();
  private readonly charts = {
    distance: new Chart({ title: L('Расстояние до центра обращения', 'Distance to primary'), color: '#7fc4ff', format: (v) => U.distance(v, 6) }),
    speed: new Chart({ title: L('Орбитальная скорость', 'Orbital speed'), color: '#8ee6b0', format: (v) => U.speed(v, 6) }),
    acceleration: new Chart({ title: L('Ускорение', 'Acceleration'), color: '#ffb648', format: (v) => U.acceleration(v, 5) }),
  };
  private tab = 'overview';
  private clock = 0;
  private lastSample = NaN;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App) {
    this.cleanups.push(app.events.on('select', () => this.build()), app.events.on('bodies', () => this.build()), app.events.on('tick', (dt) => this.update(dt)), app.events.on('seek', () => this.clearCharts()));
    this.build();
  }

  private clearCharts(): void { for (const c of Object.values(this.charts)) c.clear(); this.lastSample = NaN; }

  private build(): void {
    const { app } = this; const spec = app.specs.find((s) => s.id === app.selectedId);
    this.clearCharts(); this.overview.clear(); this.orbit.clear(); this.physics.clear();
    if (!spec) { this.root.replaceChildren(el('div', { class: 'empty' }, L('Выберите тело', 'Select a body'))); return; }
    const known = CATALOG_BY_ID.get(spec.id); const comet = COMETS.find((c) => c.id === spec.id); const parent = app.specs.find((s) => s.id === spec.parent);
    const text = known ? localized(known.description) : comet ? localized(comet.description) : L('Тело создано пользователем.', 'A user-created body.');
    const moons = app.specs.filter((s) => s.parent === spec.id && s.kind === 'moon');
    const composition = (items: readonly { formula: string; name: { ru: string; en: string }; percent: number }[]): HTMLElement => el('ul', { class: 'composition' }, ...items.map((c) => el('li', {}, el('span', {}, `${localized(c.name)} ${c.formula}`), el('i', { style: `width:${Math.max(1, Math.min(100, c.percent))}%` }), el('b', {}, `${U.number(c.percent, 3)} %`))));
    const trail = toggle(L('След движения', 'Motion trail'), app.trailed.has(spec.id) || app.settings.overlays.trails, (on) => { if (on) app.trailed.add(spec.id); else { app.trailed.delete(spec.id); app.settings.update('overlays', { trails: false }); } });
    const trailLength = slider(L('Длина следа', 'Trail length'), app.settings.overlays.trailLength, { min: 32, max: 1024, step: 32 }, (v) => `${v}`, (v) => app.settings.update('overlays', { trailLength: v }));
    const visual = app.body(spec.id)?.visual; const info = visual?.albedo ? mapInfo(visual.albedo) : undefined;
    const pages = tabs([
      ['overview', L('Обзор', 'Overview'), el('div', {}, el('p', { class: 'lead' }, text), this.overview.root,
        known ? section(L('Состав', 'Composition'), composition(known.composition)) : null,
        known?.atmosphere ? section(L('Атмосфера', 'Atmosphere'), el('p', {}, `${L('Давление', 'Pressure')}: ${U.pressure(known.atmosphere.pressurePa)}`), composition(known.atmosphere.composition), known.atmosphere.note ? el('p', { class: 'muted' }, localized(known.atmosphere.note)) : null) : null,
        moons.length > 0 ? section(L('Спутники', 'Moons'), el('div', { class: 'chips' }, ...moons.map((m) => button(bodyName(m), () => app.select(m.id), { class: 'chip' })))) : null,
        section(L('Карта поверхности', 'Surface map'), el('p', { class: 'muted' }, info && visual?.albedo
          ? `${localized(CREDITS[visual.albedo] ?? CREDITS.default)}. ${info.width}×${info.height}. ${(info.coverage ?? 1) < 0.995 ? L(`Снято ${Math.round((info.coverage ?? 1) * 100)} % поверхности, остальное заполнено похожим рельефом.`, `${Math.round((info.coverage ?? 1) * 100)}% of the surface was imaged; the rest is filled with similar terrain.`) : ''}`
          : L('Снимков поверхности с близкого расстояния не существует. Рисунок рельефа условный, цвет и альбедо соответствуют наблюдениям.', 'No close-up images of this surface exist. The relief is illustrative; colour and albedo follow observations.'))))],
      ['orbit', L('Орбита', 'Orbit'), el('div', {}, this.orbit.root, trail, trailLength)],
      ['physics', L('Физика', 'Physics'), this.physics.root],
      ['charts', L('Графики', 'Charts'), el('div', {}, this.charts.distance.root, this.charts.speed.root, this.charts.acceleration.root)],
    ], (id) => { this.tab = id; });
    this.root.replaceChildren(
      el('header', {}, swatch(spec), el('div', {}, el('h2', {}, bodyName(spec)), el('small', {}, `${kindName(spec.kind)}${parent ? ` · ${bodyName(parent)}` : ''}${known?.discovered ? ` · ${localized(known.discovered)}` : ''}`)),
        button(L('Приблизить', 'Focus'), () => app.select(spec.id, { focus: true }), { icon: 'focus', iconOnly: true, title: L('Приблизить — F', 'Focus — F') })), pages);
    if (this.tab !== 'overview') { const index = ['overview', 'orbit', 'physics', 'charts'].indexOf(this.tab); (this.root.querySelectorAll('.tab')[index] as HTMLElement | undefined)?.click(); }
    this.update(0);
  }

  private update(dt: number): void {
    const b = this.app.selected;
    if (!b) return;
    this.clock += dt;
    // Графики пополняются 4 раза в секунду, пока идёт время.
    if (this.clock >= 0.25) { this.clock = 0; this.sample(b); }
    if (this.tab === 'overview') this.fillOverview(b); else if (this.tab === 'orbit') this.fillOrbit(b); else if (this.tab === 'physics') this.fillPhysics(b);
  }

  private sample(b: RenderBody): void {
    const parent = this.app.body(b.spec.parent ?? null); const t = this.app.time.time;
    if (!parent || t === this.lastSample) return;
    this.lastSample = t;
    const r = length(sub(b.position, parent.position));
    this.charts.distance.push(r); this.charts.speed.push(length(sub(b.velocity, parent.velocity))); this.charts.acceleration.push((parent.spec.mu + b.spec.mu) / (r * r));
  }

  private fillOverview(b: RenderBody): void {
    const f = this.overview; const s = b.spec; const known = CATALOG_BY_ID.get(s.id); const parent = this.app.body(s.parent ?? null); const kg = s.mu / G_KM;
    f.set(L('Масса', 'Mass'), U.mass(kg)); f.set(L('Средний радиус', 'Mean radius'), U.distance(s.radius, 6));
    if (known && known.axes[0] !== known.axes[2]) f.set(L('Полуоси', 'Semi-axes'), b.axes.map((a) => U.number(a, 6)).join(' × ') + L(' км', ' km'));
    f.set(L('Плотность', 'Density'), `${U.number(kg / ((4 / 3) * Math.PI * s.radius ** 3 * M3_PER_KM3), 4)} ${L('кг/м³', 'kg/m³')}`);
    f.set(L('Ускорение свободного падения', 'Surface gravity'), U.acceleration(s.mu / s.radius ** 2, 4));
    f.set(L('Температура', 'Temperature'), known ? `${U.number(known.temperature[0], 4)}…${U.number(known.temperature[2], 4)} К, ${L('средняя', 'mean')} ${U.temperature(known.temperature[1])}` : s.temperature ? U.temperature(s.temperature) : null);
    if (parent) {
      const el2 = stateToElements(sub(b.position, parent.position), sub(b.velocity, parent.velocity), parent.spec.mu + s.mu);
      f.set(L('Большая полуось', 'Semi-major axis'), U.distance(el2.a, 6)); f.set(L('Период обращения', 'Orbital period'), U.duration(el2.period));
    }
    const w = this.spinRate(b);
    f.set(L('Период вращения', 'Rotation period'), w ? `${U.duration(TWO_PI / Math.abs(w))}${w < 0 ? L(' (обратное)', ' (retrograde)') : ''}` : L('не измерен', 'not measured'));
    if (known) f.set(L('Альбедо (Бонда / геом.)', 'Albedo (Bond / geom.)'), `${U.number(known.bondAlbedo, 3)} / ${U.number(known.geometricAlbedo, 3)}`);
    f.set(L('Кратеры от ударов', 'Impact craters'), s.craters?.length ? `${s.craters.length}, ${L('крупнейший', 'largest')} ${U.distance(Math.max(...s.craters.map((c) => c.diameter)), 3)}` : null);
  }

  private spinRate(b: RenderBody): number {
    const w = bodyAngularVelocity(b.spec.id, this.app.time.time, b.spec.spin); const pole = bodyPole(b.spec.id, this.app.time.time, b.spec.spin);
    return w.x * pole.x + w.y * pole.y + w.z * pole.z;
  }

  private fillOrbit(b: RenderBody): void {
    const f = this.orbit; const parent = this.app.body(b.spec.parent ?? null);
    if (!parent) { f.set(L('Орбита', 'Orbit'), L('тело не имеет центра обращения', 'the body has no primary')); return; }
    const r = sub(b.position, parent.position); const v = sub(b.velocity, parent.velocity); const e = stateToElements(r, v, parent.spec.mu + b.spec.mu); const deg = (x: number): string => `${U.fixed(x * RAD_TO_DEG, 4)}°`;
    f.set(L('Центр обращения', 'Primary'), bodyName(parent.spec));
    f.set(L('Большая полуось a', 'Semi-major axis a'), U.distance(e.a, 8)); f.set(L('Эксцентриситет e', 'Eccentricity e'), U.fixed(e.e, 7)); f.set(L('Наклонение i', 'Inclination i'), deg(e.i), L('К эклиптике J2000', 'To the J2000 ecliptic'));
    f.set(L('Долгота узла Ω', 'Ascending node Ω'), deg(e.Omega)); f.set(L('Аргумент перицентра ω', 'Argument of periapsis ω'), deg(e.omega)); f.set(L('Средняя аномалия M', 'Mean anomaly M'), deg(e.M)); f.set(L('Истинная аномалия ν', 'True anomaly ν'), deg(e.nu));
    f.set(L('Перицентр', 'Periapsis'), U.distance(e.periapsis, 7)); f.set(L('Апоцентр', 'Apoapsis'), e.a > 0 ? U.distance(e.apoapsis, 7) : '∞'); f.set(L('Период', 'Period'), U.duration(e.period));
    f.set(L('Текущее расстояние', 'Current distance'), U.distance(length(r), 8)); f.set(L('Текущая скорость', 'Current speed'), U.speed(length(v), 7));
    f.set(L('Наклон оси к орбите', 'Axial tilt'), this.spinRate(b) ? deg(this.trueObliquity(b, r, v)) : null);
  }

  private trueObliquity(b: RenderBody, r: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }): number {
    const tilt = obliquity(bodyPole(b.spec.id, this.app.time.time, b.spec.spin), r, v);
    // Наклон считается по направлению вращения: у Венеры 177°, у Урана 98°.
    return this.spinRate(b) < 0 ? Math.PI - tilt : tilt;
  }

  private fillPhysics(b: RenderBody): void {
    const f = this.physics; const s = b.spec; const parent = this.app.body(s.parent ?? null); const sun = this.app.body('sun'); const known = CATALOG_BY_ID.get(s.id); const kg = s.mu / G_KM;
    f.set(L('Вторая космическая скорость', 'Escape speed'), U.speed(escapeSpeed(s.mu, s.radius), 4)); f.set('μ = GM', `${U.number(s.mu, 9)} ${L('км³/с²', 'km³/s²')}`);
    if (sun && b !== sun) {
      const d = length(sub(b.position, sun.position));
      f.set(L('Освещённость', 'Solar irradiance'), `${U.number(b.lighting.sunColor[1] * 1361, 4)} ${L('Вт/м²', 'W/m²')}`); f.set(L('Равновесная температура', 'Equilibrium temperature'), U.temperature(equilibriumTemperature(d, known?.bondAlbedo ?? 0.3)));
    }
    if (parent) {
      const r = length(sub(b.position, parent.position)); const e = stateToElements(sub(b.position, parent.position), sub(b.velocity, parent.velocity), parent.spec.mu + s.mu);
      if (e.a > 0 && s.mu > 0) { f.set(L('Сфера Хилла', 'Hill sphere'), U.distance(hillRadius(e.a, e.e, s.mu, parent.spec.mu), 4)); f.set(L('Сфера действия', 'Sphere of influence'), U.distance(sphereOfInfluence(e.a, s.mu, parent.spec.mu), 4)); }
      const density = (m: number, R: number): number => m / G_KM / ((4 / 3) * Math.PI * R ** 3 * M3_PER_KM3); const roche = rocheLimit(parent.spec.radius, density(parent.spec.mu, parent.spec.radius), Math.max(density(s.mu, s.radius), 1));
      f.set(L('Предел Роша у центрального тела', 'Roche limit of the primary'), `${U.distance(roche.rigid, 4)} … ${U.distance(roche.fluid, 4)}`);
      if (e.a > 0 && s.kind === 'moon') {
        const heat = tidalHeating(parent.spec.mu, s.radius, e.a, e.e, known?.tidalQuality ?? DEFAULT_TIDAL_QUALITY); const w = this.spinRate(b); const n = TWO_PI / e.period;
        f.set(L('Приливный нагрев', 'Tidal heating'), `${U.power(heat)} (${U.number(heat / (4 * Math.PI * (s.radius * 1000) ** 2), 3)} ${L('Вт/м²', 'W/m²')})`, L('Оценка по k₂/Q и эксцентриситету', 'Estimate from k₂/Q and eccentricity'));
        f.set(L('Приливный захват', 'Tidal locking'), Math.abs(Math.abs(w) / n - 1) < LOCKED_TOLERANCE ? L('да, вращение 1:1', 'yes, 1:1 rotation') : `${L('нет, оценка времени', 'no, estimated time')} ${U.duration(tidalLockingTime(e.a, s.radius, kg, parent.spec.mu, DEFAULT_LOVE_NUMBER, DEFAULT_DISSIPATION_Q, Math.abs(w) || TWO_PI / (10 * HOUR_S)))}`);
      }
      f.set(L('Смещение перицентра (ОТО)', 'GR periapsis advance'), e.a > 0 && e.e < 1 ? `${U.number(periapsisAdvancePerCentury(parent.spec.mu, e.a, e.e), 4)}″ ${L('за столетие', 'per century')}` : null);
      const potential = parent.spec.mu / r + s.mu / s.radius; const rate = properTimeRate(potential, length(sub(b.velocity, parent.velocity)));
      f.set(L('Замедление времени на поверхности', 'Surface time dilation'), `${U.scientific(-rate, 3)} (${U.number(-rate * DAY_S * 1e6, 4)} ${L('мкс/сут', 'µs/day')})`, L('Отставание местных часов от координатного времени', 'Local clocks lag behind coordinate time'));
      f.set(L('Собственное время за год', 'Proper time per year'), `${L('отстаёт на', 'lags by')} ${U.duration(-rate * JULIAN_YEAR_S)}`);
    }
    f.set(L('Гравитационное красное смещение', 'Gravitational redshift'), U.scientific(gravitationalRedshift(s.mu, s.radius), 3)); f.set(L('Отклонение света у края', 'Light deflection at limb'), `${U.number(lightDeflection(s.mu, s.radius) * RAD_TO_ARCSEC, 3)}″`);
    f.set(L('Радиус Шварцшильда', 'Schwarzschild radius'), U.distance(schwarzschildRadius(s.mu), 3)); f.set(L('Энергия покоя', 'Rest energy'), kg > 0 ? `${U.scientific(kg * C2 * 1e6, 3)} ${L('Дж', 'J')}` : null);
    const v = length(b.velocity); f.set(L('Скорость относительно барицентра', 'Barycentric speed'), `${U.speed(v, 5)} (${U.scientific(v / C_LIGHT, 2)} c)`);
    if (parent && sun && parent !== sun) f.set(L('Угловой размер с центрального тела', 'Angular size from primary'), `${U.number(2 * Math.atan(s.radius / length(sub(b.position, parent.position))) * RAD_TO_DEG * 60, 4)}′`);
    if (sun && parent === sun && this.app.body('earth') && s.id !== 'earth') { const e = this.app.body('earth')!; f.set(L('Элонгация от Солнца с Земли', 'Elongation from the Sun'), `${U.fixed(angleBetween(sub(b.position, e.position), sub(sun.position, e.position)) * RAD_TO_DEG, 2)}°`); f.set(L('Расстояние до Земли', 'Distance to Earth'), `${U.number(length(sub(b.position, e.position)) / AU_KM, 7)} ${L('а.е.', 'AU')}`); }
  }

  dispose(): void { for (const c of this.cleanups) c(); this.root.remove(); }
}
