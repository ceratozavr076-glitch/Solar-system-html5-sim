/** Список тел: дерево системы, поиск и отбор по типам. */
import { bodyName, type App } from '../app/App';
import type { BodyKind, BodySpec } from '../core/types';
import { CATALOG_BY_ID } from '../data/bodies';
import { L } from '../i18n';
import { button, el, icon } from './dom';

type Filter = 'all' | 'planet' | 'moon' | 'dwarf' | 'small' | 'custom';
const FILTERS: readonly (readonly [Filter, string, string, (s: BodySpec) => boolean])[] = [
  ['all', 'Все', 'All', () => true], ['planet', 'Планеты', 'Planets', (s) => s.kind === 'planet' || s.kind === 'star'], ['moon', 'Спутники', 'Moons', (s) => s.kind === 'moon'],
  ['dwarf', 'Карликовые', 'Dwarfs', (s) => s.kind === 'dwarf'], ['small', 'Малые тела', 'Small bodies', (s) => s.kind === 'asteroid' || s.kind === 'comet'], ['custom', 'Мои', 'Mine', (s) => s.custom === true],
];
const KIND_NAMES: Readonly<Record<BodyKind, readonly [string, string]>> = {
  star: ['звезда', 'star'], planet: ['планета', 'planet'], dwarf: ['карликовая планета', 'dwarf planet'], moon: ['спутник', 'moon'], asteroid: ['астероид', 'asteroid'], comet: ['комета', 'comet'], spacecraft: ['аппарат', 'spacecraft'], fragment: ['осколок', 'fragment'],
};
export const kindName = (kind: BodyKind): string => L(...KIND_NAMES[kind]);

/** Кружок с объёмом в цвет тела. */
export const swatch = (spec: BodySpec): HTMLElement => el('i', { class: `swatch ${spec.kind}`, style: `--c:${spec.color ?? '#9aa4b0'}`, aria: { hidden: 'true' } });

export class BodyList {
  readonly root: HTMLElement;
  private readonly list = el('div', { class: 'list', role: 'listbox', aria: { label: L('Тела', 'Bodies') } });
  private readonly search = el('input', { type: 'search', placeholder: L('Поиск', 'Search'), aria: { label: L('Поиск тела', 'Find a body') } });
  private filter: Filter = 'all';
  private readonly collapsed = new Set<string>();
  private readonly rows = new Map<string, HTMLElement>();
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App) {
    const chips = el('div', { class: 'chips' }, ...FILTERS.map(([id, ru, en]) => el('button', { type: 'button', class: id === this.filter ? 'chip active' : 'chip', data: { id }, onclick: (e) => {
      this.filter = id; for (const c of chips.children) c.classList.toggle('active', c === e.currentTarget); this.build();
    } }, L(ru, en))));
    this.search.addEventListener('input', () => this.build());
    this.search.addEventListener('keydown', (e) => {
      const first = this.list.querySelector<HTMLElement>('[data-id]');
      if (e.key === 'Enter' && first?.dataset.id) { app.select(first.dataset.id); this.search.blur(); }
      if (e.key === 'Escape') { this.search.value = ''; this.build(); this.search.blur(); }
    });
    this.root = el('aside', { class: 'bodies panel', aria: { label: L('Список тел', 'Body list') } }, el('label', { class: 'search' }, icon('search'), this.search), chips, this.list);
    this.cleanups.push(app.events.on('bodies', () => this.build()), app.events.on('select', () => this.mark()));
    this.build();
  }

  focusSearch(): void { this.search.focus(); this.search.select(); }

  private build(): void {
    const query = this.search.value.trim().toLowerCase(); const accept = FILTERS.find(([id]) => id === this.filter)![3];
    const flat = query !== '' || this.filter !== 'all';
    const children = new Map<string, number>();
    for (const s of this.app.specs) if (s.parent && s.kind !== 'fragment') children.set(s.parent, (children.get(s.parent) ?? 0) + 1);
    this.rows.clear();
    const items: HTMLElement[] = [];
    for (const s of this.app.ordered()) {
      const name = bodyName(s); const other = CATALOG_BY_ID.get(s.id)?.name;
      if (!accept(s) || (query && !name.toLowerCase().includes(query) && !(other && `${other.ru} ${other.en}`.toLowerCase().includes(query)))) continue;
      if (!flat && s.parent && this.collapsed.has(s.parent)) continue;
      const depth = flat ? 0 : s.kind === 'star' ? 0 : s.kind === 'moon' ? 2 : 1;
      const count = !flat && s.kind !== 'star' ? (children.get(s.id) ?? 0) : 0;
      const row = el('div', { class: `body-row depth-${depth}`, role: 'option', tabIndex: 0, data: { id: s.id }, onclick: () => this.app.select(s.id), ondblclick: () => this.app.select(s.id, { focus: true }), onkeydown: (e) => { if (e.key === 'Enter') this.app.select(s.id); } },
        swatch(s), el('span', { class: 'name' }, name), el('small', {}, s.kind === 'moon' || s.kind === 'planet' ? '' : kindName(s.kind)),
        count > 0 ? button(this.collapsed.has(s.id) ? L('Показать спутники', 'Show moons') : L('Скрыть спутники', 'Hide moons'), () => { if (!this.collapsed.delete(s.id)) this.collapsed.add(s.id); this.build(); }, { icon: 'chevron', iconOnly: true, class: this.collapsed.has(s.id) ? 'fold closed' : 'fold' }) : null);
      row.querySelector('.fold')?.addEventListener('click', (e) => e.stopPropagation());
      this.rows.set(s.id, row); items.push(row);
    }
    const debris = this.app.specs.reduce((n, s) => n + (s.kind === 'fragment' ? 1 : 0), 0);
    if (debris > 0 && !query) items.push(el('div', { class: 'debris' }, `${L('Осколков в полёте', 'Fragments in flight')}: ${debris}`));
    if (items.length === 0) items.push(el('div', { class: 'empty' }, this.filter === 'custom' ? L('Здесь появятся тела, созданные в редакторе', 'Bodies you create in the editor will appear here') : L('Ничего не найдено', 'Nothing found')));
    this.list.replaceChildren(...items);
    this.mark();
  }

  private mark(): void {
    for (const [id, row] of this.rows) { const on = id === this.app.selectedId; row.classList.toggle('selected', on); row.setAttribute('aria-selected', String(on)); if (on) row.scrollIntoView({ block: 'nearest' }); }
  }

  dispose(): void { for (const c of this.cleanups) c(); this.root.remove(); }
}
