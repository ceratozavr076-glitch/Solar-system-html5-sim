/** Приложение: связывает физику, время, рендер, камеру и интерфейс; ведёт цикл кадра. */
import { DAY_S, PHYSICS_BUDGET_MS } from '../constants';
import { CameraManager } from '../camera/CameraManager';
import { CAMERA_MODES, type CameraContext, type CameraMode } from '../camera/types';
import { PhysicsClient } from '../core/PhysicsClient';
import type { EpochName } from '../core/SystemFactory';
import { epochTime } from '../core/SystemFactory';
import { TimeController } from '../core/TimeController';
import { utcMsToTdb } from '../core/TimeScales';
import type { BodySpec, CollisionReport, Diagnostics, EngineEvent, Snapshot } from '../core/types';
import { CATALOG_BY_ID } from '../data/bodies';
import checkpointsUrl from '../data/catalogs/checkpoints.bin?url';
import { COMETS } from '../data/comets';
import { L, localized, setLanguage } from '../i18n';
import type { RenderBody } from '../rendering/frame';
import { SceneManager } from '../rendering/Scene';
import { AudioEngine } from './AudioEngine';
import { InputManager, type Action } from './Input';
import { SettingsStore, type OverlaySettings } from './Settings';
import { Emitter } from '../utils/emitter';
import { conjugate, dot, length, mulMatVec, normalize, rotateByQuat, scale, sub, toSpherical, transpose, type Vec3 } from '../utils/math';
import { createLogger, describeError } from '../utils/logger';

const log = createLogger('Приложение');

export type NoticeKind = 'info' | 'success' | 'warning' | 'error';
export interface AppEvents {
  select: string | null; bodies: undefined; mode: CameraMode; collision: CollisionReport; notice: { text: string; kind: NoticeKind }; tick: number; language: undefined; replay: boolean;
  context: { x: number; y: number; id: string | null }; action: Action; seek: { active: boolean; fraction: number; time: number }; uiVisible: boolean; download: { fraction: number; names: string[] };
}

/** Источник кадров вместо физики: воспроизведение записи или совместный просмотр. */
export interface FrameSource { next(dt: number): Snapshot | null }

const TICK_S = 0.1;
const PICK_RADIUS_PX = 14;
const IMPACT_SLOW_RATE = 120;

/** Имя тела на языке интерфейса. */
export function bodyName(spec: { id: string; name: string } | undefined | null): string {
  if (!spec) return '';
  const known = CATALOG_BY_ID.get(spec.id) ?? COMETS.find((c) => c.id === spec.id);
  return known ? localized(known.name) : spec.name;
}

export class App {
  readonly settings = new SettingsStore();
  readonly events = new Emitter<AppEvents>();
  readonly time = new TimeController(epochTime('start2019'));
  readonly camera = new CameraManager();
  readonly scene: SceneManager;
  readonly physics: PhysicsClient;
  readonly input: InputManager;
  readonly audio: AudioEngine;
  /** Тела, за которыми рисуется след независимо от общей настройки. */
  readonly trailed = new Set<string>();
  selectedId: string | null = 'earth';
  specs: BodySpec[] = [];
  revision = -1;
  pristine = true;
  diagnostics: Diagnostics | null = null;
  fps = 60;
  frameMs = 0;
  uiVisible = true;
  collisions: CollisionReport[] = [];
  private pending: Snapshot | null = null;
  private last: Snapshot | null = null;
  private source: FrameSource | null = null;
  private previousTime = NaN;
  private lastFrame = 0;
  private tickClock = 0;
  private fpsClock = 0;
  private fpsFrames = 0;
  private running = false;
  /** Подписчики на каждый кадр: запись сеанса, подписи, совместный просмотр. */
  readonly onFrame = new Set<(dt: number, snapshot: Snapshot) => void>();

  constructor(canvas: HTMLCanvasElement) {
    setLanguage(this.settings.language);
    this.scene = new SceneManager(canvas, this.settings);
    this.audio = new AudioEngine(this.settings.audio);
    this.physics = new PhysicsClient({
      onSnapshot: (snapshot, diagnostics) => { this.pending = snapshot; this.diagnostics = diagnostics; },
      onBodies: (specs, revision, pristine) => this.setBodies(specs, revision, pristine),
      onEvents: (events) => this.handleEvents(events),
      onProgress: (fraction, time) => this.events.emit('seek', { active: true, fraction, time }),
    });
    this.input = new InputManager(canvas, this.settings, {
      onClick: (x, y) => { const id = this.pick(x, y); if (id) this.select(id); },
      onDoubleClick: (x, y) => { const id = this.pick(x, y); if (id) this.select(id, { focus: true }); },
      onContext: (x, y) => this.events.emit('context', { x, y, id: this.pick(x, y) }),
    });
    this.input.onAction = (a) => this.perform(a);
    this.camera.onMode((mode) => this.events.emit('mode', mode));
    this.camera.cinematic.onNext = (id) => this.select(id);
    this.scene.textures.onProgress = (p) => this.events.emit('download', { fraction: p.active > 0 ? p.fraction : 1, names: p.names });
    let textureSize = this.settings.graphics.textureSize;
    this.settings.onChange((section) => {
      if (section === 'physics') this.physics.configure(this.settings.physics);
      if (section === 'audio') this.audio.apply(this.settings.audio);
      if (section === 'graphics' && textureSize !== this.settings.graphics.textureSize) { textureSize = this.settings.graphics.textureSize; this.scene.textures.clear(); }
      if (section === 'language') { setLanguage(this.settings.language); this.events.emit('language', undefined); }
    });
  }

