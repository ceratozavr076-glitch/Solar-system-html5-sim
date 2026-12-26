/** Управление камерой: 14 режимов, плавные переходы между ними и между телами. */
import { CAMERA_TRANSITION_S, DEFAULT_FOV_DEG, DEG } from '../constants';
import type { CameraPose } from '../rendering/Scene';
import type { RenderBody } from '../rendering/frame';
import { add, clamp, easeInOut, length, lerp, lookRotation, normalize, scale, slerpDirection, slerpQuat, sub, type Quat, type Vec3 } from '../utils/math';
import { CinematicController } from './CinematicCamera';
import {
  ChaseController, CockpitController, FollowController, FreeController, LockController, LookController, OrbitalController, OrbitController, OverviewController, PolarController, SurfaceController, TopController,
} from './controllers';
import type { CameraContext, CameraController, CameraMode } from './types';

interface Transition { from: CameraPose; offset: Vec3; elapsed: number; duration: number }

const MAX_TRANSITION_S = 3.4;

export class CameraManager {
  readonly surface = new SurfaceController();
  readonly cockpit = new CockpitController();
  readonly cinematic = new CinematicController();
  readonly replay = new CinematicController();
  private readonly controllers: Readonly<Record<CameraMode, CameraController>> = {
    free: new FreeController(), orbit: new OrbitController(), follow: new FollowController(), chase: new ChaseController(), cockpit: this.cockpit, top: new TopController(), polar: new PolarController(),
    cinematic: this.cinematic, lock: new LockController(), orbital: new OrbitalController(), surface: this.surface, look: new LookController(), replay: this.replay, overview: new OverviewController(),
  };
  mode: CameraMode = 'orbit';
  pose: CameraPose = { position: { x: 0, y: 0, z: 1e9 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, fov: DEFAULT_FOV_DEG * DEG, orthoHeight: null };
  private transition: Transition | null = null;
  private initialized = false;
  private pending: { kind: 'mode'; mode: CameraMode } | { kind: 'target' } | { kind: 'reset' } | null = { kind: 'reset' };
  private listeners = new Set<(mode: CameraMode) => void>();

  onMode(listener: (mode: CameraMode) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  setMode(mode: CameraMode): void {
    if (mode === this.mode) return;
    this.pending = { kind: 'mode', mode };
    this.mode = mode;
    for (const l of this.listeners) l(mode);
  }
  /** Выбрано другое тело. */
  retarget(): void { this.pending = this.pending ?? { kind: 'target' }; }
  /** Возврат к исходному ракурсу режима. */
  reset(): void { this.pending = { kind: 'reset' }; }
  get inTransition(): boolean { return this.transition !== null; }

  update(ctx: CameraContext): CameraPose {
    const controller = this.controllers[this.mode];
    if (this.pending) {
      const from = perspectiveEquivalent(this.pose);
      if (this.pending.kind === 'mode') controller.enter(ctx, from);
      else if (this.pending.kind === 'target') (controller.retarget ? controller.retarget(ctx, from) : controller.enter(ctx, from));
      else if (controller.reset) controller.reset(ctx); else controller.enter(ctx, from);
      this.pending = null;
      if (!this.initialized) { this.initialized = true; this.pose = controller.update(ctx); return this.pose; }
      this.begin(ctx, from);
    }
    const live = controller.update(ctx);
    const t = this.transition;
    if (!t) { this.pose = live; return live; }
    t.elapsed += ctx.dt;
    if (t.elapsed >= t.duration) { this.transition = null; this.pose = live; return live; }
    this.pose = blend(t, perspectiveEquivalent(live), ctx.target, t.elapsed / t.duration);
    return this.pose;
  }

  private begin(ctx: CameraContext, from: CameraPose): void {
    const offset = sub(from.position, ctx.target.position);
    // Дальние перелёты длятся дольше, но не более нескольких секунд.
    const decades = Math.abs(Math.log10(Math.max(length(offset), 1) / ctx.target.spec.radius));
    this.transition = { from, offset, elapsed: 0, duration: clamp(CAMERA_TRANSITION_S * (0.6 + decades * 0.18), CAMERA_TRANSITION_S * 0.7, MAX_TRANSITION_S) };
  }

  /** Немедленная установка позы (загрузка сеанса, совместный просмотр). */
  jump(pose: CameraPose): void { this.pose = pose; this.transition = null; this.initialized = true; this.pending = { kind: 'mode', mode: this.mode }; }
}

/** Ортографический кадр заменяется перспективным с тем же масштабом в плоскости цели. */
function perspectiveEquivalent(pose: CameraPose): CameraPose {
  if (pose.orthoHeight === null) return pose;
  const height = pose.orthoHeight / Math.tan(pose.fov / 2);
  return { position: add(pose.position, { x: 0, y: 0, z: height - pose.orthoHeight * 2.4 }), orientation: pose.orientation, fov: pose.fov, orthoHeight: null };
}

function blend(t: Transition, to: CameraPose, target: RenderBody, x: number): CameraPose {
  const e = easeInOut(x);
  const end = sub(to.position, target.position);
  const d0 = Math.max(length(t.offset), 1e-6); const d1 = Math.max(length(end), 1e-6);
  // Расстояние меняется по логарифму: масштаб движения одинаков у звезды и у астероида.
  const distance = Math.exp(lerp(Math.log(d0), Math.log(d1), e));
  const turn = d0 > d1 * 8 ? easeInOut(clamp((x - 0.35) / 0.65, 0, 1)) : e;
  const direction = slerpDirection(normalize(t.offset), normalize(end), turn);
  const position = add(target.position, scale(direction, distance));
  const facing: Quat = lookRotation(scale(direction, -1), { x: 0, y: 0, z: 1 });
  const far = d0 > d1 * 8;
  const orientation = far
    ? slerpQuat(slerpQuat(t.from.orientation, facing, easeInOut(clamp(x * 2.2, 0, 1))), to.orientation, easeInOut(clamp((x - 0.55) / 0.45, 0, 1)))
    : slerpQuat(t.from.orientation, to.orientation, e);
  return { position, orientation, fov: Math.exp(lerp(Math.log(t.from.fov), Math.log(to.fov), e)), orthoHeight: null };
}
