/** Управляющие режимов камеры. Все положения вычисляются с двойной точностью в барицентрической системе. */
import { CAMERA_DAMPING, DEFAULT_FOV_DEG, DEG, HALF_PI, MAX_FOV_DEG, MIN_FOV_DEG, SURFACE_EYE_HEIGHT_KM } from '../constants';
import { circularSpeed, propagateKepler, stateToElements, type OrbitDescription } from '../core/OrbitalMechanics';
import type { RenderBody } from '../rendering/frame';
import type { CameraPose } from '../rendering/Scene';
import {
  add, addScaled, clamp, cross, damp, dot, fromSpherical, length, lookRotation, mulMatVec, mulQuat, normalize, normalizeQuat, quatFromAxisAngle, rotateAround, rotateByQuat, scale, sub, toSpherical, transpose, wrapPi, type Quat, type Vec3,
} from '../utils/math';
import type { CameraContext, CameraController } from './types';

const NORTH: Vec3 = { x: 0, y: 0, z: 1 };
const DEFAULT_FOV = DEFAULT_FOV_DEG * DEG;
const MIN_FOV = MIN_FOV_DEG * DEG;
const MAX_FOV = MAX_FOV_DEG * DEG;
const PITCH_LIMIT = HALF_PI - 0.01;
const ZOOM_RATE = 0.0014;
const ROTATE_KEYS = 1.2;
const MAX_ORBIT_DISTANCE = 3e10;
/** Начальное расстояние до тела в радиусах. */
const HOME_RADII = 3.6;

const lookAt = (position: Vec3, target: Vec3, up: Vec3 = NORTH): Quat => lookRotation(normalize(sub(target, position), { x: 1, y: 0, z: 0 }), up);
export const extent = (b: RenderBody): number => Math.max(b.axes[0], b.spec.radius);
/** Кольца входят в кадр при первом показе планеты. */
const homeFit = (aspect = 1): number => Math.max(1, 0.82 / Math.max(aspect, 0.2));
const homeDistance = (b: RenderBody, aspect = 1): number => Math.max(extent(b) * HOME_RADII, (b.visual.rings?.profile === 'saturn' ? b.visual.rings.outer : 0) * 2.4) * homeFit(aspect);
const minDistance = (b: RenderBody): number => extent(b) * 1.015 + SURFACE_EYE_HEIGHT_KM;

/** Направление на освещённую сторону с небольшим боковым сдвигом. */
function litDirection(b: RenderBody, angle = 0.75): Vec3 {
  if (b.spec.kind === 'star') return normalize({ x: 1, y: -0.4, z: 0.25 });
  const sun = b.lighting.sunDir;
  return normalize(add(rotateAround(sun, NORTH, -angle), { x: 0, y: 0, z: 0.28 }));
}

/** Сглаженные углы и расстояние вокруг цели. */
class Orbiting {
  yaw = 0; pitch = 0; distance = 1;
  private wantedYaw = 0; private wantedPitch = 0; private wantedDistance = 1;

  set(offset: Vec3): void {
    const { lon, lat, r } = toSpherical(offset);
    this.yaw = this.wantedYaw = lon; this.pitch = this.wantedPitch = clamp(lat, -PITCH_LIMIT, PITCH_LIMIT); this.distance = this.wantedDistance = Math.max(r, 1e-6);
  }

  rescale(factor: number): void { this.distance *= factor; this.wantedDistance *= factor; }

  step(ctx: CameraContext, min: number, max = MAX_ORBIT_DISTANCE): Vec3 {
    const { input: i, dt } = ctx;
    // У поверхности вращение замедляется, чтобы ландшафт не проносился мимо.
    const near = clamp((this.distance - min) / min, 0.02, 1);
    this.wantedYaw -= (i.dragX + i.moveX * ROTATE_KEYS * dt) * Math.min(1, near * 1.5);
    this.wantedPitch = clamp(this.wantedPitch + (i.dragY + i.moveY * ROTATE_KEYS * dt) * Math.min(1, near * 1.5), -PITCH_LIMIT, PITCH_LIMIT);
    const height = Math.max(this.wantedDistance - min * 0.99, min * 1e-4);
    this.wantedDistance = clamp(min * 0.99 + height * Math.exp(i.wheel * ZOOM_RATE - i.moveZ * dt * 1.4 * i.boost), min, max);
    this.yaw += wrapPi(this.wantedYaw - this.yaw) * (1 - Math.exp(-CAMERA_DAMPING * 1.6 * dt));
    this.pitch = damp(this.pitch, this.wantedPitch, CAMERA_DAMPING * 1.6, dt);
    this.distance = Math.exp(damp(Math.log(this.distance), Math.log(this.wantedDistance), CAMERA_DAMPING, dt));
    return fromSpherical(this.yaw, this.pitch, this.distance);
  }
}

