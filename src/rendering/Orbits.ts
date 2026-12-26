/** Линии оскулирующих орбит, следы движения, сферы Хилла, точки Лагранжа, произвольные траектории инструментов. */
import * as THREE from 'three';
import { ORBIT_SEGMENTS, TRAIL_POINTS } from '../constants';
import { lagrangePoints, type LagrangeSet } from '../core/Lagrange';
import { hillRadius, stateToElements } from '../core/OrbitalMechanics';
import type { OverlaySettings } from '../app/Settings';
import { add, length, sub, type Vec3 } from '../utils/math';
import type { FrameContext, RenderBody } from './frame';
import orbitFrag from './Shaders/orbit.frag.glsl?raw';
import orbitVert from './Shaders/orbit.vert.glsl?raw';
import shellFrag from './Shaders/shell.frag.glsl?raw';
import shellVert from './Shaders/shell.vert.glsl?raw';
import trailFrag from './Shaders/trail.frag.glsl?raw';
import trailVert from './Shaders/trail.vert.glsl?raw';
import { ADDITIVE, fragment, shaderMaterial } from './shared';

type OrbitMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
type TrailLine = THREE.Line<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** Орбита спутника показывается, когда она занимает на экране больше этого числа пикселей. */
const MIN_ORBIT_PIXELS = 7;
const LINE_WIDTH = 1.5;
const SELECTED_WIDTH = 2.4;
/** Наименьший поворот радиус-вектора между точками следа, рад. */
const TRAIL_STEP = 0.012;
const HYPERBOLIC_SPAN = 2.6;

