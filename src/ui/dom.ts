/** Построение интерфейса: создание элементов, значки, поля ввода, плавающие окна. */
import { L } from '../i18n';

type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & { class?: string; style?: string; data?: Record<string, string>; aria?: Record<string, string> };

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: className, style, data, aria, ...rest } = props;
  if (className) node.className = className;
  if (style) node.style.cssText = style;
  for (const [k, v] of Object.entries(data ?? {})) node.dataset[k] = v;
  for (const [k, v] of Object.entries(aria ?? {})) node.setAttribute(`aria-${k}`, v);
  Object.assign(node, rest);
  for (const c of children) if (c) node.append(c);
  return node;
}

const PATHS = {
  play: '<path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none"/>', pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/>',
  reverse: '<path d="M17 5L5 12l12 7z" fill="currentColor" stroke="none"/>', faster: '<path d="M4 6l8 6-8 6zM12 6l8 6-8 6z" fill="currentColor" stroke="none"/>', slower: '<path d="M20 6l-8 6 8 6zM12 6l-8 6 8 6z" fill="currentColor" stroke="none"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', calendar: '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>', reset: '<path d="M5 12a7 7 0 1 0 2.2-5.1L5 9"/><path d="M5 4.5V9h4.5"/>',
  camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>', record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>', stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M18 6l-2.1 2.1M8.1 15.9L6 18"/>', help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.6c-.7.3-1 .8-1 1.6M12 16.6v.1"/>',
  tools: '<path d="M14.5 6.5a4 4 0 0 0 5 5L11 20a2.5 2.5 0 0 1-3.5-3.5L16 8"/><path d="M14.5 6.5L17 4a4 4 0 0 0-2.5 2.5z"/>', lesson: '<path d="M3.5 6.5C7 5 10 5.5 12 7c2-1.5 5-2 8.5-.5v12C17 17 14 17.5 12 19c-2-1.5-5-2-8.5-.5z"/><path d="M12 7v12"/>', scenario: '<path d="M12 3.5l2.3 5.2 5.7.6-4.3 3.8 1.3 5.6-5-3-5 3 1.3-5.6L4 9.3l5.7-.6z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>', search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="M15 15l5 5"/>', chevron: '<path d="M8 10l4 4 4-4"/>', focus: '<circle cx="12" cy="12" r="3"/><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', trash: '<path d="M5 7h14M9.5 7V4.5h5V7M7 7l1 13h8l1-13"/>',
  add: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c4 4.8 4 12.2 0 17-4-4.8-4-12.2 0-17z"/>', orbit: '<circle cx="12" cy="12" r="3.2"/><ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-34 12 12)"/><circle cx="19" cy="6.5" r="1.3" fill="currentColor" stroke="none"/>', fullscreen: '<path d="M9 4H4v5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>', sound: '<path d="M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12"/>', impact: '<circle cx="9.5" cy="14.5" r="5.5"/><path d="M20 4l-6 6M20 9V4h-5"/>', transfer: '<circle cx="12" cy="12" r="2"/><path d="M4 12a8 8 0 0 1 16 0"/><path d="M4 12c0 6 11 8 16 0" stroke-dasharray="2.5 2.5"/>', ruler: '<path d="M4 16L16 4l4 4L8 20z"/><path d="M8 12l2 2M11 9l2 2M14 6l2 2"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>', upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14"/>', share: '<circle cx="6.5" cy="12" r="2.5"/><circle cx="17" cy="6.5" r="2.5"/><circle cx="17" cy="17.5" r="2.5"/><path d="M8.8 10.9l6-3.2M8.8 13.1l6 3.2"/>', eye: '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.7"/>',
  layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 13L12 17.5 20.5 13"/>', list: '<path d="M8 6.5h12M8 12h12M8 17.5h12M4 6.5h.1M4 12h.1M4 17.5h.1"/>', info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.1"/>', vr: '<path d="M3.5 8h17v9h-5.5l-1.7-2.5h-2.6L9 17H3.5z"/><circle cx="8" cy="12.2" r="1.5"/><circle cx="16" cy="12.2" r="1.5"/>',
} as const;
export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return template.content.firstElementChild as SVGSVGElement;
}

export function button(label: string, onClick: () => void, options: { icon?: IconName; title?: string; class?: string; iconOnly?: boolean } = {}): HTMLButtonElement {
  const title = options.title ?? (options.iconOnly ? label : '');
  return el('button', { type: 'button', class: `btn ${options.class ?? ''} ${options.iconOnly ? 'btn-icon' : ''}`.trim(), title, onclick: onClick, aria: { label: options.iconOnly ? label : title || label } },
    options.icon ? icon(options.icon) : null, options.iconOnly ? null : el('span', {}, label));
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void, hint = ''): HTMLLabelElement {
  const input = el('input', { type: 'checkbox', checked: value, onchange: () => onChange(input.checked) });
  return el('label', { class: 'field toggle', title: hint }, el('span', {}, label), input);
}

export function select<T extends string>(label: string, options: readonly (readonly [T, string])[], value: T, onChange: (v: T) => void): HTMLLabelElement {
  const node = el('select', { onchange: () => onChange(node.value as T) }, ...options.map(([v, text]) => el('option', { value: v, selected: v === value }, text)));
  return el('label', { class: 'field' }, el('span', {}, label), node);
}