/** Орбита вокруг выбранного тела. */
export class OrbitController implements CameraController {
  protected readonly state = new Orbiting();
  protected fov = DEFAULT_FOV;
  private fit = 1;

  enter(ctx: CameraContext, pose: CameraPose): void {
    this.fov = clamp(pose.fov, 20 * DEG, 70 * DEG);
    const offset = sub(pose.position, ctx.target.position); const d = length(offset);
    this.fit = homeFit(ctx.aspect);
    // Положение сохраняется, если тело уже перед камерой на разумном расстоянии.
    if (d > minDistance(ctx.target) && d < homeDistance(ctx.target, ctx.aspect) * 60) this.state.set(offset); else this.reset(ctx);
  }
  retarget(ctx: CameraContext): void { this.reset(ctx); }
  reset(ctx: CameraContext): void { this.fit = homeFit(ctx.aspect); this.fov = DEFAULT_FOV; this.state.set(scale(litDirection(ctx.target), homeDistance(ctx.target, ctx.aspect))); }
  update(ctx: CameraContext): CameraPose {
    const fit = homeFit(ctx.aspect);
    if (Math.abs(fit - this.fit) > 0.01) { this.state.rescale(fit / this.fit); this.fit = fit; }
    const position = add(ctx.target.position, this.state.step(ctx, minDistance(ctx.target)));
    return { position, orientation: lookAt(position, ctx.target.position), fov: this.fov, orthoHeight: null };
  }
}

/** Свободный полёт с шестью степенями свободы и инерцией; вблизи тела камера движется вместе с ним. */
export class FreeController implements CameraController {
  private reference: string | null = null;
  private offset: Vec3 = { x: 0, y: 0, z: 0 };
  private velocity: Vec3 = { x: 0, y: 0, z: 0 };
  private orientation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  private spin: Vec3 = { x: 0, y: 0, z: 0 };
  private speed = 1;
  private fov = DEFAULT_FOV;

  enter(ctx: CameraContext, pose: CameraPose): void {
    this.orientation = pose.orientation; this.fov = clamp(pose.fov, 20 * DEG, 90 * DEG);
    this.velocity = { x: 0, y: 0, z: 0 }; this.spin = { x: 0, y: 0, z: 0 }; this.speed = 1;
    this.attach(ctx, pose.position);
  }

  private attach(ctx: CameraContext, position: Vec3): void {
    let best: RenderBody | null = null; let bestScore = Infinity;
    for (const b of ctx.bodies) {
      if (b.spec.kind === 'fragment') continue;
      const score = length(sub(position, b.position)) / Math.max(b.spec.radius, 1);
      if (score < bestScore) { bestScore = score; best = b; }
    }
    this.reference = best?.id ?? null;
    this.offset = best ? sub(position, best.position) : position;
  }

