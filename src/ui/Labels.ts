/** Подписи тел, точек Лагранжа и мест на поверхности; элементы берутся из пула. */
import { bodyName, type App } from '../app/App';
import type { Vec3 } from '../utils/math';
import { el } from './dom';

const MAX_LABELS = 90;
/** Подпись исчезает, когда диск занимает больше этого радиуса, px. */
const HIDE_PIXELS = 260;
const MOON_SEPARATION_PX = 26;

interface Label { node: HTMLElement; text: string; id: string | null }

export class Labels {
  readonly root = el('div', { class: 'labels' });
  private readonly pool: Label[] = [];
  private used = 0;
  private readonly off: () => void;

  constructor(private readonly app: App) {
    const update = (): void => this.update();
    app.onFrame.add(update);
    this.off = () => app.onFrame.delete(update);
  }

  private update(): void {
    this.used = 0;
    const { app } = this; const o = app.settings.overlays;
    this.root.hidden = !o.labels;
    if (!o.labels) return;
    const ratio = app.scene.canvas.clientHeight / Math.max(app.scene.canvas.height, 1);
    const taken: { x: number; y: number; w: number }[] = [];
    const focus = app.selected; const close = focus && focus.pixels * ratio > 120;
    const list = app.scene.all.filter((b) => b.spec.kind !== 'fragment').sort((a, b) => Number(b.id === app.selectedId) - Number(a.id === app.selectedId) || b.spec.mu - a.spec.mu);
    for (const b of list) {
      const selected = b.id === app.selectedId; const size = b.pixels * ratio;
      if (close && !selected && b.spec.parent !== focus.id && (b.spec.kind !== 'star' || size < 3)) continue;
      if (size > HIDE_PIXELS || (!selected && b.spec.kind === 'moon' && !o.smallMoons)) continue;
      const s = app.scene.screenPosition(b.position);
      if (!s?.ahead || !this.inside(s)) continue;
      const parent = b.spec.parent ? app.body(b.spec.parent) : undefined;
      if (parent && b.spec.kind === 'moon' && !selected) {
        // Спутники подписываются, когда отделились от планеты на экране.
        const p = app.scene.screenPosition(parent.position);
        if (p && Math.hypot(p.x - s.x, p.y - s.y) < MOON_SEPARATION_PX + parent.pixels * ratio * 0.2) continue;
        if (!b.visible) continue;
      }
      const x = s.x + Math.max(size * 0.75, 6) + 5; const y = s.y - Math.max(size * 0.75, 4);
      const text = bodyName(b.spec); const w = text.length * 7.5;
      if (!selected && taken.some((t) => Math.abs(t.y - y) < 14 && x < t.x + t.w && t.x < x + w)) continue;
      taken.push({ x, y, w });
      this.place(text, x, y, selected ? 'label selected' : `label ${b.spec.kind}`, b.id);
    }
    for (const l of app.scene.orbits.lagrange) this.point(l.name, l.position, 'label point');
    for (let i = this.used; i < this.pool.length; i++) if (!this.pool[i].node.hidden) this.pool[i].node.hidden = true;
  }

  private point(text: string, position: Vec3, className: string): void { const s = this.app.scene.screenPosition(position); if (s?.ahead && this.inside(s)) this.place(text, s.x, s.y, className, null); }
  private inside(s: { x: number; y: number }): boolean { const c = this.app.scene.canvas; return s.x > -60 && s.y > -20 && s.x < c.clientWidth + 20 && s.y < c.clientHeight + 20; }

  private place(text: string, x: number, y: number, className: string, id: string | null): void {
    if (this.used >= MAX_LABELS) return;
    let l = this.pool[this.used];
    if (!l) {
      l = { node: el('button', { type: 'button', tabIndex: -1 }), text: '', id: null }; this.pool.push(l); this.root.append(l.node); const own = l;
      l.node.addEventListener('click', () => { if (own.id) this.app.select(own.id); }); l.node.addEventListener('dblclick', () => { if (own.id) this.app.select(own.id, { focus: true }); });
      l.node.addEventListener('contextmenu', (e) => { e.preventDefault(); this.app.events.emit('context', { x: e.clientX, y: e.clientY, id: own.id }); });
    }
    this.used++;
    if (l.text !== text) { l.node.textContent = text; l.text = text; }
    if (l.node.className !== className) l.node.className = className;
    l.id = id; l.node.hidden = false; l.node.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  }

  dispose(): void { this.off(); this.root.remove(); }
}
