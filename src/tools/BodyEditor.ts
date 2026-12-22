/** Редактор тел: создание, изменение и удаление с расчётом орбиты по элементам. */
import { DEG, EARTH_MASS_KG, G_KM, HOUR_S, RAD_TO_DEG, SUN_TEMPERATURE_K, TWO_PI } from '../constants';
import { bodyName, type App } from '../app/App';
import type { State6 } from '../core/BodySystem';
import { elementsToState, schwarzschildRadius, stateToElements } from '../core/OrbitalMechanics';
import { bodyAngularVelocity, bodyPole } from '../core/Rotation';
import type { BodyKind, BodySpec } from '../core/types';
import type { SurfaceStyle } from '../data/visuals';
import { L } from '../i18n';
import { sub } from '../utils/math';
import * as U from '../utils/units';
import { button, el, FloatingWindow, numberField, section, select, textField, type NumberField } from '../ui/dom';

const KINDS: readonly (readonly [BodyKind, string, string])[] = [['planet', 'Планета', 'Planet'], ['moon', 'Спутник', 'Moon'], ['dwarf', 'Карликовая планета', 'Dwarf planet'], ['asteroid', 'Астероид', 'Asteroid'], ['comet', 'Комета', 'Comet'], ['star', 'Звезда', 'Star']];
const STYLES: readonly (readonly [SurfaceStyle | 'blackhole', string, string])[] = [['rocky', 'Каменная', 'Rocky'], ['cratered', 'Кратерированная', 'Cratered'], ['icy', 'Ледяная', 'Icy'], ['ocean', 'Океаническая', 'Ocean'], ['gas', 'Газовый гигант', 'Gas giant'], ['lava', 'Лавовая', 'Lava'], ['blackhole', 'Чёрная дыра', 'Black hole']];
/** Приливные параметры каменного тела: k₂ и запаздывание, с. */
const ROCKY_TIDE = { k2: 0.3, lag: 600 };
const M3_PER_KM3 = 1e9;

export interface BodyDraft { name: string; kind: BodyKind; parent: string; massKg: number; radius: number; style: string; color: string; periodHours: number; temperature: number; a: number; e: number; i: number; Omega: number; omega: number; M: number }

/** Описание и состояние нового тела относительно выбранного центра. */
export function buildBody(draft: BodyDraft, primary: { mu: number; state: State6 }, id: string): { spec: BodySpec; state: State6 } {
  const mu = draft.massKg * G_KM;
  const s = elementsToState({ a: draft.a, e: draft.e, i: draft.i, Omega: draft.Omega, omega: draft.omega, M: draft.M, epoch: 0, mu: primary.mu + mu });
  const p = primary.state;
  const hole = draft.style === 'blackhole';
  const radius = hole ? schwarzschildRadius(mu) : draft.radius;
  const spec: BodySpec = {
    id, name: draft.name, kind: hole ? 'star' : draft.kind, parent: draft.parent, mu, radius, color: draft.color, appearance: draft.kind === 'star' && !hole ? undefined : draft.style, custom: true, temperature: hole ? 0 : draft.temperature,
    tide: draft.kind === 'planet' || draft.kind === 'moon' ? ROCKY_TIDE : undefined,
    spin: draft.periodHours !== 0 ? { axis: { x: 0, y: 0, z: 1 }, rate: TWO_PI / (draft.periodHours * HOUR_S), phase: 0, epoch: 0 } : null,
  };
  return { spec, state: [p[0] + s.r.x, p[1] + s.r.y, p[2] + s.r.z, p[3] + s.v.x, p[4] + s.v.y, p[5] + s.v.z] };
}

export class BodyEditor {
  private readonly window: FloatingWindow;
  private readonly fields: Record<'mass' | 'radius' | 'period' | 'temperature' | 'a' | 'e' | 'i' | 'Omega' | 'omega' | 'M', NumberField>;
  private readonly name = textField(L('Название', 'Name'), L('Новая планета', 'New planet'));
  private readonly color = el('input', { type: 'color', value: '#c98f5a' });
  private kind: BodyKind = 'planet';
  private style: string = 'rocky';
  private parent = 'sun';
  private readonly density = el('p', { class: 'muted' });
  private counter = 0;
  private readonly off: () => void;