  update(ctx: CameraContext): CameraPose {
    const { input: i, dt } = ctx;
    const base = ctx.body(this.reference);
    const position = base ? add(base.position, this.offset) : this.offset;
    this.attach(ctx, position);
    const host = ctx.body(this.reference);
    const altitude = host ? Math.max(length(this.offset) - extent(host), extent(host) * 1e-4) : 1e6;
    this.speed = clamp(this.speed * Math.exp(-i.wheel * 0.0012), 0.02, 50);
    const wish = rotateByQuat(this.orientation, { x: i.moveX, y: i.moveY, z: -i.moveZ });
    const target = scale(wish, altitude * 0.9 * this.speed * i.boost);
    const k = 1 - Math.exp(-dt * 3.2);
    this.velocity = add(this.velocity, scale(sub(target, this.velocity), k));
    this.offset = addScaled(this.offset, this.velocity, dt);
    if (host) {
      const min = minDistance(host); const r = length(this.offset);
      if (r < min) { this.offset = scale(this.offset, min / Math.max(r, 1e-9)); this.velocity = scale(this.velocity, 0.2); }
    }
    this.spin = { x: this.spin.x + i.dragY * 6, y: this.spin.y + i.dragX * 6, z: this.spin.z + i.roll * dt * 4 };
    const turn = mulQuat(quatFromAxisAngle({ x: 0, y: 1, z: 0 }, this.spin.y * dt * 2), mulQuat(quatFromAxisAngle({ x: 1, y: 0, z: 0 }, this.spin.x * dt * 2), quatFromAxisAngle({ x: 0, y: 0, z: 1 }, this.spin.z * dt)));
    this.orientation = normalizeQuat(mulQuat(this.orientation, turn));
    this.spin = scale(this.spin, Math.exp(-dt * 9));
    return { position: host ? add(host.position, this.offset) : this.offset, orientation: this.orientation, fov: this.fov, orthoHeight: null };
  }
}

/** Сопровождение: камера хранит положение относительно направления на Солнце, освещение не меняется. */
export class FollowController extends OrbitController {
  private frameAngle = 0;
  private sunAngle(ctx: CameraContext): number { const s = ctx.target.spec.kind === 'star' ? { x: 1, y: 0, z: 0 } : ctx.target.lighting.sunDir; return Math.atan2(s.y, s.x); }
  override enter(ctx: CameraContext, pose: CameraPose): void { super.enter(ctx, pose); this.frameAngle = this.sunAngle(ctx); }
  override update(ctx: CameraContext): CameraPose {
    const now = this.sunAngle(ctx);
    const turn = wrapPi(now - this.frameAngle); this.frameAngle = now;
    if (Math.abs(turn) < 1) this.state.set(rotateAround(fromSpherical(this.state.yaw, this.state.pitch, this.state.distance), NORTH, turn));
    return super.update(ctx);
  }
}

/** Погоня: камера держится позади тела вдоль вектора скорости. */
export class ChaseController implements CameraController {
  private direction: Vec3 | null = null; private radii = 5; private sway = 0; private lift = 0.3;
  enter(): void { this.direction = null; this.radii = 5; this.sway = 0; this.lift = 0.3; }
  retarget(): void { this.direction = null; }
  reset(): void { this.enter(); }
  update(ctx: CameraContext): CameraPose {
    const b = ctx.target; const parent = ctx.body(b.spec.parent ?? null);
    const v = normalize(parent ? sub(b.velocity, parent.velocity) : b.velocity, { x: 0, y: 1, z: 0 });
    const k = 1 - Math.exp(-ctx.dt * 2.2);
    this.direction = normalize(this.direction ? add(scale(this.direction, 1 - k), scale(v, k)) : v);
    this.radii = clamp(this.radii * Math.exp(ctx.input.wheel * ZOOM_RATE - ctx.input.moveZ * ctx.dt), 1.3, 400);
    this.sway = clamp(this.sway - ctx.input.dragX - ctx.input.moveX * ctx.dt, -2.8, 2.8); this.lift = clamp(this.lift + ctx.input.dragY + ctx.input.moveY * ctx.dt, -1.2, 1.4);
    const back = rotateAround(scale(this.direction, -1), NORTH, this.sway);
    const position = add(b.position, scale(normalize(addScaled(back, NORTH, Math.tan(this.lift))), extent(b) * this.radii));
    // Взгляд чуть вперёд по ходу движения.
    return { position, orientation: lookAt(position, addScaled(b.position, this.direction, extent(b) * 0.8)), fov: 55 * DEG, orthoHeight: null };
  }
}

