/** Симулятор столкновений: прицельный пуск ударника с заданными размером, скоростью, углом и точкой падения. */
import { DEG, G_KM, HOUR_S, JOULES_PER_MEGATON, JULIAN_YEAR_S } from '../constants';
import { bodyName, type App } from '../app/App';
import type { State6 } from '../core/BodySystem';
import { craterSize } from '../core/CollisionSystem';
import { escapeSpeed, propagateKepler, sphereMu } from '../core/OrbitalMechanics';
import { bodyMatrix } from '../core/Rotation';
import type { BodySpec, CollisionReport, CollisionRegime } from '../core/types';
import { L } from '../i18n';
import { add, cross, fromSpherical, length, mulMatVec, normalize, scale, type Mat3, type Vec3 } from '../utils/math';
import * as U from '../utils/units';
import { button, el, Facts, FloatingWindow, numberField, section, select, type NumberField } from '../ui/dom';

const PRESETS: readonly (readonly [string, string, number, number, number, number])[] = [
  // Название, диаметр (км), плотность, скорость (км/с), угол.
  ['Челябинск, 2013', 'Chelyabinsk, 2013', 0.019, 3300, 19, 18], ['Аризонский кратер', 'Meteor Crater', 0.05, 7800, 12.8, 45], ['Чиксулуб, 66 млн лет назад', 'Chicxulub, 66 Myr ago', 14, 2600, 20, 60], ['Комета Шумейкеров — Леви 9', 'Shoemaker–Levy 9', 2, 500, 60, 45],
  ['Церера', 'Ceres-sized', 940, 2160, 20, 45], ['Тейя: рождение Луны', 'Theia: birth of the Moon', 6400, 4000, 11.5, 45],
];
const MIN_APPROACH_RADII = 25;

export interface ImpactPlan { diameter: number; density: number; speed: number; angle: number; azimuth: number; lon: number; lat: number; hours: number }

/**
 * Состояние ударника относительно мишени, при котором он через заданное время упадёт в выбранную точку.
 * Скорость и угол задаются у поверхности; траектория получается обратным движением по двум телам.
 */
export function aimImpactor(plan: ImpactPlan, target: { mu: number; radius: number; mass: number }, orientationAtImpact: Mat3): { r: Vec3; v: Vec3 } {
  const up = mulMatVec(orientationAtImpact, fromSpherical(plan.lon, plan.lat));
  const east = normalize(mulMatVec(orientationAtImpact, { x: -Math.sin(plan.lon), y: Math.cos(plan.lon), z: 0 })); const north = cross(up, east);
  // Азимут — направление полёта над поверхностью, от севера к востоку.
  const heading = add(scale(north, Math.cos(plan.azimuth)), scale(east, Math.sin(plan.azimuth)));
  const direction = normalize(add(scale(heading, Math.cos(plan.angle)), scale(up, -Math.sin(plan.angle))));
  const r = scale(up, target.radius + plan.diameter / 2);
  const back = propagateKepler({ r, v: scale(direction, plan.speed) }, target.mu + target.mass, -plan.hours * HOUR_S);
  return { r: back.r, v: back.v };
}

export const regimeName = (r: CollisionRegime): string => ({
  merge: L('слияние', 'merger'), bounce: L('упругий отскок', 'elastic bounce'), cratering: L('образование кратера', 'cratering'), 'partial-accretion': L('частичное слияние с выбросом', 'partial accretion'), 'hit-and-run': L('касательный удар', 'hit-and-run'), erosion: L('эрозия мишени', 'erosion'), disruption: L('разрушение', 'disruption'), supercatastrophic: L('полное разрушение', 'supercatastrophic disruption'),
}[r]);

export function describeCollision(r: CollisionReport): string {
  const crater = r.crater ? `, ${L('кратер', 'crater')} ${U.distance(r.crater.diameter, 3)}` : '';
  return `${r.impactorName} → ${r.targetName}: ${regimeName(r.regime)}, ${U.speed(r.speed, 3)}, ${U.energy(r.energy)}${crater}${r.fragments ? `, ${L('осколков', 'fragments')} ${r.fragments}` : ''}`;
}

