/** Кинокамера: плавный облёт тел по сплайну Катмулла — Рома с автоматической раскадровкой. */
import { DEG } from '../constants';
import type { CameraPose } from '../rendering/Scene';
import type { RenderBody } from '../rendering/frame';
import { add, clamp, createRandom, cross, dot, length, lookRotation, normalize, rotateAround, scale, smoothstep, sub, type Vec3 } from '../utils/math';
import { extent } from './controllers';
import type { CameraContext, CameraController } from './types';

/** Точка пути: положение в радиусах тела в осях «Солнце — север», куда смотреть и угол обзора. */
export interface Keyframe { position: Vec3; aim: Vec3; fov: number; time: number }

const SHOT_SECONDS = 14;
const NORTH: Vec3 = { x: 0, y: 0, z: 1 };

/** Центростремительный сплайн Катмулла — Рома: проходит через все точки без петель. */
export function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const knot = (a: Vec3, b: Vec3): number => Math.max(Math.sqrt(length(sub(b, a))), 1e-6);
  const t1 = knot(p0, p1); const t2 = t1 + knot(p1, p2); const t3 = t2 + knot(p2, p3); const u = t1 + (t2 - t1) * t;
  const mix = (a: Vec3, b: Vec3, x: number, y: number): Vec3 => add(scale(a, (y - u) / (y - x)), scale(b, (u - x) / (y - x)));
  const a1 = mix(p0, p1, 0, t1); const a2 = mix(p1, p2, t1, t2); const a3 = mix(p2, p3, t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

export function samplePath(path: readonly Keyframe[], time: number): { position: Vec3; aim: Vec3; fov: number } {
  const last = path.length - 1;
  const t = clamp(time, path[0].time, path[last].time);
  let k = 0;
  while (k < last - 1 && path[k + 1].time <= t) k++;
  const a = path[k]; const b = path[k + 1]; const x = clamp((t - a.time) / (b.time - a.time), 0, 1);
  const at = (i: number): Keyframe => path[clamp(i, 0, last)];
  // Крайние точки продолжаются по касательной.
  const before = k === 0 ? { ...a, position: add(a.position, sub(a.position, b.position)), aim: a.aim } : at(k - 1);
  const after = k + 1 === last ? { ...b, position: add(b.position, sub(b.position, a.position)), aim: b.aim } : at(k + 2);
  return { position: catmullRom(before.position, a.position, b.position, after.position, x), aim: catmullRom(before.aim, a.aim, b.aim, after.aim, x), fov: a.fov + (b.fov - a.fov) * smoothstep(0, 1, x) };
}

export class CinematicController implements CameraController {
  private path: Keyframe[] = [];
  private clock = 0;
  private shot = 0;
  /** Обходить другие тела системы после каждого облёта. */
  tour = false;
  onNext: (id: string) => void = () => undefined;

  enter(ctx: CameraContext): void { this.shot = 0; this.compose(ctx.target); }
  retarget(ctx: CameraContext): void { this.compose(ctx.target); }
  reset(ctx: CameraContext): void { this.compose(ctx.target); }

  /** Раскадровка: четыре вида облёта сменяют друг друга. */
  private compose(b: RenderBody): void {
    const rnd = createRandom(this.shot * 7919 + b.id.length * 31);
    const ringed = b.visual.rings?.profile === 'saturn'; const k = ringed ? 2.3 : 1;
    const arc = (angle: number, height: number, radius: number): Vec3 => ({ x: Math.cos(angle) * radius * k, y: Math.sin(angle) * radius * k, z: height * radius * k });
    const zero = { x: 0, y: 0, z: 0 }; const flip = rnd() < 0.5 ? -1 : 1;
    const kinds: Keyframe[][] = [
      // Облёт с приближением от освещённой стороны к серпу.
      [arc(0.4 * flip, 0.35, 5), arc(0.9 * flip, 0.18, 3.1), arc(1.6 * flip, 0.02, 2.3), arc(2.35 * flip, -0.12, 2.7)].map((position, i) => ({ position, aim: zero, fov: (50 - i * 3) * DEG, time: (i * SHOT_SECONDS) / 3 })),
      // Пролёт низко над терминатором с взглядом вдоль лимба.
      [arc(1.1 * flip, 0.5, 2.2), arc(1.35 * flip, 0.25, 1.45), arc(1.7 * flip, 0, 1.28), arc(2.1 * flip, -0.22, 1.5)].map((position, i) => ({ position, aim: arc((2.3 + i * 0.12) * flip, 0, 0.9 / k), fov: 58 * DEG, time: (i * SHOT_SECONDS) / 3 })),
      // Подъём над полюсом.
      [arc(0.7 * flip, 0.05, 3.4), arc(0.5 * flip, 0.7, 3), arc(0.2 * flip, 1.7, 1.9), arc(-0.4 * flip, 2.6, 1.5)].map((position, i) => ({ position, aim: zero, fov: 46 * DEG, time: (i * SHOT_SECONDS) / 3 })),
      // Выход из тени навстречу Солнцу.
      [arc(3.05 * flip, 0.05, 2.6), arc(2.75 * flip, 0.08, 2.4), arc(2.35 * flip, 0.12, 2.6), arc(1.8 * flip, 0.2, 3.6)].map((position, i) => ({ position, aim: zero, fov: (52 + i * 2) * DEG, time: (i * SHOT_SECONDS) / 3 })),
    ];
    this.path = kinds[this.shot % kinds.length];
    this.clock = 0;
  }

  update(ctx: CameraContext): CameraPose {
    this.clock += ctx.dt * (1 + Math.max(0, ctx.input.moveZ) * 2);
    if (this.clock >= SHOT_SECONDS || this.path.length === 0) {
      this.shot++;
      if (this.tour && this.shot % 2 === 0) {
        const list = ctx.bodies.filter((b) => ['planet', 'moon', 'dwarf', 'star'].includes(b.spec.kind));
        this.onNext(list[(list.findIndex((b) => b.id === ctx.target.id) + 1) % list.length].id);
      }
      this.compose(ctx.target);
    }
    const s = samplePath(this.path, this.clock); const b = ctx.target; const size = extent(b);
    const sun = b.spec.kind === 'star' ? { x: 1, y: 0, z: 0 } : b.lighting.sunDir;
    const x = normalize({ x: sun.x, y: sun.y, z: 0 }); const y = cross(NORTH, x);
    const world = (p: Vec3): Vec3 => add(b.position, scale(add(add(scale(x, p.x), scale(y, p.y)), { x: 0, y: 0, z: p.z }), size));
    const position = world(s.position); const aim = world(s.aim);
    const forward = normalize(sub(aim, position)); const up = Math.abs(dot(forward, NORTH)) > 0.97 ? rotateAround(x, NORTH, 0.5) : NORTH;
    return { position, orientation: lookRotation(forward, up), fov: s.fov, orthoHeight: null };
  }
}