/** Кабина корабля на орбите выбранного тела: настоящая кеплерова динамика и тяга двигателя. */
export class CockpitController implements CameraController {
  private state = { r: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 } };
  private yaw = 0; private pitch = 0;
  private host: string | null = null;
  orbit: OrbitDescription | null = null;
  /** Высота над поверхностью, км, и скорость, км/с. */
  altitude = 0; speed = 0; spent = 0;

  enter(ctx: CameraContext): void { this.launch(ctx); }
  retarget(ctx: CameraContext): void { this.launch(ctx); }
  reset(ctx: CameraContext): void { this.launch(ctx); }

  private launch(ctx: CameraContext): void {
    const b = ctx.target; const radius = extent(b) * 1.12 + (b.visual.atmosphere?.top ?? 0) + 5;
    const sun = b.lighting.sunDir; const pole = normalize(cross(sun, NORTH), { x: 0, y: 1, z: 0 });
    const r = scale(normalize(addScaled(rotateAround(sun, NORTH, -1.1), NORTH, 0.2)), radius);
    const v = scale(normalize(cross(normalize(cross(r, addScaled(pole, NORTH, 0.3))), r)), circularSpeed(b.spec.mu + 1e-9, radius));
    this.state = { r, v }; this.yaw = 0; this.pitch = -0.22; this.host = b.id; this.spent = 0;
  }

  update(ctx: CameraContext): CameraPose {
    const b = ctx.body(this.host) ?? ctx.target; const { input: i, dt, simDt } = ctx; const mu = Math.max(b.spec.mu, 1e-9);
    if (simDt !== 0) this.state = propagateKepler(this.state, mu, simDt);
    const up = normalize(this.state.r); const along = normalize(cross(cross(this.state.r, this.state.v), this.state.r)); const side = cross(along, up);
    // Тяга: доля местной скорости за секунду управления.
    const thrust = 0.04 * circularSpeed(mu, length(this.state.r)) * dt * i.boost;
    if (i.moveX || i.moveY || i.moveZ) {
      const dv = add(add(scale(along, i.moveZ * thrust), scale(up, i.moveY * thrust)), scale(side, i.moveX * thrust));
      this.state = { r: this.state.r, v: add(this.state.v, dv) }; this.spent += length(dv);
    }
    const floor = extent(b) * 1.002; const r = length(this.state.r);
    if (r < floor) this.launch(ctx);
    this.yaw = wrapPi(this.yaw - i.dragX); this.pitch = clamp(this.pitch + i.dragY, -1.5, 1.5);
    this.orbit = stateToElements(this.state.r, this.state.v, mu);
    this.altitude = r - b.spec.radius; this.speed = length(this.state.v);
    const position = add(b.position, this.state.r);
    const heading = rotateAround(along, up, this.yaw); const right = cross(heading, up);
    return { position, orientation: lookRotation(rotateAround(heading, right, this.pitch), up), fov: 62 * DEG, orthoHeight: null };
  }
}

/** Вид сверху: ортографическая проекция на плоскость эклиптики. */
export class TopController implements CameraController {
  private halfHeight = 1; private wanted = 1; private pan: Vec3 = { x: 0, y: 0, z: 0 };
  enter(ctx: CameraContext, pose: CameraPose): void { this.reset(ctx); const d = length(sub(pose.position, ctx.target.position)); if (d > extent(ctx.target) * 4 && d < 1e11) this.halfHeight = this.wanted = d * Math.tan(pose.fov / 2); }
  retarget(ctx: CameraContext): void { this.reset(ctx); }
  reset(ctx: CameraContext): void {
    this.pan = { x: 0, y: 0, z: 0 };
    // Кадр охватывает орбиту тела, а для звезды — внутреннюю часть системы.
    const parent = ctx.body(ctx.target.spec.parent ?? null);
    this.halfHeight = this.wanted = parent ? length(sub(ctx.target.position, parent.position)) * 1.25 : 9e8;
  }
  update(ctx: CameraContext): CameraPose {
    const { input: i, dt } = ctx;
    this.wanted = clamp(this.wanted * Math.exp(i.wheel * ZOOM_RATE - i.moveZ * dt * 1.4), extent(ctx.target) * 1.3, 2e10);
    this.halfHeight = Math.exp(damp(Math.log(this.halfHeight), Math.log(this.wanted), CAMERA_DAMPING, dt));
    const k = this.halfHeight * 1.4;
    this.pan = { x: this.pan.x - i.dragX * k + i.moveX * k * dt, y: this.pan.y + i.dragY * k + i.moveY * k * dt, z: 0 };
    const parent = ctx.body(ctx.target.spec.parent ?? null);
    const centre = this.halfHeight > (parent ? length(sub(ctx.target.position, parent.position)) : 0) && parent ? parent.position : ctx.target.position;
    const at = add(centre, this.pan);
    return { position: add(at, { x: 0, y: 0, z: this.halfHeight * 2.4 }), orientation: { x: 0, y: 0, z: 0, w: 1 }, fov: DEFAULT_FOV, orthoHeight: this.halfHeight };
  }
}

