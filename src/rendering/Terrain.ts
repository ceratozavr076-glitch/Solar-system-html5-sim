/** Рельеф для наблюдателя на поверхности: карта высот плюс детерминированные мелкие формы. */
import * as THREE from 'three';
import { SURFACE_EYE_HEIGHT_KM } from '../constants';
import { cross, fromSpherical, mulMatVec, normalize, toSpherical, type Vec3 } from '../utils/math';
import type { FrameContext, RenderBody } from './frame';
import type { PlanetRenderer } from './PlanetRenderer';
import patchVert from './Shaders/patch.vert.glsl?raw';
import planetFrag from './Shaders/planet.frag.glsl?raw';
import { fragment, shaderMaterial } from './shared';
import { sampleHeight, type HeightField } from './TextureLibrary';

const RINGS = 110;
const SECTORS = 144;
/** Радиус ближайшего кольца вершин, км. */
const FIRST_RING_KM = 0.0004;
const OCTAVES = 9;
/** Наибольший угловой радиус участка на малых телах. */
const MAX_ANGLE = 0.5;
/** Высота холмов на горизонте, учитываемая при выборе размера участка, км. */
const HORIZON_RELIEF_KM = 4;

/** Целочисленный хэш узла решётки. */
function lattice(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}
/** Гладкий шум значений −1…1. */
export function valueNoise(x: number, y: number, z: number): number {
  const i = Math.floor(x); const j = Math.floor(y); const k = Math.floor(z);
  const f = (t: number): number => t * t * (3 - 2 * t);
  const u = f(x - i); const v = f(y - j); const w = f(z - k);
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  return mix(mix(mix(lattice(i, j, k), lattice(i + 1, j, k), u), mix(lattice(i, j + 1, k), lattice(i + 1, j + 1, k), u), v),
    mix(mix(lattice(i, j, k + 1), lattice(i + 1, j, k + 1), u), mix(lattice(i, j + 1, k + 1), lattice(i + 1, j + 1, k + 1), u), v), w);
}

/** Мелкий рельеф, км: спектр продолжает карту высот от её разрешения до метров. */
export function detailHeight(body: RenderBody, d: Vec3): number {
  if (body.visual.atmosphere && body.visual.style === undefined && body.visual.lambert === 1) return 0;
  const R = body.spec.radius;
  let wave = Math.min(12, R * 0.02); let height = 0; let amplitude = wave * 0.022;
  for (let k = 0; k < OCTAVES; k++) {
    const s = R / wave; const n = valueNoise(d.x * s + k * 17.3, d.y * s - k * 9.1, d.z * s + k * 5.7);
    // Гребни на крупных масштабах, пологие бугры на мелких.
    height += (k < 3 ? 0.6 - Math.abs(n) * 1.2 : n) * amplitude;
    wave *= 0.42; amplitude *= 0.44;
  }
  return height;
}

/** Высота поверхности над эллипсоидом, км. Океаны остаются на нулевом уровне. */
export function terrainHeight(body: RenderBody, d: Vec3, field: HeightField | undefined, relief: number): number {
  if (!field) return detailHeight(body, d);
  const { lon, lat } = toSpherical(d);
  const h = (sampleHeight(field, lon, lat) / 1000) * relief;
  if (body.visual.water && h < 0.004) return 0;
  // У моря холмы сходят на нет.
  const shore = body.visual.water ? Math.min(1, h / 0.12) : 1;
  return h + detailHeight(body, d) * relief * shore;
}

export class TerrainPatch {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position = new Float32Array((RINGS * SECTORS + 1) * 3);
  private readonly direction = new Float32Array((RINGS * SECTORS + 1) * 3);
  private readonly slope = new Float32Array((RINGS * SECTORS + 1) * 2);
  private mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private owner: PlanetRenderer | null = null;
  private anchorKey = '';
  private anchor: Vec3 = { x: 0, y: 0, z: 0 };
  private angle = 0;