export interface NumberField { root: HTMLLabelElement; get(): number; set(v: number): void }
/** Числовое поле: принимает запятую и экспоненциальную запись. */
export function numberField(label: string, value: number, onChange: (v: number) => void = () => undefined, options: { min?: number; max?: number; unit?: string; digits?: number } = {}): NumberField {
  const show = (v: number): string => (Number.isFinite(v) ? String(Number(v.toPrecision(options.digits ?? 7))) : '');
  const input = el('input', { type: 'text', inputMode: 'decimal', value: show(value) });
  const read = (): number => {
    const v = Number(input.value.trim().replace(',', '.').replace(/\s/g, ''));
    return Number.isFinite(v) ? Math.min(options.max ?? Infinity, Math.max(options.min ?? -Infinity, v)) : NaN;
  };
  input.addEventListener('change', () => { const v = read(); input.classList.toggle('invalid', !Number.isFinite(v)); if (Number.isFinite(v)) { input.value = show(v); onChange(v); } });
  return { root: el('label', { class: 'field' }, el('span', {}, label), el('span', { class: 'with-unit' }, input, options.unit ? el('em', {}, options.unit) : null)), get: read, set: (v) => { input.value = show(v); input.classList.remove('invalid'); } };
}

export function slider(label: string, value: number, range: { min: number; max: number; step?: number }, format: (v: number) => string, onInput: (v: number) => void): HTMLLabelElement {
  const output = el('output', {}, format(value));
  const input = el('input', { type: 'range', min: String(range.min), max: String(range.max), step: String(range.step ?? 0.01), value: String(value), oninput: () => { const v = Number(input.value); output.textContent = format(v); onInput(v); } });
  return el('label', { class: 'field slider' }, el('span', {}, label), input, output);
}

export function textField(label: string, value: string, onChange: (v: string) => void = () => undefined): { root: HTMLLabelElement; input: HTMLInputElement } {
  const input = el('input', { type: 'text', value, onchange: () => onChange(input.value) });
  return { root: el('label', { class: 'field' }, el('span', {}, label), input), input };
}

export const section = (title: string, ...children: Child[]): HTMLElement => el('section', { class: 'section' }, el('h3', {}, title), ...children);

/** Таблица «название — значение» с обновлением значений без перестройки. */
export class Facts {
  readonly root = el('dl', { class: 'facts' });
  private readonly rows = new Map<string, { row: HTMLElement; value: HTMLElement }>();
  set(name: string, value: string | null, hint = ''): void {
    let row = this.rows.get(name);
    if (value === null) { if (row) { row.row.remove(); this.rows.delete(name); } return; }
    if (!row) {
      const dd = el('dd'); const wrapper = el('div', { title: hint }, el('dt', {}, name), dd);
      row = { row: wrapper, value: dd }; this.rows.set(name, row); this.root.append(wrapper);
    }
    if (row.value.textContent !== value) row.value.textContent = value;
  }
  clear(): void { this.rows.clear(); this.root.replaceChildren(); }
}

export function tabs(items: readonly (readonly [id: string, label: string, content: HTMLElement])[], onSelect: (id: string) => void = () => undefined): HTMLElement {
  const buttons = items.map(([id, label]) => el('button', { type: 'button', class: 'tab', role: 'tab', onclick: () => show(id) }, label));
  const body = el('div', { class: 'tab-body' });
  const show = (id: string): void => {
    items.forEach(([key, , content], k) => { const on = key === id; buttons[k].classList.toggle('active', on); buttons[k].setAttribute('aria-selected', String(on)); if (on) body.replaceChildren(content); });
    onSelect(id);
  };
  show(items[0][0]);
  return el('div', { class: 'tabs' }, el('div', { class: 'tab-row', role: 'tablist' }, ...buttons), body);
}

/** Плавающее окно инструмента: перетаскивается за заголовок, закрывается клавишей Esc. */
export class FloatingWindow {
  readonly root: HTMLElement;
  readonly body = el('div', { class: 'window-body' });
  onClose: () => void = () => undefined;
  private readonly previous: HTMLElement | null;

  constructor(host: HTMLElement, title: string, options: { width?: number; class?: string } = {}) {
    this.previous = document.activeElement as HTMLElement | null;
    const head = el('header', { class: 'window-head' }, el('h2', {}, title), button(L('Закрыть', 'Close'), () => this.close(), { icon: 'close', iconOnly: true }));
    this.root = el('div', { class: `window ${options.class ?? ''}`, role: 'dialog', style: options.width ? `width:${options.width}px` : '', aria: { label: title, modal: 'true' } }, head, this.body);
    host.append(this.root);
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button') || window.matchMedia('(max-width: 700px)').matches) return;
      const r = this.root.getBoundingClientRect(); const dx = e.clientX - r.left; const dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId);
      const move = (m: PointerEvent): void => {
        this.root.style.left = `${Math.min(innerWidth - 80, Math.max(-r.width + 120, m.clientX - dx))}px`; this.root.style.top = `${Math.min(innerHeight - 40, Math.max(0, m.clientY - dy))}px`; this.root.style.right = 'auto'; this.root.style.transform = 'none';
      };
      const up = (): void => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); };
      head.addEventListener('pointermove', move); head.addEventListener('pointerup', up);
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.close(); }
      if (e.key !== 'Tab') return;
      const items = [...this.root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')].filter((n) => n.getClientRects().length > 0);
      if (!items.length) return;
      if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === items[items.length - 1]) { e.preventDefault(); items[0].focus(); }
    });
    queueMicrotask(() => { if (this.root.isConnected) head.querySelector('button')?.focus(); });
  }

  close(): void { this.root.remove(); this.onClose(); if (this.previous?.isConnected) this.previous.focus(); }
}

/** Сохранение данных в файл. */
export function download(data: Blob | string, name: string, type = 'application/json'): void {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = el('a', { href: url, download: name }); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept, onchange: () => resolve(input.files?.[0] ?? null) });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