  /** Запуск: каталоги и карты, поток физики, первый кадр. */
  async start(report: (fraction: number, label: string) => void): Promise<void> {
    await Promise.all([this.scene.load((f, label) => report(f * 0.9, label)), this.physics.start(checkpointsUrl, 'start2019', this.settings.physics)]);
    report(1, '');
    this.running = true;
    this.lastFrame = performance.now();
    this.scene.renderer.setAnimationLoop((now) => this.frame(now));
  }

  // ─── Тела и события ───────────────────────────────────────────────────────
  private setBodies(specs: BodySpec[], revision: number, pristine: boolean): void {
    this.specs = specs; this.revision = revision; this.pristine = pristine;
    if (this.source) return;
    this.scene.setBodies(specs);
    // Снимок со старым составом тел больше не подходит.
    if (this.pending && this.pending.states.length !== specs.length * 6) this.pending = null;
    if (this.selectedId && !specs.some((s) => s.id === this.selectedId)) this.select(specs.find((s) => s.id === 'earth')?.id ?? specs[0]?.id ?? null);
    this.events.emit('bodies', undefined);
  }

  private handleEvents(events: EngineEvent[]): void {
    for (const e of events) {
      if (e.type === 'warning') { log.warn(e.message); this.notify(e.message, 'warning'); }
      if (e.type !== 'collision') continue;
      const r = e.report;
      this.collisions = [...this.collisions.slice(-49), r];
      this.scene.impact(r);
      this.audio.impact(r.energy);
      this.events.emit('collision', r);
      // Удар по телу в кадре замедляет время, чтобы его можно было рассмотреть.
      const watched = this.selectedId === r.targetId || this.selectedId === r.impactorId;
      if (this.selectedId === r.impactorId) this.select(r.targetId);
      if (watched && this.time.rate > IMPACT_SLOW_RATE) this.time.setRate(IMPACT_SLOW_RATE);
    }
  }

  notify(text: string, kind: NoticeKind = 'info'): void { this.events.emit('notice', { text, kind }); }

  body(id: string | null): RenderBody | undefined { return this.scene.body(id); }
  get selected(): RenderBody | undefined { return this.body(this.selectedId); }

  select(id: string | null, options: { focus?: boolean } = {}): void {
    if (id === this.selectedId) { if (options.focus) this.camera.reset(); return; }
    this.selectedId = id;
    if (id) this.camera.retarget();
    if (options.focus && this.camera.mode !== 'orbit' && this.camera.mode !== 'follow') this.camera.setMode('orbit');
    this.scene.resetHistory();
    this.events.emit('select', id);
  }

  /** Порядок перебора: как в списке — звезда, планеты со спутниками, остальные тела. */
  ordered(): BodySpec[] {
    const rows: BodySpec[] = []; const children = new Map<string | null, BodySpec[]>();
    const known = new Set(this.specs.map((s) => s.id));
    for (const s of this.specs) { if (s.kind === 'fragment') continue; const p = s.parent && known.has(s.parent) ? s.parent : null; children.set(p, [...(children.get(p) ?? []), s]); }
    const visit = (id: string | null): void => { for (const s of children.get(id) ?? []) { rows.push(s); visit(s.id); } };
    visit(null);
    return rows;
  }

  step(direction: 1 | -1): void {
    const list = this.ordered();
    if (list.length === 0) return;
    const i = list.findIndex((s) => s.id === this.selectedId);
    this.select(list[(i + direction + list.length) % list.length].id);
  }

  // ─── Время ────────────────────────────────────────────────────────────────
  /** Переход к моменту времени (секунды TDB) с точным расчётом движения. */
  async seek(target: number): Promise<void> {
    if (this.source) return;
    this.events.emit('seek', { active: true, fraction: 0, time: this.time.time });
    const completed = await this.physics.seek(target);
    this.events.emit('seek', { active: false, fraction: 1, time: target });
    this.pending = null; this.previousTime = NaN;
    if (completed) this.time.jump(target);
    this.scene.orbits.clearTrails(); this.scene.resetHistory();
    // Снимок запрашивается сразу, даже если время стоит.
    this.physics.requestAdvance(completed ? target : this.time.time, PHYSICS_BUDGET_MS);
  }
  seekUtc(utcMs: number): Promise<void> { return this.seek(utcMsToTdb(utcMs)); }