  constructor(private readonly scene: THREE.Scene) {
    const index: number[] = [];
    for (let s = 0; s < SECTORS; s++) index.push(0, 1 + s, 1 + ((s + 1) % SECTORS));
    for (let r = 0; r < RINGS - 1; r++) for (let s = 0; s < SECTORS; s++) {
      const a = 1 + r * SECTORS + s; const b = 1 + r * SECTORS + ((s + 1) % SECTORS);
      index.push(a, a + SECTORS, b, b, a + SECTORS, b + SECTORS);
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('direction', new THREE.BufferAttribute(this.direction, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('detailSlope', new THREE.BufferAttribute(this.slope, 2).setUsage(THREE.DynamicDrawUsage));
  }

  /** Скрывает участок и возвращает основную сетку тела. */
  hide(): void {
    if (this.mesh) this.mesh.visible = false;
    if (this.owner) (this.owner.surfaceUniforms.uHole.value as THREE.Vector4).w = 2;
    this.anchorKey = '';
  }

  show(planet: PlanetRenderer, body: RenderBody, lon: number, lat: number, field: HeightField | undefined, frame: FrameContext): void {
    if (body.visual.lambert === 1) { this.hide(); return; }
    if (this.owner !== planet) {
      this.hide();
      if (this.mesh) { this.mesh.material.dispose(); this.mesh.removeFromParent(); }
      this.owner = planet;
      const material = shaderMaterial({ vertexShader: patchVert, fragmentShader: fragment(planetFrag, { ocean: true }), uniforms: { ...planet.surfaceUniforms, uAnchor: { value: new THREE.Vector3() } }, defines: { SURFACE_PATCH: 1 }, side: THREE.DoubleSide });
      this.mesh = new THREE.Mesh(this.geometry, material);
      this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
      this.scene.add(this.mesh);
    }
    const key = `${lon.toFixed(9)}|${lat.toFixed(9)}|${field ? 1 : 0}|${frame.settings.relief}`;
    if (key !== this.anchorKey) { this.anchorKey = key; this.build(body, lon, lat, field, frame.settings.relief); }
    const mesh = this.mesh!;
    mesh.visible = true;
    const offset = mulMatVec(body.matrix, this.anchor);
    const m = body.matrix; const r = body.relative;
    mesh.matrix.set(m[0], m[1], m[2], r.x + offset.x, m[3], m[4], m[5], r.y + offset.y, m[6], m[7], m[8], r.z + offset.z, 0, 0, 0, 1);
    mesh.matrixWorldNeedsUpdate = true;
    (mesh.material.uniforms.uAnchor.value as THREE.Vector3).set(this.anchor.x, this.anchor.y, this.anchor.z);
    const d = fromSpherical(lon, lat);
    (planet.surfaceUniforms.uHole.value as THREE.Vector4).set(d.x, d.y, d.z, Math.cos(this.angle * 0.97));
  }

  private build(body: RenderBody, lon: number, lat: number, field: HeightField | undefined, relief: number): void {
    const R = body.spec.radius; const [a, b, c] = body.axes;
    const up = fromSpherical(lon, lat); const east = { x: -Math.sin(lon), y: Math.cos(lon), z: 0 }; const north = cross(up, east);
    const place = (d: Vec3): Vec3 => {
      const h = terrainHeight(body, d, field, relief); const n = normalize({ x: d.x / a, y: d.y / b, z: d.z / c });
      return { x: d.x * a + n.x * h, y: d.y * b + n.y * h, z: d.z * c + n.z * h };
    };
    this.anchor = place(up);
    this.angle = Math.min(MAX_ANGLE, Math.sqrt((2 * (HORIZON_RELIEF_KM * Math.min(1, R / 1000) + SURFACE_EYE_HEIGHT_KM)) / R) * 1.6);
    const growth = (this.angle * R / FIRST_RING_KM) ** (1 / (RINGS - 1));
    const write = (i: number, d: Vec3, spacing: number): void => {
      const p = place(d);
      this.position[i * 3] = p.x - this.anchor.x; this.position[i * 3 + 1] = p.y - this.anchor.y; this.position[i * 3 + 2] = p.z - this.anchor.z;
      this.direction[i * 3] = d.x; this.direction[i * 3 + 1] = d.y; this.direction[i * 3 + 2] = d.z;
      // Уклон только мелких форм: крупные уже есть на карте уклонов.
      const e = Math.max(spacing, 0.002) / R;
      const de = detailHeight(body, normalize({ x: d.x + east.x * e, y: d.y + east.y * e, z: d.z + east.z * e })) - detailHeight(body, normalize({ x: d.x - east.x * e, y: d.y - east.y * e, z: d.z - east.z * e }));
      const dn = detailHeight(body, normalize({ x: d.x + north.x * e, y: d.y + north.y * e, z: d.z + north.z * e })) - detailHeight(body, normalize({ x: d.x - north.x * e, y: d.y - north.y * e, z: d.z - north.z * e }));
      const wet = body.visual.water && field ? (terrainHeight(body, d, field, relief) <= 0 ? 0 : 1) : 1;
      this.slope[i * 2] = (de / (2 * e * R)) * relief * wet; this.slope[i * 2 + 1] = (dn / (2 * e * R)) * relief * wet;
    };
    write(0, up, FIRST_RING_KM);
    for (let r = 0; r < RINGS; r++) {
      const distance = FIRST_RING_KM * growth ** r; const t = distance / R; const ct = Math.cos(t); const st = Math.sin(t);
      for (let s = 0; s < SECTORS; s++) {
        const phi = (s / SECTORS) * 2 * Math.PI; const ce = Math.cos(phi) * st; const cn = Math.sin(phi) * st;
        write(1 + r * SECTORS + s, { x: up.x * ct + east.x * ce + north.x * cn, y: up.y * ct + east.y * ce + north.y * cn, z: up.z * ct + north.z * cn }, distance * (growth - 1));
      }
    }
    for (const n of ['position', 'direction', 'detailSlope']) this.geometry.getAttribute(n).needsUpdate = true;
  }

  dispose(): void { this.geometry.dispose(); this.mesh?.material.dispose(); this.mesh?.removeFromParent(); }
}