  constructor(private readonly app: App, host: HTMLElement, onClose: () => void) {
    this.window = new FloatingWindow(host, L('Редактор тел', 'Body editor'), { width: 420 });
    const update = (): void => this.showDensity();
    this.fields = {
      mass: numberField(L('Масса', 'Mass'), 1, update, { min: 0, unit: L('масс Земли', 'Earth masses') }), radius: numberField(L('Радиус', 'Radius'), 6371, update, { min: 1e-4, max: 5e6, unit: L('км', 'km') }),
      period: numberField(L('Период вращения', 'Rotation period'), 24, undefined, { unit: L('ч (− обратное)', 'h (− retrograde)') }), temperature: numberField(L('Температура', 'Temperature'), 288, undefined, { min: 0, max: 60000, unit: 'К' }),
      a: numberField(L('Большая полуось', 'Semi-major axis'), 1.5e8, undefined, { unit: L('км (− гипербола)', 'km (− hyperbola)') }), e: numberField(L('Эксцентриситет', 'Eccentricity'), 0.05, undefined, { min: 0, max: 50 }), i: numberField(L('Наклонение', 'Inclination'), 5, undefined, { min: 0, max: 180, unit: '°' }),
      Omega: numberField(L('Долгота узла Ω', 'Node Ω'), 0, undefined, { unit: '°' }), omega: numberField(L('Аргумент перицентра ω', 'Periapsis ω'), 0, undefined, { unit: '°' }), M: numberField(L('Средняя аномалия', 'Mean anomaly'), 180, undefined, { unit: '°' }),
    };
    this.build();
    this.off = app.events.on('select', () => this.build());
    this.window.onClose = () => { this.off(); onClose(); };
  }

  private build(): void {
    const { app, fields: f } = this; const bodies = app.ordered(); const current = app.specs.find((s) => s.id === app.selectedId);
    this.window.body.replaceChildren(
      section(L('Новое тело', 'New body'), this.name.root, el('div', { class: 'grid2' },
        select(L('Тип', 'Type'), KINDS.map(([k, ru, en]) => [k, L(ru, en)] as const), this.kind, (v) => { this.kind = v; if (v === 'star') { f.temperature.set(SUN_TEMPERATURE_K); f.mass.set(33000); f.radius.set(120000); } }),
        select(L('Облик', 'Appearance'), STYLES.map(([k, ru, en]) => [k, L(ru, en)] as const), this.style as SurfaceStyle, (v) => { this.style = v; if ((v as string) === 'blackhole') f.mass.set(333000); this.showDensity(); }),
        f.mass.root, f.radius.root, f.period.root, f.temperature.root, el('label', { class: 'field' }, el('span', {}, L('Цвет', 'Colour')), this.color),
        select(L('Обращается вокруг', 'Orbits'), bodies.map((b) => [b.id, bodyName(b)] as const), bodies.some((b) => b.id === this.parent) ? this.parent : bodies[0].id, (v) => { this.parent = v; this.suggestOrbit(); })), this.density),
      section(L('Элементы орбиты', 'Orbital elements'), el('div', { class: 'grid2' }, f.a.root, f.e.root, f.i.root, f.Omega.root, f.omega.root, f.M.root),
        el('div', { class: 'row' }, button(L('Добавить тело', 'Add body'), () => this.create(), { class: 'primary', icon: 'add' }), button(L('Круговая орбита рядом', 'Nearby circular orbit'), () => { f.e.set(0); this.suggestOrbit(); }))),
      current ? section(`${L('Выбрано', 'Selected')}: ${bodyName(current)}`, el('div', { class: 'row' }, button(L('Скопировать в форму', 'Copy to form'), () => this.load(current)), button(L('Применить изменения', 'Apply changes'), () => this.apply(current)), button(L('Удалить', 'Delete'), () => this.remove(current), { icon: 'trash', class: 'danger' }))) : el('div'),
    );
    this.showDensity();
  }

  private draft(): BodyDraft {
    const f = this.fields; const v = (k: keyof typeof f): number => f[k].get();
    return { name: this.name.input.value.trim() || L('Без имени', 'Unnamed'), kind: this.kind, parent: this.parent, massKg: v('mass') * EARTH_MASS_KG, radius: v('radius'), style: this.style, color: this.color.value, periodHours: v('period'), temperature: v('temperature'), a: v('a'), e: v('e'), i: v('i') * DEG, Omega: v('Omega') * DEG, omega: v('omega') * DEG, M: v('M') * DEG };
  }

  private showDensity(): void {
    const d = this.draft();
    if (this.style === 'blackhole') { this.density.textContent = `${L('Радиус горизонта', 'Horizon radius')}: ${U.distance(schwarzschildRadius(d.massKg * G_KM), 4)}`; return; }
    const rho = d.massKg / ((4 / 3) * Math.PI * d.radius ** 3 * M3_PER_KM3);
    this.density.textContent = `${L('Средняя плотность', 'Mean density')}: ${U.number(rho, 3)} ${L('кг/м³', 'kg/m³')} · g = ${U.number((d.massKg * G_KM / d.radius ** 2) * 1000, 3)} ${L('м/с²', 'm/s²')}`;
  }