  /** Возврат к исходной системе на выбранную эпоху. */
  resetTo(epoch: EpochName): void {
    this.source = null;
    this.physics.reset(epoch);
    this.pending = null; this.previousTime = NaN; this.collisions = [];
    this.time.jump(epochTime(epoch));
    this.scene.orbits.clearTrails(); this.scene.resetHistory();
    this.notify(epoch === 'j2000' ? L('Система возвращена к эпохе J2000.0', 'System reset to J2000.0') : L('Система возвращена к 15 июля 2019, 00:00 UTC', 'System reset to 15 July 2019, 00:00 UTC'), 'success');
  }

  syncToNow(): void {
    const now = Date.now();
    if (Math.abs(utcMsToTdb(now) - this.time.time) > 5) void this.seekUtc(now).then(() => this.time.setRealtime(true)); else this.time.setRealtime(true);
  }

  // ─── Воспроизведение ──────────────────────────────────────────────────────
  setSource(source: FrameSource | null, specs?: BodySpec[]): void {
    this.source = source;
    if (source && specs) { this.scene.setBodies(specs); if (!specs.some((s) => s.id === this.selectedId)) this.selectedId = specs[0]?.id ?? null; }
    else if (!source) { this.scene.setBodies(this.specs); this.previousTime = NaN; this.physics.requestAdvance(this.time.time, PHYSICS_BUDGET_MS); }
    this.scene.orbits.clearTrails(); this.scene.resetHistory();
    this.events.emit('replay', source !== null);
    this.events.emit('bodies', undefined);
  }
  get replaying(): boolean { return this.source !== null; }

  // ─── Команды ──────────────────────────────────────────────────────────────
  perform(action: Action): void {
    const flip = (key: keyof OverlaySettings): void => this.settings.update('overlays', { [key]: !this.settings.overlays[key] });
    if (action.startsWith('camera')) { this.camera.setMode(CAMERA_MODES[Number(action.slice(6)) - 1]); return; }
    switch (action) {
      case 'pause': this.time.togglePause(); break;
      case 'reverse': this.time.setDirection(this.time.direction === 1 ? -1 : 1); break;
      case 'faster': this.time.stepRate(1); break;
      case 'slower': this.time.stepRate(-1); break;
      case 'realtime': this.syncToNow(); break;
      case 'nextBody': this.step(1); break;
      case 'previousBody': this.step(-1); break;
      case 'focus': this.camera.setMode('orbit'); this.camera.reset(); break;
      case 'resetCamera': this.camera.reset(); break;
      case 'hideUi': this.uiVisible = !this.uiVisible; this.events.emit('uiVisible', this.uiVisible); break;
      case 'orbits': flip('orbits'); break;
      case 'labels': flip('labels'); break;
      case 'trails': flip('trails'); break;
      case 'grid': flip('grid'); break;
      case 'lagrange': flip('lagrange'); break;
      default: this.events.emit('action', action);
    }
  }

  // ─── Выбор мышью ──────────────────────────────────────────────────────────
  pick(clientX: number, clientY: number): string | null {
    const rect = this.scene.canvas.getBoundingClientRect(); const x = clientX - rect.left; const y = clientY - rect.top;
    let best: string | null = null; let bestDistance = Infinity;
    const ratio = this.scene.canvas.clientHeight / Math.max(this.scene.canvas.height, 1);
    for (const b of this.scene.all) {
      if (b.spec.kind === 'fragment') continue;
      const s = this.scene.screenPosition(b.position);
      if (!s?.ahead) continue;
      const reach = Math.max(b.pixels * ratio, PICK_RADIUS_PX);
      if (Math.hypot(s.x - x, s.y - y) > reach) continue;
      // Из нескольких тел под курсором выбирается ближайшее к камере, а точки — по близости к курсору.
      const score = b.pixels * ratio > PICK_RADIUS_PX ? b.distance : b.distance * (1 + Math.hypot(s.x - x, s.y - y) / PICK_RADIUS_PX);
      if (score < bestDistance) { bestDistance = score; best = b.id; }
    }
    return best;
  }

