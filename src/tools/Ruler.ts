/** Линейка: расстояние, время света и угловое разделение между телами. */
import { RAD_TO_DEG } from '../constants';
import { bodyName, type App } from '../app/App';
import { L } from '../i18n';
import { angleBetween, length, sub } from '../utils/math';
import * as U from '../utils/units';
import { el, Facts, FloatingWindow, select } from '../ui/dom';

export class Ruler {
  private readonly window: FloatingWindow;
  private readonly facts = new Facts();
  private a: string; private b: string;
  private minimum = Infinity; private maximum = 0;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App, host: HTMLElement, onClose: () => void) {
    this.a = app.selectedId ?? 'earth'; this.b = app.selected?.spec.parent ?? (this.a === 'moon' ? 'earth' : 'moon');
    if (!app.body(this.b)) this.b = app.ordered().find((s) => s.id !== this.a)?.id ?? this.a;
    this.window = new FloatingWindow(host, L('Линейка', 'Ruler'), { width: 360 });
    const list = app.ordered().map((s) => [s.id, bodyName(s)] as const); const restart = (): void => { this.minimum = Infinity; this.maximum = 0; this.update(); };
    this.window.body.append(el('div', { class: 'grid2' }, select(L('От', 'From'), list, this.a, (v) => { this.a = v; restart(); }), select(L('До', 'To'), list, this.b, (v) => { this.b = v; restart(); })), this.facts.root);
    this.cleanups.push(app.events.on('tick', () => this.update()));
    this.window.onClose = () => { for (const c of this.cleanups) c(); app.scene.orbits.setPath({ id: 'ruler', points: [], origin: null, color: '#fff' }); onClose(); };
    this.update();
  }

  private update(): void {
    const { app, facts: f } = this; const p = app.body(this.a); const q = app.body(this.b);
    if (!p || !q || p === q) { f.set(L('Расстояние', 'Distance'), L('выберите два разных тела', 'choose two different bodies')); return; }
    const between = sub(q.position, p.position); const d = length(between); const v = sub(q.velocity, p.velocity);
    this.minimum = Math.min(this.minimum, d); this.maximum = Math.max(this.maximum, d);
    f.set(L('Между центрами', 'Centre to centre'), U.distance(d, 9)); f.set(L('Между поверхностями', 'Surface to surface'), U.distance(Math.max(0, d - p.spec.radius - q.spec.radius), 8)); f.set(L('Свет проходит за', 'Light travel time'), U.lightTime(d));
    f.set(L('Относительная скорость', 'Relative speed'), U.speed(length(v), 5)); f.set(L('Сближение (−) или удаление (+)', 'Range rate'), U.speed((between.x * v.x + between.y * v.y + between.z * v.z) / d, 5));
    f.set(L('Угловой размер цели', 'Target angular size'), `${U.number(2 * Math.asin(Math.min(1, q.spec.radius / d)) * RAD_TO_DEG * 3600, 4)}″`);
    const sun = app.body('sun'); f.set(L('Угол от Солнца', 'Angle from the Sun'), sun && p !== sun && q !== sun ? `${U.fixed(angleBetween(between, sub(sun.position, p.position)) * RAD_TO_DEG, 3)}°` : null);
    f.set(L('Наименьшее / наибольшее за замер', 'Min / max while measuring'), `${U.distance(this.minimum, 6)} / ${U.distance(this.maximum, 6)}`);
    app.scene.orbits.setPath({ id: 'ruler', points: [{ x: 0, y: 0, z: 0 }, between], origin: this.a, color: '#ffe08a' });
  }

  close(): void { this.window.close(); }
}