  /** Орбита подходящего размера для выбранного центра. */
  private suggestOrbit(): void {
    const p = this.app.body(this.parent);
    if (!p) return;
    this.fields.a.set(p.spec.kind === 'star' ? 1.5e8 : p.spec.radius * 12);
  }

  private create(): void {
    const { app } = this; const d = this.draft(); const primary = app.body(d.parent);
    const invalid = Object.values(d).some((v) => typeof v === 'number' && !Number.isFinite(v)) || !(d.radius > 0) || d.a === 0 || (d.e < 1) !== (d.a > 0) || !primary;
    if (invalid) { app.notify(L('Проверьте поля: у эллипса a > 0 и e < 1, у гиперболы a < 0 и e > 1', 'Check the fields: an ellipse needs a > 0 and e < 1, a hyperbola a < 0 and e > 1'), 'warning'); return; }
    if (d.a > 0 && d.a * (1 - d.e) < primary.spec.radius + d.radius) app.notify(L('Перицентр внутри тела: столкновение неизбежно', 'Periapsis is inside the body: a collision is certain'), 'warning');
    let id = ''; do { this.counter++; id = `custom-${this.counter}`; } while (app.specs.some((s) => s.id === id));
    const p = primary.position; const v = primary.velocity;
    const { spec, state } = buildBody(d, { mu: primary.spec.mu, state: [p.x, p.y, p.z, v.x, v.y, v.z] }, id);
    app.physics.add(spec, state);
    app.notify(L(`Тело «${d.name}» добавлено`, `“${d.name}” added`), 'success');
    const off = app.events.on('bodies', () => { if (app.specs.some((s) => s.id === id)) { off(); app.select(id); } });
  }

  private load(spec: BodySpec): void {
    const b = this.app.body(spec.id); const parent = this.app.body(spec.parent ?? null); const f = this.fields;
    if (!b) return;
    this.name.input.value = bodyName(spec); this.kind = spec.kind; this.color.value = /^#[0-9a-f]{6}$/i.test(spec.color ?? '') ? spec.color! : '#999999';
    if (parent) this.parent = parent.id;
    f.mass.set(spec.mu / G_KM / EARTH_MASS_KG); f.radius.set(spec.radius); f.temperature.set(spec.temperature ?? 250);
    const w = bodyAngularVelocity(spec.id, this.app.time.time, spec.spin); const pole = bodyPole(spec.id, this.app.time.time, spec.spin); const rate = w.x * pole.x + w.y * pole.y + w.z * pole.z;
    f.period.set(rate ? TWO_PI / rate / HOUR_S : 0);
    if (parent) { const e = stateToElements(sub(b.position, parent.position), sub(b.velocity, parent.velocity), parent.spec.mu + spec.mu); f.a.set(e.a); f.e.set(e.e); f.i.set(e.i * RAD_TO_DEG); f.Omega.set(e.Omega * RAD_TO_DEG); f.omega.set(e.omega * RAD_TO_DEG); f.M.set(e.M * RAD_TO_DEG); }
    this.build();
  }

  private apply(spec: BodySpec): void {
    const { app } = this; const d = this.draft(); const parent = app.body(d.parent);
    if (!parent || parent.id === spec.id || !(d.radius > 0) || !Number.isFinite(d.a + d.e + d.M)) { app.notify(L('Изменения не применены: проверьте поля', 'Changes not applied: check the fields'), 'warning'); return; }
    const built = buildBody(d, { mu: parent.spec.mu, state: [parent.position.x, parent.position.y, parent.position.z, parent.velocity.x, parent.velocity.y, parent.velocity.z] }, spec.id);
    const catalogued = !spec.custom;
    app.physics.update(spec.id, catalogued
      // У тел каталога сохраняются облик и модель вращения, меняются масса, размер и орбита.
      ? { mu: built.spec.mu, radius: d.radius, parent: d.parent, temperature: d.temperature }
      : built.spec, built.state);
    app.notify(L('Изменения применены', 'Changes applied'), 'success');
  }

  private remove(spec: BodySpec): void {
    this.app.physics.remove(spec.id);
    const moons = this.app.specs.filter((s) => s.parent === spec.id).length;
    this.app.notify(moons > 0 ? L(`${bodyName(spec)}: тело удалено, спутники (${moons}) продолжат полёт без него`, `${bodyName(spec)} removed; its moons (${moons}) fly on without it`) : L(`${bodyName(spec)}: тело удалено`, `${bodyName(spec)} removed`), 'info');
  }

  close(): void { this.window.close(); }
}