/** Вид с полюса: вдоль оси вращения тела. */
export class PolarController implements CameraController {
  private radii = 4; private turn = 0; private side = 1;
  enter(ctx: CameraContext, pose: CameraPose): void { this.radii = clamp(length(sub(pose.position, ctx.target.position)) / extent(ctx.target), 2, 40); if (this.radii >= 40) this.reset(ctx); }
  reset(ctx: CameraContext): void { this.radii = homeDistance(ctx.target) / extent(ctx.target); this.turn = 0; this.side = 1; }
  update(ctx: CameraContext): CameraPose {
    const b = ctx.target; const { input: i, dt } = ctx;
    this.radii = clamp(this.radii * Math.exp(i.wheel * ZOOM_RATE - i.moveZ * dt), 1.05, 3e5);
    this.turn -= i.dragX + i.moveX * dt; if (Math.abs(i.dragY) > 0.12) this.side = i.dragY > 0 ? 1 : -1;
    const pole = { x: b.matrix[2], y: b.matrix[5], z: b.matrix[8] };
    const position = addScaled(b.position, pole, extent(b) * this.radii * this.side);
    const up = rotateAround(normalize(cross(pole, normalize(cross({ x: 1, y: 0, z: 0 }, pole), { x: 0, y: 1, z: 0 }))), pole, this.turn);
    return { position, orientation: lookAt(position, b.position, up), fov: DEFAULT_FOV, orthoHeight: null };
  }
}

/** Захват цели: наблюдатель неподвижен относительно своего тела, масштаб подбирается автоматически. */
export class LockController implements CameraController {
  private observer = 'earth'; private offset: Vec3 = { x: 0, y: 0, z: 0 }; private fov = DEFAULT_FOV; private zoom = 1;
  enter(ctx: CameraContext, pose: CameraPose): void {
    this.zoom = 1; this.fov = pose.fov;
    // Наблюдателем становится ближайшее тело, отличное от цели; по умолчанию — Земля.
    const near = ctx.bodies.filter((b) => b.id !== ctx.target.id && b.spec.kind !== 'fragment').sort((a, b) => length(sub(pose.position, a.position)) / a.spec.radius - length(sub(pose.position, b.position)) / b.spec.radius)[0];
    const close = near && length(sub(pose.position, near.position)) < near.spec.radius * 200;
    const host = close ? near : ctx.body(ctx.target.id === 'earth' ? 'moon' : 'earth') ?? near;
    this.observer = host.id;
    const toTarget = normalize(sub(ctx.target.position, host.position));
    this.offset = close ? sub(pose.position, host.position) : scale(normalize(add(toTarget, { x: 0, y: 0, z: 0.35 })), extent(host) * 1.6);
  }
  update(ctx: CameraContext): CameraPose {
    const host = ctx.body(this.observer); const b = ctx.target;
    this.zoom = clamp(this.zoom * Math.exp(-ctx.input.wheel * ZOOM_RATE), 0.05, 20);
    const position = host && host !== b ? add(host.position, this.offset) : add(b.position, scale(litDirection(b), homeDistance(b)));
    const d = length(sub(b.position, position)); const size = Math.max(extent(b), b.visual.rings?.profile === 'saturn' ? b.visual.rings.outer : 0);
    const wanted = clamp((2 * Math.atan((size * 2.6) / d)) / this.zoom, MIN_FOV, MAX_FOV);
    this.fov = Math.exp(damp(Math.log(this.fov), Math.log(wanted), 2.4, ctx.dt));
    return { position, orientation: lookAt(position, b.position), fov: this.fov, orthoHeight: null };
  }
}