function orbitGeometry(): THREE.BufferGeometry {
  const n = ORBIT_SEGMENTS + 1;
  const parameter = new Float32Array(n * 2); const side = new Float32Array(n * 2); const index: number[] = [];
  for (let i = 0; i < n; i++) {
    parameter[i * 2] = parameter[i * 2 + 1] = (i / ORBIT_SEGMENTS) * 2 - 1;
    side[i * 2] = -1; side[i * 2 + 1] = 1;
    if (i < ORBIT_SEGMENTS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
  g.setAttribute('parameter', new THREE.BufferAttribute(parameter, 1));
  g.setAttribute('side', new THREE.BufferAttribute(side, 1));
  g.setIndex(index);
  return g;
}

interface Trail { line: TrailLine; points: Vec3[]; reference: string | null }

/** Дополнительная линия инструмента: точки относительно тела-начала координат. */
export interface PathSpec { id: string; points: readonly Vec3[]; origin: string | null; color: string; opacity?: number }

export class Orbits {
  readonly group = new THREE.Group();
  private readonly geometry = orbitGeometry();
  private readonly orbits = new Map<string, OrbitMesh>();
  private readonly trails = new Map<string, Trail>();
  private readonly paths = new Map<string, { line: TrailLine; origin: string | null }>();
  private readonly shells = new Map<string, OrbitMesh>();
  /** Точки Лагранжа выбранной пары для подписей: барицентрические координаты. */
  lagrange: { name: keyof LagrangeSet; position: Vec3 }[] = [];

  update(frame: FrameContext, overlays: OverlaySettings, trailedIds: ReadonlySet<string>): void {
    this.updateOrbits(frame, overlays);
    this.updateTrails(frame, overlays, trailedIds);
    this.updateHill(frame, overlays);
    this.updateLagrange(frame, overlays);
    for (const { line, origin } of this.paths.values()) {
      const o = origin ? frame.byId.get(origin) : undefined;
      line.visible = origin === null || o !== undefined;
      const p = o ? o.relative : sub({ x: 0, y: 0, z: 0 }, frame.cameraPosition);
      (line.material.uniforms.uOrigin.value as THREE.Vector3).set(p.x, p.y, p.z);
    }
  }

  private updateOrbits(frame: FrameContext, overlays: OverlaySettings): void {
    const alive = new Set<string>();
    const focus = frame.selectedId ? frame.byId.get(frame.selectedId) : undefined;
    const close = focus && !frame.orthographic ? Math.max(0, 1 - (focus.pixels - 55) / 65) : 1;
    if (overlays.orbits) for (const b of frame.bodies) {
      const parent = b.spec.parent ? frame.byId.get(b.spec.parent) : undefined;
      if (!parent || b.spec.kind === 'fragment') continue;
      const selected = b.id === frame.selectedId;
      const r = sub(b.position, parent.position); const v = sub(b.velocity, parent.velocity);
      const distance = length(r);
      const pixels = frame.orthographic ? distance / frame.pixelAngle : distance / Math.max(length(parent.relative), distance * 0.5) / frame.pixelAngle;
      if (pixels < MIN_ORBIT_PIXELS && !selected) continue;
      if (b.spec.kind === 'moon' && !overlays.smallMoons && !selected) continue;
      const el = stateToElements(r, v, parent.spec.mu + b.spec.mu);
      if (!Number.isFinite(el.a) || Math.abs(el.e - 1) < 1e-9) continue;
      alive.add(b.id);
      let mesh = this.orbits.get(b.id);
      if (!mesh) { mesh = this.createOrbit(b.spec.color ?? '#8899aa'); this.orbits.set(b.id, mesh); this.group.add(mesh); }
      const u = mesh.material.uniforms;
      const hyperbolic = el.e > 1;
      const a = hyperbolic ? -el.a : el.a; const minor = a * Math.sqrt(Math.abs(1 - el.e * el.e));
      (u.uP.value as THREE.Vector3).set(el.P.x * a, el.P.y * a, el.P.z * a);
      (u.uQ.value as THREE.Vector3).set(el.Q.x * minor, el.Q.y * minor, el.Q.z * minor);
      u.uHyperbolic.value = hyperbolic ? 1 : 0;
      u.uAnomaly.value = el.E;
      u.uSpan.value = hyperbolic ? HYPERBOLIC_SPAN : Math.PI;
      (u.uOrigin.value as THREE.Vector3).set(b.relative.x, b.relative.y, b.relative.z);
      (u.uViewport.value as THREE.Vector2).set(frame.width, frame.height);
      u.uRadius.value = b.spec.radius;
      u.uWidth.value = selected ? SELECTED_WIDTH : LINE_WIDTH;
      // Рядом с телом линия не должна закрывать его поверхность.
      const near = Math.min(1, Math.max(0, 1 - (b.pixels - 60) / 500));
      u.uOpacity.value = (selected ? 0.85 : b.spec.kind === 'moon' ? 0.3 : 0.42) * near * close * Math.min(1, (pixels - MIN_ORBIT_PIXELS) / 20 + (selected ? 1 : 0));
      mesh.visible = (u.uOpacity.value as number) > 0.01;
    }
    for (const [id, mesh] of this.orbits) if (!alive.has(id)) mesh.visible = false;
    for (const [id, mesh] of this.orbits) if (!frame.byId.has(id)) { mesh.material.dispose(); mesh.removeFromParent(); this.orbits.delete(id); }
  }

  private createOrbit(color: string): OrbitMesh {
    const mesh = new THREE.Mesh(this.geometry, shaderMaterial({
      vertexShader: orbitVert, fragmentShader: fragment(orbitFrag), ...ADDITIVE, side: THREE.DoubleSide,
      uniforms: {
        uP: { value: new THREE.Vector3() }, uQ: { value: new THREE.Vector3() }, uAnomaly: { value: 0 }, uSpan: { value: Math.PI }, uHyperbolic: { value: 0 }, uOrigin: { value: new THREE.Vector3() },
        uViewport: { value: new THREE.Vector2(1, 1) }, uWidth: { value: LINE_WIDTH }, uRadius: { value: 1 }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.5 },
      },
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = -500;
    return mesh;
  }

  private updateTrails(frame: FrameContext, overlays: OverlaySettings, ids: ReadonlySet<string>): void {
    for (const b of frame.bodies) {
      const wanted = (overlays.trails && b.spec.kind !== 'fragment' && b.spec.parent) || ids.has(b.id);
      let trail = this.trails.get(b.id);
      if (!wanted) { if (trail) this.dropTrail(b.id, trail); continue; }
      const parent = b.spec.parent ? frame.byId.get(b.spec.parent) : undefined;
      const reference = parent?.id ?? null;
      if (trail && trail.reference !== reference) { this.dropTrail(b.id, trail); trail = undefined; }
      if (!trail) { trail = { line: this.createLine(b.spec.color ?? '#ffffff', TRAIL_POINTS), points: [], reference }; this.trails.set(b.id, trail); }
      const p = parent ? sub(b.position, parent.position) : b.position;
      const last = trail.points[trail.points.length - 1];
      if (!last || length(sub(p, last)) > TRAIL_STEP * length(p)) trail.points.push(p);
      const limit = Math.min(overlays.trailLength, TRAIL_POINTS);
      if (trail.points.length > limit) trail.points.splice(0, trail.points.length - limit);
      this.writeLine(trail.line, [...trail.points, p], true);
      const o = parent ? parent.relative : sub({ x: 0, y: 0, z: 0 }, frame.cameraPosition);
      (trail.line.material.uniforms.uOrigin.value as THREE.Vector3).set(o.x, o.y, o.z);
      trail.line.material.uniforms.uOpacity.value = 0.9;
    }
    for (const [id, trail] of this.trails) if (!frame.byId.has(id)) this.dropTrail(id, trail);
  }

  /** Сброс следов после скачка времени. */
  clearTrails(): void { for (const t of this.trails.values()) t.points.length = 0; }

  private dropTrail(id: string, t: Trail): void { t.line.geometry.dispose(); t.line.material.dispose(); t.line.removeFromParent(); this.trails.delete(id); }

  private createLine(color: string, capacity: number): TrailLine {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((capacity + 2) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('age', new THREE.BufferAttribute(new Float32Array(capacity + 2), 1).setUsage(THREE.DynamicDrawUsage));
    const line = new THREE.Line(g, shaderMaterial({
      vertexShader: trailVert, fragmentShader: fragment(trailFrag), ...ADDITIVE, uniforms: { uOrigin: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.8 } },
    }));
    line.frustumCulled = false; line.renderOrder = -490;
    this.group.add(line);
    return line;
  }

  private writeLine(line: TrailLine, points: readonly Vec3[], fading: boolean): void {
    const position = line.geometry.getAttribute('position') as THREE.BufferAttribute; const age = line.geometry.getAttribute('age') as THREE.BufferAttribute;
    const n = Math.min(points.length, position.count);
    for (let i = 0; i < n; i++) { position.setXYZ(i, points[i].x, points[i].y, points[i].z); age.setX(i, fading ? 1 - (i + 1) / n : 0); }
    position.needsUpdate = true; age.needsUpdate = true;
    line.geometry.setDrawRange(0, n);
  }

  /** Линия инструмента (перелёт, прогноз, измерение). Пустой список точек удаляет линию. */
  setPath({ id, points, origin, color, opacity = 1 }: PathSpec): void {
    const old = this.paths.get(id);
    if (old) { old.line.geometry.dispose(); old.line.material.dispose(); old.line.removeFromParent(); this.paths.delete(id); }
    if (points.length < 2) return;
    const line = this.createLine(color, points.length);
    this.writeLine(line, points, false);
    line.material.uniforms.uOpacity.value = opacity;
    this.paths.set(id, { line, origin });
  }

  private updateHill(frame: FrameContext, overlays: OverlaySettings): void {
    const alive = new Set<string>();
    if (overlays.hillSpheres) for (const b of frame.bodies) {
      const parent = b.spec.parent ? frame.byId.get(b.spec.parent) : undefined;
      if (!parent || !(b.spec.kind === 'planet' || b.spec.kind === 'dwarf' || b.id === frame.selectedId) || b.spec.mu < 1) continue;
      const el = stateToElements(sub(b.position, parent.position), sub(b.velocity, parent.velocity), parent.spec.mu + b.spec.mu);
      if (!(el.a > 0)) continue;
      const radius = hillRadius(el.a, el.e, b.spec.mu, parent.spec.mu);
      alive.add(b.id);
      let mesh = this.shells.get(b.id);
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), shaderMaterial({ vertexShader: shellVert, fragmentShader: fragment(shellFrag), ...ADDITIVE, side: THREE.DoubleSide, uniforms: { uColor: { value: new THREE.Color(b.spec.color ?? '#88aaff') }, uOpacity: { value: 0.35 } } }));
        mesh.frustumCulled = false; mesh.renderOrder = -480; this.shells.set(b.id, mesh); this.group.add(mesh);
      }
      mesh.position.set(b.relative.x, b.relative.y, b.relative.z); mesh.scale.setScalar(radius);
    }
    for (const [id, mesh] of this.shells) if (!alive.has(id)) { mesh.geometry.dispose(); mesh.material.dispose(); mesh.removeFromParent(); this.shells.delete(id); }
  }

  private updateLagrange(frame: FrameContext, overlays: OverlaySettings): void {
    this.lagrange = [];
    const b: RenderBody | undefined = frame.selectedId ? frame.byId.get(frame.selectedId) : undefined;
    const parent = b?.spec.parent ? frame.byId.get(b.spec.parent) : undefined;
    if (!overlays.lagrange || !b || !parent || b.spec.mu <= 0) return;
    const set = lagrangePoints(parent.spec.mu, b.spec.mu, sub(b.position, parent.position), sub(b.velocity, parent.velocity));
    this.lagrange = (Object.keys(set) as (keyof LagrangeSet)[]).map((name) => ({ name, position: add(parent.position, set[name]) }));
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.orbits.values()) m.material.dispose();
    for (const [id, t] of this.trails) this.dropTrail(id, t);
    for (const p of this.paths.values()) { p.line.geometry.dispose(); p.line.material.dispose(); }
    for (const s of this.shells.values()) { s.geometry.dispose(); s.material.dispose(); }
  }
}