  /** Точка поверхности под курсором: долгота и широта, рад. */
  surfaceUnder(clientX: number, clientY: number, id: string): { lon: number; lat: number } | null {
    const b = this.body(id); const f = this.scene.frame;
    if (!b || !f || f.orthographic) return null;
    const rect = this.scene.canvas.getBoundingClientRect(); const tan = Math.tan(this.camera.pose.fov / 2); const aspect = rect.width / rect.height;
    const ray = normalize(rotateByQuat(this.camera.pose.orientation, { x: (((clientX - rect.left) / rect.width) * 2 - 1) * tan * aspect, y: (1 - ((clientY - rect.top) / rect.height) * 2) * tan, z: -1 }));
    // Пересечение с эллипсоидом в осях тела, приведённых к единичной сфере.
    const toBody = transpose(b.matrix); const squash = (v: Vec3): Vec3 => { const p = mulMatVec(toBody, v); return { x: p.x / b.axes[0], y: p.y / b.axes[1], z: p.z / b.axes[2] }; };
    const o = squash(scale(b.relative, -1)); const d = squash(ray);
    const A = dot(d, d); const B = dot(o, d); const C = dot(o, o) - 1; const disc = B * B - A * C;
    if (disc < 0) return null;
    const t = (-B - Math.sqrt(disc)) / A;
    if (t < 0) return null;
    const { lon, lat } = toSpherical({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });
    return { lon, lat };
  }

  // ─── Кадр ─────────────────────────────────────────────────────────────────
  private frame(now: number): void {
    if (!this.running) return;
    const started = performance.now();
    const elapsed = (now - this.lastFrame) / 1000; this.lastFrame = now;
    const dt = Math.min(Math.max(elapsed, 0), 0.1);
    try { this.advance(dt); } catch (error) { log.error('Сбой кадра', describeError(error)); }
    this.frameMs = performance.now() - started;
    this.countFps(elapsed);
  }

  private advance(dt: number): void {
    const snapshot = this.source ? this.source.next(dt) : this.pending;
    if (!this.source) this.pending = null;
    if (snapshot) { this.scene.applySnapshot(snapshot); this.last = snapshot; this.time.commit(snapshot.time, dt); }
    const current = this.last;
    if (current) this.draw(current, dt);
    if (!this.source && !this.physics.isSeeking) this.physics.requestAdvance(this.time.target(dt), PHYSICS_BUDGET_MS);
    this.tickClock += dt;
    if (this.tickClock >= TICK_S) { this.events.emit('tick', this.tickClock); this.tickClock = 0; }
  }

  private draw(current: Snapshot, dt: number): void {
    const target = this.selected ?? this.scene.all[0];
    if (!target) return;
    const simDt = Number.isFinite(this.previousTime) ? current.time - this.previousTime : 0; this.previousTime = current.time;
    const context: CameraContext = {
      bodies: this.scene.all, body: (id) => this.scene.body(id), target, time: current.time, dt, simDt: Math.abs(simDt) > 40 * DAY_S ? 0 : simDt, aspect: this.scene.canvas.clientWidth / Math.max(1, this.scene.canvas.clientHeight), input: this.input.poll(dt), terrain: (b, d) => this.scene.terrainAt(b, d),
    };
    const pose = this.camera.update(context);
    this.scene.observer = this.camera.mode === 'surface' && !this.camera.inTransition ? { id: target.id, lon: this.camera.surface.lon, lat: this.camera.surface.lat } : null;
    this.scene.render(pose, current.time, dt, simDt, this.selectedId, this.trailed);
    for (const f of this.onFrame) f(dt, current);
  }

  private countFps(elapsed: number): void {
    this.fpsClock += elapsed; this.fpsFrames++;
    if (this.fpsClock < 0.5) return;
    this.fps = this.fpsFrames / this.fpsClock; this.fpsClock = 0; this.fpsFrames = 0;
    if (document.visibilityState === 'visible') this.scene.adaptResolution(this.fps);
  }

  /** Последний показанный снимок. */
  get snapshot(): Snapshot | null { return this.last; }
  /** Направление камеры в осях эклиптики. */
  get viewDirection(): Vec3 { return rotateByQuat(this.camera.pose.orientation, { x: 0, y: 0, z: -1 }); }
  toCameraSpace(v: Vec3): Vec3 { return rotateByQuat(conjugate(this.camera.pose.orientation), v); }

  /** Расстояние между центрами двух тел, км. */
  distanceBetween(a: string, b: string): number { const p = this.body(a); const q = this.body(b); return p && q ? length(sub(p.position, q.position)) : NaN; }

  /** Наблюдатель на поверхности в указанной точке. */
  landAt(id: string, lon: number, lat: number): void {
    this.select(id);
    this.camera.surface.place(id, lon, lat);
    if (this.camera.mode === 'surface') this.camera.reset(); else this.camera.setMode('surface');
  }

  dispose(): void {
    this.running = false;
    this.scene.renderer.setAnimationLoop(null);
    this.input.dispose(); this.physics.dispose(); this.audio.dispose(); this.scene.dispose(); this.events.clear();
  }
}
