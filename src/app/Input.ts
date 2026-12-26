/** Ввод: мышь, сенсорный экран, клавиатура с переназначением, геймпад. */
import type { CameraInput } from '../camera/types';
import type { SettingsStore } from './Settings';

export type Action =
  | 'pause' | 'reverse' | 'faster' | 'slower' | 'realtime' | 'nextBody' | 'previousBody' | 'focus' | 'resetCamera' | 'hideUi' | 'screenshot' | 'record' | 'orbits' | 'labels' | 'trails' | 'grid' | 'lagrange' | 'help' | 'settings' | 'search'
  | 'forward' | 'back' | 'left' | 'right' | 'up' | 'down' | 'rollLeft' | 'rollRight'
  | 'camera1' | 'camera2' | 'camera3' | 'camera4' | 'camera5' | 'camera6' | 'camera7' | 'camera8' | 'camera9' | 'camera10' | 'camera11' | 'camera12' | 'camera13' | 'camera14';

/** Клавиши по умолчанию: код KeyboardEvent.code, модификаторы — префиксом. */
export const DEFAULT_BINDINGS: Readonly<Record<Action, string>> = {
  pause: 'Space', reverse: 'KeyB', faster: 'Equal', slower: 'Minus', realtime: 'KeyN', nextBody: 'Tab', previousBody: 'Shift+Tab', focus: 'KeyF', resetCamera: 'KeyR', hideUi: 'KeyH', screenshot: 'F12', record: 'KeyV',
  orbits: 'KeyO', labels: 'KeyL', trails: 'KeyT', grid: 'KeyG', lagrange: 'KeyP', help: 'F1', settings: 'KeyM', search: 'Slash',
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', up: 'KeyE', down: 'KeyQ', rollLeft: 'KeyZ', rollRight: 'KeyX',
  camera1: 'Digit1', camera2: 'Digit2', camera3: 'Digit3', camera4: 'Digit4', camera5: 'Digit5', camera6: 'Digit6', camera7: 'Digit7', camera8: 'Digit8', camera9: 'Digit9', camera10: 'Digit0',
  camera11: 'Shift+Digit1', camera12: 'Shift+Digit2', camera13: 'Shift+Digit3', camera14: 'Shift+Digit4',
};
const HELD: readonly Action[] = ['forward', 'back', 'left', 'right', 'up', 'down', 'rollLeft', 'rollRight'];
const ALIASES: Readonly<Record<string, string>> = { NumpadAdd: 'Equal', NumpadSubtract: 'Minus' };

const DRAG_THRESHOLD_PX = 4;
const ROTATE_PER_PIXEL = 0.0042;
const DOUBLE_CLICK_MS = 320;
const BOOST = 6;
const PRECISE = 0.15;
const PAD_DEADZONE = 0.14;
const PAD_LOOK = 1.8;

export interface PointerTarget { onClick(x: number, y: number): void; onDoubleClick(x: number, y: number): void; onContext(x: number, y: number): void }

/** Подпись клавиши для справки и настроек. */
export function keyLabel(code: string): string {
  return code.split('+').map((p) => p.replace(/^Key|^Digit/, '').replace('Equal', '+').replace('Minus', '−').replace('Slash', '/').replace('Space', '␣').replace('Tab', 'Tab ⇥').replace('Shift', '⇧')).join(' ');
}

export class InputManager {
  private readonly held = new Set<string>();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag = { x: 0, y: 0 };
  private wheel = 0;
  private travelled = 0;
  private pinch = 0;
  private lastClick = { time: 0, x: 0, y: 0 };
  private readonly padPressed = new Set<number>();
  private readonly cleanups: (() => void)[] = [];
  /** Перехват следующей клавиши для переназначения. */
  private capture: ((code: string) => void) | null = null;
  onAction: (action: Action) => void = () => undefined;