/** Вид орбиты сбоку: вся траектория тела вокруг притягивающего центра. */
export class OrbitalController implements CameraController {
  private readonly state = new Orbiting();
  private span(ctx: CameraContext): { centre: Vec3; size: number } {
    const b = ctx.target; const parent = ctx.body(b.spec.parent ?? null);
    if (!parent) return { centre: b.position, size: 9e8 };
    const el = stateToElements(sub(b.position, parent.position), sub(b.velocity, parent.velocity), parent.spec.mu + b.spec.mu);
    const size = el.a > 0 ? el.a : length(sub(b.position, parent.position)) * 1.3;
    // Центр эллипса сдвинут от фокуса на a·e.
    return { centre: el.a > 0 ? addScaled(parent.position, el.P, -el.a * el.e) : parent.position, size };
  }
  enter(ctx: CameraContext): void { this.reset(ctx); }
  retarget(ctx: CameraContext): void { this.reset(ctx); }
  reset(ctx: CameraContext): void { this.state.set(fromSpherical(-0.9, 0.36, this.span(ctx).size * 3)); }
  update(ctx: CameraContext): CameraPose {
    const { centre, size } = this.span(ctx);
    const position = add(centre, this.state.step(ctx, size * 0.05));
    return { position, orientation: lookAt(position, centre), fov: DEFAULT_FOV, orthoHeight: null };
  }
}

/** Наблюдатель на поверхности вращающегося тела. */
export class SurfaceController implements CameraController {
  lon = 0.42; lat = 0.86; heading = 2.4; pitch = 0.12;
  private fov = 65 * DEG;
  /** Высота точки над уровнем отсчёта, км. */
  elevation = 0;
  private placed: string | null = null;

  /** Перенос в точку поверхности (рад). */
  place(id: string, lon: number, lat: number): void { this.placed = id; this.lon = lon; this.lat = clamp(lat, -1.55, 1.55); }

  enter(ctx: CameraContext, pose: CameraPose): void {
    if (this.placed !== ctx.target.id) {
      // Точка под камерой, а с дальних подходов — освещённая сторона у терминатора.
      const from = sub(pose.position, ctx.target.position); const near = length(from) < extent(ctx.target) * 30;
      const local = toSpherical(mulMatVec(transpose(ctx.target.matrix), near ? from : litDirection(ctx.target, 1.2)));
      this.lon = local.lon; this.lat = clamp(local.lat, -1.5, 1.5); this.placed = ctx.target.id;
    }
    const sun = this.local(ctx, ctx.target.lighting.sunDir);
    this.heading = sun.azimuth + 0.45; this.pitch = 0.06; this.fov = 65 * DEG;
  }
  retarget(ctx: CameraContext, pose: CameraPose): void { this.placed = null; this.enter(ctx, pose); }

  /** Азимут (от севера к востоку) и высота направления над горизонтом. */
  local(ctx: CameraContext, direction: Vec3): { azimuth: number; altitude: number } {
    const { up, east, north } = this.basis(ctx.target);
    return { azimuth: Math.atan2(dot(direction, east), dot(direction, north)), altitude: Math.asin(clamp(dot(direction, up), -1, 1)) };
  }

  private basis(b: RenderBody): { up: Vec3; east: Vec3; north: Vec3; ground: Vec3 } {
    const d = fromSpherical(this.lon, this.lat);
    const ground = { x: d.x * b.axes[0], y: d.y * b.axes[1], z: d.z * b.axes[2] };
    const up = mulMatVec(b.matrix, normalize({ x: d.x / b.axes[0], y: d.y / b.axes[1], z: d.z / b.axes[2] }));
    const east = normalize(mulMatVec(b.matrix, { x: -Math.sin(this.lon), y: Math.cos(this.lon), z: 0 }));
    return { up, east, north: cross(up, east), ground };
  }