export class CollisionTool {
  private readonly window: FloatingWindow;
  private readonly f: Record<'diameter' | 'density' | 'speed' | 'angle' | 'azimuth' | 'lon' | 'lat' | 'hours', NumberField>;
  private readonly preview = new Facts();
  private readonly log = el('div', { class: 'log' });
  private targetId: string;
  private counter = 0;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App, host: HTMLElement, onClose: () => void) {
    this.targetId = app.selectedId && app.selected?.spec.kind !== 'star' ? app.selectedId : 'earth';
    const change = (): void => this.update();
    this.f = {
      diameter: numberField(L('Диаметр', 'Diameter'), 10, change, { min: 1e-3, max: 2e5, unit: L('км', 'km') }), density: numberField(L('Плотность', 'Density'), 2700, change, { min: 50, max: 25000, unit: L('кг/м³', 'kg/m³') }),
      speed: numberField(L('Скорость у поверхности', 'Impact speed'), 20, change, { min: 0.01, max: 5000, unit: L('км/с', 'km/s') }), angle: numberField(L('Угол к горизонту', 'Angle to horizon'), 45, change, { min: 5, max: 90, unit: '°' }), azimuth: numberField(L('Азимут полёта', 'Heading'), 250, change, { min: 0, max: 360, unit: '°' }),
      lon: numberField(L('Долгота', 'Longitude'), -89.5, change, { min: -180, max: 360, unit: '°' }), lat: numberField(L('Широта', 'Latitude'), 21.3, change, { min: -90, max: 90, unit: '°' }), hours: numberField(L('Время до удара', 'Time to impact'), 3, change, { min: 0.05, max: 240, unit: L('ч', 'h') }),
    };
    this.window = new FloatingWindow(host, L('Симулятор столкновений', 'Impact simulator'), { width: 420 });
    this.window.onClose = () => { for (const c of this.cleanups) c(); this.app.scene.orbits.setPath({ id: 'impact', points: [], origin: null, color: '#fff' }); onClose(); };
    this.cleanups.push(app.events.on('collision', () => this.showLog()));
    this.build(); this.update(); this.showLog();
  }

  private build(): void {
    const { f, app } = this; const targets = app.ordered().filter((s) => s.kind !== 'comet');
    const mode = app.settings.physics;
    this.window.body.append(
      select(L('Мишень', 'Target'), targets.map((s) => [s.id, bodyName(s)] as const), this.targetId, (v) => { this.targetId = v; app.select(v); this.update(); }),
      section(L('Готовые сценарии', 'Presets'), el('div', { class: 'chips' }, ...PRESETS.map(([ru, en, d, rho, v, a]) => button(L(ru, en), () => { f.diameter.set(d); f.density.set(rho); f.speed.set(v); f.angle.set(a); this.update(); }, { class: 'chip' })))),
      section(L('Ударник', 'Impactor'), el('div', { class: 'grid2' }, f.diameter.root, f.density.root, f.speed.root, f.angle.root, f.azimuth.root, f.hours.root)),
      section(L('Место падения', 'Impact site'), el('div', { class: 'grid2' }, f.lat.root, f.lon.root)),
      section(L('Модель столкновений', 'Collision model'), select(L('Режим', 'Mode'), [['realistic', L('Реалистичный', 'Realistic')], ['elastic', L('Упругий отскок', 'Elastic bounce')], ['merge', L('Полное слияние', 'Perfect merging')]] as const, mode.collisionMode, (v) => app.settings.update('physics', { collisionMode: v }))),
      section(L('Прогноз', 'Prediction'), this.preview.root),
      el('div', { class: 'row' }, button(L('Запустить ударник', 'Launch impactor'), () => this.launch(), { class: 'primary', icon: 'impact' })),
      section(L('Журнал столкновений', 'Collision log'), this.log),
    );
  }

  private plan(): ImpactPlan { const f = this.f; return { diameter: f.diameter.get(), density: f.density.get(), speed: f.speed.get(), angle: f.angle.get() * DEG, azimuth: f.azimuth.get() * DEG, lon: f.lon.get() * DEG, lat: f.lat.get() * DEG, hours: f.hours.get() }; }

  private update(): void {
    const p = this.plan(); const b = this.app.body(this.targetId);
    if (!b || Object.values(p).some((v) => !Number.isFinite(v))) return;
    const mass = sphereMu(p.diameter / 2, p.density) / G_KM; const m2 = b.spec.mu / G_KM; const joules = 0.5 * ((mass * m2) / (mass + m2)) * (p.speed * 1000) ** 2;
    const gravity = (b.spec.mu / b.spec.radius ** 2) * 1000; const rho = m2 / ((4 / 3) * Math.PI * (b.spec.radius * 1000) ** 3);
    const c = craterSize(p.diameter / 2, p.density, rho, p.speed, Math.max(p.angle, 0.1), gravity); const f = this.preview; const fluid = b.visual.lambert === 1;
    f.set(L('Масса ударника', 'Impactor mass'), U.mass(mass)); f.set(L('Энергия', 'Energy'), U.energy(joules)); f.set(L('Вторая космическая мишени', 'Target escape speed'), U.speed(escapeSpeed(b.spec.mu, b.spec.radius), 4));
    f.set(L('Диаметр кратера', 'Crater diameter'), fluid ? L('кратера не будет: нет твёрдой поверхности', 'none: no solid surface') : c.diameter > b.spec.radius ? L('разрушение поверхности планеты', 'global resurfacing') : U.distance(c.diameter, 3)); f.set(L('Глубина кратера', 'Crater depth'), fluid || c.diameter > b.spec.radius ? null : U.distance(c.depth, 3));
    // Магнитуда по Collins et al. (2005): M = 0,67·lg E − 5,87.
    f.set(L('Эквивалент землетрясения', 'Earthquake magnitude'), fluid ? null : `${U.number(Math.min(15, 0.67 * Math.log10(joules) - 5.87), 3)}`);
    f.set(L('Такие удары по Земле', 'Such impacts on Earth'), this.targetId === 'earth' && joules > 0 ? `${L('раз в', 'once per')} ${U.duration(109 * Math.max(joules / JOULES_PER_MEGATON, 1e-3) ** 0.78 * JULIAN_YEAR_S)}` : null);
    if (p.speed < escapeSpeed(b.spec.mu, b.spec.radius)) f.set(L('Замечание', 'Note'), L('скорость ниже второй космической: тело выйдет с замкнутой орбиты', 'below escape speed: the impactor starts on a bound orbit')); else f.set(L('Замечание', 'Note'), null);
  }

  private launch(): void {
    const { app } = this; const p = this.plan(); const b = app.body(this.targetId);
    if (!b || Object.values(p).some((v) => !Number.isFinite(v))) { app.notify(L('Проверьте поля ударника', 'Check the impactor fields'), 'warning'); return; }
    const mu = sphereMu(p.diameter / 2, p.density); const impactTime = app.time.time + p.hours * HOUR_S;
    const at = aimImpactor(p, { mu: b.spec.mu, radius: b.spec.radius, mass: mu }, bodyMatrix(b.id, impactTime, b.spec.spin));
    if (length(at.r) < b.spec.radius * 1.05) { app.notify(L('Траектория проходит сквозь мишень: увеличьте скорость или уменьшите время', 'The path crosses the target: raise the speed or shorten the time'), 'warning'); return; }
    let id = ''; do { this.counter++; id = `impactor-${this.counter}`; } while (app.specs.some((s) => s.id === id));
    const spec: BodySpec = { id, name: L(`Ударник ${this.counter}`, `Impactor ${this.counter}`), kind: 'asteroid', parent: b.id, mu, radius: p.diameter / 2, color: '#b09a80', appearance: p.density < 1200 ? 'icy' : 'cratered', custom: true, temperature: 250, spin: { axis: normalize({ x: 0.3, y: 0.2, z: 0.9 }), rate: 6e-4, phase: 0, epoch: 0 } };
    const state: State6 = [b.position.x + at.r.x, b.position.y + at.r.y, b.position.z + at.r.z, b.velocity.x + at.v.x, b.velocity.y + at.v.y, b.velocity.z + at.v.z];
    app.physics.add(spec, state);
    if (length(at.r) > b.spec.radius * MIN_APPROACH_RADII) app.time.setRate(3600); else app.time.setRate(600);
    app.time.setPaused(false); app.time.setDirection(1);
    app.select(b.id);
    app.notify(L(`Ударник запущен: столкновение через ${U.duration(p.hours * HOUR_S)}`, `Impactor launched: impact in ${U.duration(p.hours * HOUR_S)}`), 'info');
    this.drawPath(id, b.id, p.hours);
  }

  /** Прогнозная траектория по полной модели сил. */
  private drawPath(id: string, target: string, hours: number): void {
    const off = this.app.events.on('bodies', () => {
      if (!this.app.specs.some((s) => s.id === id)) return;
      off();
      void this.app.physics.predict([id], target, hours * HOUR_S * 1.05, 160).then(({ tracks }) => {
        const t = tracks[0]; const points: Vec3[] = [];
        for (let i = 0; i < t.length; i += 3) if (Number.isFinite(t[i])) points.push({ x: t[i], y: t[i + 1], z: t[i + 2] });
        this.app.scene.orbits.setPath({ id: 'impact', points, origin: target, color: '#ff8a5c' });
      });
    });
  }

  private showLog(): void {
    this.app.scene.orbits.setPath({ id: 'impact', points: [], origin: null, color: '#fff' });
    const rows = [...this.app.collisions].reverse().slice(0, 12).map((r) => el('div', {}, describeCollision(r)));
    this.log.replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted' }, L('Столкновений пока не было', 'No collisions yet'))]));
  }

  close(): void { this.window.close(); }
}
