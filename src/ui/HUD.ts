/** Показания поверх сцены: дата, координаты, расстояния, скорость, производительность, мини-карта и компас. */
import { AU_KM, DEG, TWO_PI } from '../constants';
import { bodyName, type App, type NoticeKind } from '../app/App';
import { L } from '../i18n';
import { magneticAxis } from '../rendering/Magnetosphere';
import { cross, dot, length, normalize, scale, sub, type Vec3 } from '../utils/math';
import * as U from '../utils/units';
import { button, el, Facts } from './dom';

const MAP_SIZE = 168;
const COMPASS_SIZE = 96;
const NOTICE_MS = 6000;
const MAP_INNER_AU = 0.25;
const MAP_OUTER_AU = 45;

export class HUD {
  readonly root = el('div', { class: 'hud' });
  private readonly facts = new Facts();
  private readonly stats = el('div', { class: 'stats panel' });
  private readonly notices = el('div', { class: 'notices', aria: { live: 'polite' } });
  private readonly seek: HTMLElement;
  private readonly seekBar = el('i');
  private readonly seekText = el('span');
  private readonly loading = el('div', { class: 'loading-maps panel', hidden: true });
  private readonly map = el('canvas', { class: 'minimap', width: MAP_SIZE * 2, height: MAP_SIZE * 2, title: L('Мини-карта: вид сверху, логарифмический масштаб', 'Minimap: top view, logarithmic scale') });
  private readonly compass = el('canvas', { class: 'compass', width: COMPASS_SIZE * 2, height: COMPASS_SIZE * 2, title: L('Компас: направления на Солнце, Землю и север эклиптики', 'Compass: directions to the Sun, Earth and ecliptic north') });
  private readonly cockpit = el('div', { class: 'cockpit', hidden: true });
  private readonly cockpitFacts = new Facts();
  private readonly title = el('div', { class: 'hud-title' });
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App) {
    this.seek = el('div', { class: 'seek panel', hidden: true }, el('strong', {}, L('Расчёт движения', 'Computing motion')), this.seekText, el('div', { class: 'bar' }, this.seekBar), button(L('Остановить', 'Stop'), () => app.physics.cancelSeek()));
    this.cockpit.innerHTML = '<svg viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0H1600V900H0Z M150 90 Q800 20 1450 90 L1520 640 Q800 760 80 640Z" fill="#0b0e12" fill-rule="evenodd"/><path d="M150 90 Q800 20 1450 90 L1520 640 Q800 760 80 640Z" fill="none" stroke="#39424d" stroke-width="7"/><path d="M800 55 V700" stroke="#141a21" stroke-width="16"/><path d="M800 55 V700" stroke="#323b46" stroke-width="2"/><path d="M80 640 Q800 760 1520 640 L1600 900 H0Z" fill="#10151b"/><path d="M80 640 Q800 760 1520 640" fill="none" stroke="#4a5562" stroke-width="3"/></svg>';
    this.cockpit.append(el('div', { class: 'cockpit-panel' }, this.cockpitFacts.root));
    this.root.append(this.cockpit, el('div', { class: 'readout panel' }, this.title, this.facts.root), this.stats, this.notices, this.seek, this.loading, el('div', { class: 'instruments' }, this.map, this.compass));
    this.map.addEventListener('click', (e) => this.pickOnMap(e));
    this.cleanups.push(
      app.events.on('tick', () => this.update()),
      app.events.on('notice', ({ text, kind }) => this.notice(text, kind)),
      app.events.on('seek', (s) => { this.seek.hidden = !s.active; this.seekBar.style.width = `${(s.fraction * 100).toFixed(1)}%`; this.seekText.textContent = U.dateOnly(s.time * 1000 + Date.UTC(2000, 0, 1, 12)); }),
      app.events.on('download', ({ fraction, names }) => {
        this.loading.hidden = names.length === 0 || fraction >= 1;
        this.loading.textContent = `${L('Загрузка карт', 'Loading maps')}: ${Math.round(fraction * 100)} %`;
      }),
    );
  }

  notice(text: string, kind: NoticeKind): void {
    const node = el('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text);
    this.notices.append(node);
    while (this.notices.childElementCount > 4) this.notices.firstElementChild?.remove();
    setTimeout(() => node.remove(), NOTICE_MS);
  }

  private update(): void {
    const { app } = this; const o = app.settings.overlays; const b = app.selected;
    this.map.hidden = !o.minimap; this.compass.hidden = !o.compass; this.stats.hidden = !o.stats || app.fps < 1;
    if (!b) return;
    this.title.textContent = bodyName(b.spec);
    const f = this.facts; const sun = app.body('sun'); const earth = app.body('earth'); const camera = app.camera.pose.position;
    const au = (v: number): string => U.fixed(v / AU_KM, 6);
    // Координаты отсчитываются от Солнца, если оно есть, иначе от барицентра.
    const origin = sun && b !== sun ? sun.position : { x: 0, y: 0, z: 0 }; const p = sub(b.position, origin);
    f.set(L('Координаты x, y, z', 'Coordinates x, y, z'), `${au(p.x)}  ${au(p.y)}  ${au(p.z)} ${L('а.е.', 'AU')}`, L('Эклиптика J2000, относительно Солнца', 'J2000 ecliptic, relative to the Sun'));
    f.set(L('До Солнца', 'To the Sun'), sun && b !== sun ? `${U.distance(length(sub(b.position, sun.position)), 6)} · ${U.lightTime(length(sub(b.position, sun.position)))}` : null, L('Расстояние и время движения света', 'Distance and light travel time'));
    f.set(L('До Земли', 'To Earth'), earth && b !== earth ? `${U.distance(length(sub(b.position, earth.position)), 6)} · ${U.lightTime(length(sub(b.position, earth.position)))}` : null);
    const parent = app.body(b.spec.parent ?? null);
    f.set(L('Скорость', 'Speed'), parent ? U.speed(length(sub(b.velocity, parent.velocity)), 5) : U.speed(length(b.velocity), 5), L('Относительно тела, вокруг которого обращается', 'Relative to the body it orbits'));
    f.set(L('До камеры', 'To camera'), U.distance(Math.max(0, length(sub(b.position, camera)) - b.spec.radius), 4));
    if (app.camera.mode === 'surface') { const s = app.camera.surface; f.set(L('Место', 'Place'), `${U.latitude(s.lat)}, ${U.longitude(s.lon)} · ${L('высота', 'elevation')} ${U.number(s.elevation * 1000, 4)} ${L('м', 'm')}`); } else f.set(L('Место', 'Place'), null);
    this.updateCockpit();
    if (o.stats) this.updateStats();
    if (o.minimap) this.drawMap();
    if (o.compass) this.drawCompass();
  }

  private updateCockpit(): void {
    const on = this.app.camera.mode === 'cockpit'; this.cockpit.hidden = !on;
    if (!on) return;
    const c = this.app.camera.cockpit; const f = this.cockpitFacts; const R = this.app.selected?.spec.radius ?? 0;
    f.set(L('Высота', 'Altitude'), U.distance(c.altitude, 5)); f.set(L('Скорость', 'Speed'), U.speed(c.speed, 5));
    f.set(L('Перицентр', 'Periapsis'), c.orbit ? U.distance(c.orbit.periapsis - R, 5) : null); f.set(L('Апоцентр', 'Apoapsis'), c.orbit && c.orbit.a > 0 ? U.distance(c.orbit.apoapsis - R, 5) : '∞');
    f.set(L('Период', 'Period'), c.orbit && c.orbit.a > 0 ? U.duration(c.orbit.period) : '—'); f.set(L('Израсходовано ΔV', 'ΔV spent'), U.speed(c.spent, 4));
  }

  private updateStats(): void {
    const { app } = this; const s = app.scene.stats; const d = app.diagnostics;
    const drift = d ? Math.abs(d.energyDrift) : 0;
    this.stats.replaceChildren(
      el('b', { class: app.fps > 50 ? 'good' : app.fps > 25 ? 'fair' : 'poor' }, `${Math.round(app.fps)} FPS`), el('span', {}, `${U.fixed(app.frameMs, 1)} ${L('мс кадр', 'ms frame')}`), el('span', {}, `${U.fixed(d?.computeMs ?? 0, 1)} ${L('мс физика', 'ms physics')}`),
      el('span', {}, `${app.specs.length} ${L('тел', 'bodies')}`), el('span', {}, `${s.calls} ${L('вызовов', 'calls')} · ${U.number(s.triangles / 1000, 3)}k △`), el('span', {}, `${s.memoryMb} ${L('МБ карт', 'MB maps')} · ${Math.round(s.scale * 100)} %`),
      el('span', { title: L('Относительный дрейф полной энергии с начала отсчёта', 'Relative drift of the total energy since the reference epoch'), class: drift < 1e-9 ? 'good' : 'fair' }, `ΔE/E ${drift > 0 ? U.scientific(drift, 2) : '0'}`),
    );
  }

  // ─── Мини-карта ───────────────────────────────────────────────────────────
  private readonly places = new Map<string, { x: number; y: number }>();
  private mapPoint(p: Vec3): { x: number; y: number } {
    const r = Math.hypot(p.x, p.y) / AU_KM; const a = Math.atan2(p.y, p.x);
    // Логарифмический радиус: внутренние планеты не сливаются с Солнцем.
    const k = Math.max(0, Math.log(Math.max(r, MAP_INNER_AU * 0.6) / (MAP_INNER_AU * 0.6)) / Math.log(MAP_OUTER_AU / (MAP_INNER_AU * 0.6))) * (MAP_SIZE - 10);
    return { x: MAP_SIZE + Math.cos(a) * k, y: MAP_SIZE - Math.sin(a) * k };
  }

  private drawMap(): void {
    const c = this.map.getContext('2d'); const sun = this.app.body('sun') ?? this.app.scene.all[0];
    if (!c || !sun) return;
    c.clearRect(0, 0, MAP_SIZE * 2, MAP_SIZE * 2);
    c.strokeStyle = 'rgba(160,180,205,.16)'; c.lineWidth = 1;
    this.places.clear();
    for (const b of this.app.scene.all) {
      if (b.spec.kind === 'fragment' || b.spec.kind === 'moon') continue;
      const p = b === sun ? { x: MAP_SIZE, y: MAP_SIZE } : this.mapPoint(sub(b.position, sun.position));
      if (b.spec.kind === 'planet') { c.beginPath(); c.arc(MAP_SIZE, MAP_SIZE, Math.hypot(p.x - MAP_SIZE, p.y - MAP_SIZE), 0, TWO_PI); c.stroke(); }
      this.places.set(b.id, p);
    }
    for (const [id, p] of this.places) {
      const b = this.app.body(id)!; const chosen = id === this.app.selectedId || id === this.app.selected?.spec.parent;
      c.fillStyle = b.spec.color ?? '#aab'; c.beginPath(); c.arc(p.x, p.y, b === sun ? 7 : b.spec.kind === 'planet' ? 5 : 2.6, 0, TWO_PI); c.fill();
      if (chosen && b !== sun) { c.strokeStyle = '#ffb648'; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, 9, 0, TWO_PI); c.stroke(); }
    }
    // Камера: сектор обзора.
    const at = this.mapPoint(sub(this.app.camera.pose.position, sun.position)); const v = this.app.viewDirection; const a = Math.atan2(-v.y, v.x);
    c.fillStyle = 'rgba(255,182,72,.28)'; c.beginPath(); c.moveTo(at.x, at.y); c.arc(at.x, at.y, 46, a - 0.4, a + 0.4); c.closePath(); c.fill();
  }

  private pickOnMap(e: MouseEvent): void {
    const r = this.map.getBoundingClientRect(); const x = ((e.clientX - r.left) / r.width) * MAP_SIZE * 2; const y = ((e.clientY - r.top) / r.height) * MAP_SIZE * 2;
    let best: string | null = null; let d = 22;
    for (const [id, p] of this.places) { const q = Math.hypot(p.x - x, p.y - y); if (q < d) { d = q; best = id; } }
    if (best) this.app.select(best);
  }

  // ─── Компас ───────────────────────────────────────────────────────────────
  private drawCompass(): void {
    const c = this.compass.getContext('2d'); const b = this.app.selected;
    if (!c || !b) return;
    const R = COMPASS_SIZE; const camera = this.app.camera.pose.position;
    c.clearRect(0, 0, R * 2, R * 2);
    c.strokeStyle = 'rgba(160,180,205,.35)'; c.lineWidth = 2; c.beginPath(); c.arc(R, R, R - 8, 0, TWO_PI); c.stroke();
    c.font = '600 20px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    if (this.app.camera.mode === 'surface') {
      // Обычный компас: стороны света относительно взгляда.
      const heading = this.app.camera.surface.heading;
      const names = [L('С', 'N'), L('В', 'E'), L('Ю', 'S'), L('З', 'W')];
      names.forEach((n, k) => { const a = k * 90 * DEG - heading; c.fillStyle = k === 0 ? '#ff7a5c' : '#d7e0ea'; c.fillText(n, R + Math.sin(a) * (R - 26), R - Math.cos(a) * (R - 26)); });
      c.fillStyle = '#ffb648'; c.beginPath(); c.moveTo(R, 14); c.lineTo(R - 8, 30); c.lineTo(R + 8, 30); c.fill();
      c.fillStyle = '#d7e0ea'; c.fillText(`${Math.round(((heading / DEG) % 360 + 360) % 360)}°`, R, R);
      return;
    }
    const sun = this.app.body('sun'); const earth = this.app.body('earth');
    const arrows: [string, Vec3, string][] = [[L('С', 'N'), { x: 0, y: 0, z: 1 }, '#ff7a5c']];
    if (sun) arrows.push(['☉', normalize(sub(sun.position, camera)), '#ffd27a']);
    if (earth && b !== earth) arrows.push(['⊕', normalize(sub(earth.position, camera)), '#7fb8ff']);
    const parent = this.app.body(b.spec.parent ?? null);
    if (parent) arrows.push(['V', normalize(sub(b.velocity, parent.velocity)), '#8ee6b0']);
    const axis = this.app.settings.graphics.magnetosphere ? magneticAxis(b) : null;
    if (axis) arrows.push(['M', axis, '#c9a6ff']);
    for (const [name, direction, color] of arrows) {
      const v = this.app.toCameraSpace(direction); const x = R + v.x * (R - 24); const y = R - v.y * (R - 24);
      c.globalAlpha = v.z < 0 ? 1 : 0.45; c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(R, R); c.lineTo(x, y); c.stroke(); c.fillText(name, R + v.x * (R - 12), R - v.y * (R - 12));
    }
    c.globalAlpha = 1;
  }

  dispose(): void { for (const c of this.cleanups) c(); this.root.remove(); }
}

/** Наклон оси вращения к плоскости орбиты, рад. */
export function obliquity(pole: Vec3, r: Vec3, v: Vec3): number {
  const h = normalize(cross(r, v)); return Math.acos(Math.min(1, Math.max(-1, dot(normalize(scale(pole, 1)), h))));
}