  update(ctx: CameraContext): CameraPose {
    const b = ctx.target; const { input: i, dt } = ctx;
    this.heading = wrapPi(this.heading - i.dragX * 0.8); this.pitch = clamp(this.pitch + i.dragY * 0.8, -1.5, 1.5);
    this.fov = clamp(this.fov * Math.exp(i.wheel * ZOOM_RATE), 0.5 * DEG, 100 * DEG);
    // Ходьба: доля радиуса в секунду, чтобы и Фобос, и Юпитер обходились за разумное время.
    const pace = Math.min(0.004, 2 / b.spec.radius) * i.boost * dt;
    if (i.moveZ || i.moveX) {
      const n = Math.cos(this.heading) * i.moveZ - Math.sin(this.heading) * i.moveX; const e = Math.sin(this.heading) * i.moveZ + Math.cos(this.heading) * i.moveX;
      this.lat = clamp(this.lat + n * pace, -1.55, 1.55); this.lon = wrapPi(this.lon + (e * pace) / Math.max(Math.cos(this.lat), 0.03));
    }
    this.elevation = ctx.terrain(b, fromSpherical(this.lon, this.lat));
    const { up, east, north, ground } = this.basis(b);
    const position = add(add(b.position, mulMatVec(b.matrix, ground)), scale(up, this.elevation + SURFACE_EYE_HEIGHT_KM));
    const ahead = add(scale(north, Math.cos(this.heading)), scale(east, Math.sin(this.heading)));
    return { position, orientation: lookRotation(rotateAround(ahead, cross(ahead, up), this.pitch), up), fov: this.fov, orthoHeight: null };
  }
}

/** Свободный взгляд: положение закреплено около тела, вращается только направление (для шлемов VR). */
export class LookController implements CameraController {
  private offset: Vec3 = { x: 0, y: 0, z: 0 }; private yaw = 0; private pitch = 0; private fov = DEFAULT_FOV;
  enter(ctx: CameraContext, pose: CameraPose): void {
    const d = length(sub(pose.position, ctx.target.position));
    this.offset = d < homeDistance(ctx.target) * 60 ? sub(pose.position, ctx.target.position) : scale(litDirection(ctx.target), homeDistance(ctx.target));
    const f = rotateByQuat(pose.orientation, { x: 0, y: 0, z: -1 }); const s = toSpherical(d < homeDistance(ctx.target) * 60 ? f : scale(this.offset, -1));
    this.yaw = s.lon; this.pitch = clamp(s.lat, -PITCH_LIMIT, PITCH_LIMIT); this.fov = clamp(pose.fov, 20 * DEG, 90 * DEG);
  }
  retarget(ctx: CameraContext, pose: CameraPose): void { this.enter(ctx, { ...pose, position: { x: 1e15, y: 0, z: 0 } }); }
  update(ctx: CameraContext): CameraPose {
    const { input: i, dt } = ctx;
    this.yaw = wrapPi(this.yaw + i.dragX - i.moveX * dt); this.pitch = clamp(this.pitch - i.dragY + i.moveY * dt, -PITCH_LIMIT, PITCH_LIMIT);
    this.fov = clamp(this.fov * Math.exp(i.wheel * ZOOM_RATE), MIN_FOV, MAX_FOV);
    return { position: add(ctx.target.position, this.offset), orientation: lookRotation(fromSpherical(this.yaw, this.pitch), NORTH), fov: this.fov, orthoHeight: null };
  }
}

/** Гелиоцентрический обзор всей системы. */
export class OverviewController implements CameraController {
  private readonly state = new Orbiting();
  private fit = 1;
  private centre(ctx: CameraContext): Vec3 { return (ctx.body('sun') ?? ctx.bodies.find((b) => b.spec.kind === 'star') ?? ctx.target).position; }
  enter(ctx: CameraContext): void { this.reset(ctx); }
  reset(ctx: CameraContext): void { this.fit = homeFit(ctx.aspect); this.state.set(fromSpherical(-1.2, 0.62, 1.05e10 * this.fit)); }
  update(ctx: CameraContext): CameraPose {
    const fit = homeFit(ctx.aspect);
    if (Math.abs(fit - this.fit) > 0.01) { this.state.rescale(fit / this.fit); this.fit = fit; }
    const c = this.centre(ctx); const position = add(c, this.state.step(ctx, 2e6));
    return { position, orientation: lookAt(position, c), fov: DEFAULT_FOV, orthoHeight: null };
  }
}