  constructor(private readonly canvas: HTMLElement, private readonly settings: SettingsStore, private readonly target: PointerTarget) {
    const on = <K extends keyof WindowEventMap>(node: Window | HTMLElement, type: K, handler: (e: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      node.addEventListener(type, handler as EventListener, options); this.cleanups.push(() => node.removeEventListener(type, handler as EventListener));
    };
    on(window, 'keydown', (e) => this.keyDown(e)); on(window, 'keyup', (e) => this.held.delete(e.code)); on(window, 'blur', () => this.held.clear());
    on(canvas, 'pointerdown', (e) => this.pointerDown(e)); on(canvas, 'pointermove', (e) => this.pointerMove(e)); on(canvas, 'pointerup', (e) => this.pointerUp(e)); on(canvas, 'pointercancel', (e) => this.pointers.delete(e.pointerId));
    on(canvas, 'wheel', (e) => { e.preventDefault(); this.wheel += e.deltaY * (e.deltaMode === 1 ? 33 : 1); }, { passive: false });
    on(canvas, 'contextmenu', (e) => { e.preventDefault(); if (this.travelled < DRAG_THRESHOLD_PX * 2) this.target.onContext(e.clientX, e.clientY); });
  }

  binding(action: Action): string { return this.settings.controls.bindings[action] ?? DEFAULT_BINDINGS[action]; }
  captureKey(callback: (code: string) => void): void { this.capture = callback; }

  /** Ввод камеры за кадр; накопленные перемещения мыши сбрасываются. */
  poll(dt: number): CameraInput {
    const c = this.settings.controls; const k = ROTATE_PER_PIXEL * c.sensitivity;
    const axis = (plus: Action, minus: Action): number => (this.isHeld(plus) ? 1 : 0) - (this.isHeld(minus) ? 1 : 0);
    const input: CameraInput = {
      dragX: this.drag.x * k, dragY: this.drag.y * k * (c.invertY ? -1 : 1), wheel: this.wheel, moveX: axis('right', 'left'), moveY: axis('up', 'down'), moveZ: axis('forward', 'back'), roll: axis('rollLeft', 'rollRight'),
      boost: this.held.has('ShiftLeft') || this.held.has('ShiftRight') ? BOOST : this.held.has('ControlLeft') ? PRECISE : 1,
    };
    this.drag = { x: 0, y: 0 }; this.wheel = 0;
    if (c.gamepad) this.pollGamepad(input, dt);
    return input;
  }

  private isHeld(action: Action): boolean { const parts = this.binding(action).split('+'); return this.held.has(parts[parts.length - 1]); }

  private pollGamepad(input: CameraInput, dt: number): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (!pad) return;
    const dead = (v: number | undefined): number => (Math.abs(v ?? 0) < PAD_DEADZONE ? 0 : (v ?? 0));
    input.moveX += dead(pad.axes[0]); input.moveZ -= dead(pad.axes[1]);
    input.dragX -= dead(pad.axes[2]) * dt * PAD_LOOK * -1; input.dragY += dead(pad.axes[3]) * dt * PAD_LOOK;
    input.moveY += (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
    input.roll += (pad.buttons[4]?.pressed ? 1 : 0) - (pad.buttons[5]?.pressed ? 1 : 0);
    if (pad.buttons[10]?.pressed) input.boost = BOOST;
    // A — пауза, B — сброс камеры, X — фокус, крестовина — тела и скорость времени.
    const map: Readonly<Record<number, Action>> = { 0: 'pause', 1: 'resetCamera', 2: 'focus', 3: 'hideUi', 12: 'faster', 13: 'slower', 14: 'previousBody', 15: 'nextBody', 8: 'screenshot' };
    for (const [index, action] of Object.entries(map)) {
      const i = Number(index); const down = pad.buttons[i]?.pressed ?? false;
      if (down && !this.padPressed.has(i)) this.onAction(action);
      if (down) this.padPressed.add(i); else this.padPressed.delete(i);
    }
  }

  private keyDown(e: KeyboardEvent): void {
    const base = ALIASES[e.code] ?? e.code;
    const code = `${e.shiftKey && !/^Shift/.test(base) ? 'Shift+' : ''}${base}`;
    if (this.capture) { if (/^(Shift|Control|Alt|Meta)/.test(base)) return; e.preventDefault(); const done = this.capture; this.capture = null; done(base === 'Escape' ? '' : code); return; }
    const node = e.target as HTMLElement;
    // В полях ввода работают обычные клавиши редактирования.
    if (node.closest('input, textarea, select, [contenteditable]') && base !== 'F12' && !((node as HTMLInputElement).type === 'range' && base === 'Space')) return;
    if (node.closest('button, [role="option"]') && (base === 'Space' || base === 'Enter' || base === 'Tab')) return;
    if (e.ctrlKey && !/^Control/.test(base)) return;
    this.held.add(base);
    const find = (wanted: string): Action | undefined => (Object.keys(DEFAULT_BINDINGS) as Action[]).find((a) => !HELD.includes(a) && this.binding(a) === wanted);
    const action = find(code) ?? (e.shiftKey && ['Equal'].includes(base) ? find(base) : undefined);
    if (action) { e.preventDefault(); if (!e.repeat || action === 'faster' || action === 'slower') this.onAction(action); } else if (base === 'Space') e.preventDefault();
  }

  private pointerDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) this.travelled = 0;
    if (this.pointers.size === 2) this.pinch = this.spread();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private spread(): number { const [a, b] = [...this.pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); }

  private pointerMove(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x; const dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    this.travelled += Math.abs(dx) + Math.abs(dy);
    if (this.pointers.size === 2) { const s = this.spread(); this.wheel += (this.pinch - s) * 4; this.pinch = s; return; }
    if (this.travelled < DRAG_THRESHOLD_PX || (e.buttons & 1) === 0) return;
    this.drag.x += dx; this.drag.y += dy;
  }

  private pointerUp(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.travelled >= DRAG_THRESHOLD_PX || e.button !== 0) return;
    const now = performance.now();
    if (now - this.lastClick.time < DOUBLE_CLICK_MS && Math.hypot(e.clientX - this.lastClick.x, e.clientY - this.lastClick.y) < 12) { this.target.onDoubleClick(e.clientX, e.clientY); this.lastClick.time = 0; return; }
    this.lastClick = { time: now, x: e.clientX, y: e.clientY };
    this.target.onClick(e.clientX, e.clientY);
  }

  dispose(): void { for (const c of this.cleanups) c(); }
}
