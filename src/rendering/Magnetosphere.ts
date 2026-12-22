/** Магнитосферы планет: силовые линии, магнитопауза по модели Шуэ и головная ударная волна. */
import * as THREE from 'three';
import { DEG } from '../constants';
import { cross, fromSpherical, mulMatVec, normalize, type Vec3 } from '../utils/math';
import type { FrameContext, RenderBody } from './frame';
import lineFrag from './Shaders/fieldline.frag.glsl?raw';
import lineVert from './Shaders/fieldline.vert.glsl?raw';
import shellFrag from './Shaders/shell.frag.glsl?raw';
import shellVert from './Shaders/shell.vert.glsl?raw';
import { ADDITIVE, fragment, shaderMaterial } from './shared';

const SHELLS: readonly number[] = [0.15, 0.24, 0.34, 0.46, 0.6, 0.76, 0.93];
const LONGITUDES = 16;
const POINTS = 56;
/** Показатель раскрытия магнитопаузы (Shue et al. 1997). */
const FLARING = 0.58;
const BOW_SHOCK = 1.32;
const MAX_ANGLE = 145 * DEG;
const MIN_PIXELS = 3;

type ShaderObject = (THREE.LineSegments | THREE.Mesh) & { material: THREE.ShaderMaterial };

function fieldLines(standoff: number): THREE.BufferGeometry {
  const position: number[] = []; const along: number[] = []; const shell: number[] = [];
  SHELLS.forEach((s, k) => {
    const L = Math.max(1.2, s * standoff);
    const edge = Math.acos(Math.sqrt(1 / L));
    for (let m = 0; m < LONGITUDES; m++) {
      const phi = ((m + (k % 2) * 0.5) / LONGITUDES) * 2 * Math.PI;
      let previous: number[] | null = null;
      for (let i = 0; i <= POINTS; i++) {
        const latitude = -edge + (2 * edge * i) / POINTS; const r = L * Math.cos(latitude) ** 2;
        const point = [r * Math.cos(latitude) * Math.cos(phi), r * Math.cos(latitude) * Math.sin(phi), r * Math.sin(latitude), i / POINTS];
        if (previous) { position.push(...previous.slice(0, 3), ...point.slice(0, 3)); along.push(previous[3], point[3]); shell.push(k / SHELLS.length, k / SHELLS.length); }
        previous = point;
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  g.setAttribute('shell', new THREE.Float32BufferAttribute(shell, 1));
  return g;
}

/** Поверхность вращения r = r₀·(2 / (1 + cos θ))^α, ось X — к Солнцу. */
function shueSurface(r0: number, alpha: number): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * MAX_ANGLE; const r = r0 * (2 / (1 + Math.cos(a))) ** alpha;
    profile.push(new THREE.Vector2(Math.max(r * Math.sin(a), 1e-3), r * Math.cos(a)));
  }
  return new THREE.LatheGeometry(profile, 64);
}

class PlanetField {
  readonly group = new THREE.Group();
  private readonly lines: ShaderObject;
  private readonly pause: ShaderObject;
  private readonly shock: ShaderObject;

  constructor(private readonly body: RenderBody) {
    const m = body.visual.magnetosphere!;
    const color = new THREE.Color(m.color);
    this.lines = new THREE.LineSegments(fieldLines(m.standoff), shaderMaterial({
      vertexShader: lineVert, fragmentShader: fragment(lineFrag), ...ADDITIVE,
      uniforms: { uMagnetic: { value: new THREE.Matrix3() }, uSunDir: { value: new THREE.Vector3() }, uOrigin: { value: new THREE.Vector3() }, uPlanet: { value: body.spec.radius }, uStandoff: { value: m.standoff }, uTail: { value: m.tail }, uColor: { value: color }, uOpacity: { value: 0.5 } },
    })) as ShaderObject;
    const surface = (g: THREE.BufferGeometry, c: THREE.Color, opacity: number): ShaderObject => new THREE.Mesh(g, shaderMaterial({ vertexShader: shellVert, fragmentShader: fragment(shellFrag), ...ADDITIVE, side: THREE.DoubleSide, uniforms: { uColor: { value: c }, uOpacity: { value: opacity } } })) as ShaderObject;
    this.pause = surface(shueSurface(m.standoff, FLARING), color, 0.22);
    this.shock = surface(shueSurface(m.standoff * BOW_SHOCK, FLARING * 1.25), new THREE.Color('#ffb070'), 0.1);
    this.group.add(this.lines, this.pause, this.shock);
    for (const c of this.group.children) c.frustumCulled = false;
  }

  update(body: RenderBody, order: number): void {
    const m = body.visual.magnetosphere!; const sun = body.lighting.sunDir;
    const axis = normalize(mulMatVec(body.matrix, fromSpherical(m.longitude * DEG, (90 - m.colatitude) * DEG)));
    const x = normalize(cross(axis, { x: 0.3, y: 0.7, z: 0.2 })); const y = cross(axis, x);
    const u = this.lines.material.uniforms;
    (u.uMagnetic.value as THREE.Matrix3).set(x.x, y.x, axis.x, x.y, y.y, axis.y, x.z, y.z, axis.z);
    (u.uSunDir.value as THREE.Vector3).set(sun.x, sun.y, sun.z);
    (u.uOrigin.value as THREE.Vector3).set(body.relative.x, body.relative.y, body.relative.z);
    // Ось вращения LatheGeometry — Y; она совмещается с направлением на Солнце.
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(sun.x, sun.y, sun.z));
    for (const s of [this.pause, this.shock]) {
      s.position.set(body.relative.x, body.relative.y, body.relative.z); s.quaternion.copy(q); s.scale.setScalar(this.body.spec.radius); s.updateMatrixWorld();
    }
    this.group.children.forEach((c) => { c.renderOrder = order + 0.6; });
  }

  dispose(): void { for (const c of [this.lines, this.pause, this.shock]) { c.geometry.dispose(); c.material.dispose(); } this.group.removeFromParent(); }
}

export class Magnetospheres {
  readonly group = new THREE.Group();
  private readonly fields = new Map<string, PlanetField>();

  update(frame: FrameContext, order: (id: string) => number): void {
    for (const b of frame.bodies) {
      const on = frame.settings.magnetosphere && b.visual.magnetosphere !== undefined && b.pixels > MIN_PIXELS;
      let f = this.fields.get(b.id);
      if (!on) { if (f) f.group.visible = false; continue; }
      if (!f) { f = new PlanetField(b); this.fields.set(b.id, f); this.group.add(f.group); }
      f.group.visible = true;
      f.update(b, order(b.id));
    }
    for (const [id, f] of this.fields) if (!frame.byId.has(id)) { f.dispose(); this.fields.delete(id); }
  }

  dispose(): void { for (const f of this.fields.values()) f.dispose(); this.fields.clear(); }
}

/** Направление магнитной оси тела — для компаса и справки. */
export const magneticAxis = (body: RenderBody): Vec3 | null => {
  const m = body.visual.magnetosphere;
  return m ? normalize(mulMatVec(body.matrix, fromSpherical(m.longitude * DEG, (90 - m.colatitude) * DEG))) : null;
};
