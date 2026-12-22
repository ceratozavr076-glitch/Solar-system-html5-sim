/**
 * Пояс астероидов, троянцы, пояс Койпера и околоземные астероиды: 34 тысячи реальных орбит JPL.
 * Далёкие тела рисуются точками, ближайшие к камере — экземплярами каменных глыб.
 */
import * as THREE from 'three';
import { AU_KM, DAY_S, GM_SUN, TWO_PI } from '../constants';
import catalogUrl from '../data/catalogs/smallbodies.bin?url';
import { perifocalBasis, solveKepler } from '../core/OrbitalMechanics';
import { createRandom, type Vec3 } from '../utils/math';
import type { FrameContext } from './frame';
import beltFrag from './Shaders/belt.frag.glsl?raw';
import beltVert from './Shaders/belt.vert.glsl?raw';
import { ADDITIVE, fragment, shaderMaterial } from './shared';
import { fetchOk } from './TextureLibrary';

const FIELDS = 8;
/** Перенос опорной эпохи: в шейдере время хранится с одинарной точностью. */
const REBASE_DAYS = 700;
const NEAR_LIMIT = 96;
const NEAR_DISTANCE_KM = 2.5e6;
const SCAN_PER_FRAME = 700;
const GAUSS_K = 0.01720209894846;

export class SmallBodies {
  readonly group = new THREE.Group();
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private rocks: THREE.InstancedMesh | null = null;
  private data = new Float32Array();
  private epoch = 0;
  private cursor = 0;
  private readonly near = new Map<number, { distance: number; size: number }>();
  private readonly dummy = new THREE.Object3D();
  count = 0;

  async load(): Promise<void> {
    const buffer = await (await fetchOk(catalogUrl)).arrayBuffer();
    this.count = new DataView(buffer).getUint32(4, true);
    this.data = new Float32Array(buffer.slice(8));
    const orbit = new Float32Array(this.count * 4); const phase = new Float32Array(this.count * 4);
    for (let i = 0; i < this.count; i++) {
      const [a, e, inc, node, w, m, h, group] = this.data.subarray(i * FIELDS, i * FIELDS + FIELDS);
      orbit.set([a, e, inc, node], i * 4); phase.set([w, m, h, group], i * 4);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3));
    geometry.setAttribute('orbit', new THREE.BufferAttribute(orbit, 4));
    geometry.setAttribute('phase', new THREE.BufferAttribute(phase, 4).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(geometry, shaderMaterial({
      vertexShader: beltVert, fragmentShader: fragment(beltFrag), ...ADDITIVE,
      uniforms: {
        uDays: { value: 0 }, uSun: { value: new THREE.Vector3() }, uAu: { value: AU_KM }, uBrightness: { value: 1 }, uPixelAngle: { value: 1 }, uPixelRatio: { value: 1 },
        uGroups: { value: new THREE.Vector4(1, 1, 1, 1) }, uOrtho: { value: 0 }, uSolarGm: { value: 1 },
      },
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = -900;
    this.rocks = new THREE.InstancedMesh(rockGeometry(3), new THREE.MeshStandardMaterial({ color: '#8c8378', roughness: 0.95, metalness: 0.02 }), NEAR_LIMIT);
    this.rocks.count = 0;
    this.rocks.frustumCulled = false;
    this.group.add(this.points, this.rocks);
  }

  update(frame: FrameContext, sun: Vec3 | null, solarGm: number): void {
    if (!this.points || !this.rocks) return;
    const g = frame.settings;
    // Без Солнца кеплеровы орбиты теряют смысл.
    this.group.visible = sun !== null && (g.asteroids || g.kuiperBelt);
    if (!this.group.visible || !sun) return;
    let days = (frame.time - this.epoch) / DAY_S;
    if (Math.abs(days) > REBASE_DAYS) { this.rebase(frame.time); days = 0; }
    const u = this.points.material.uniforms;
    u.uDays.value = days;
    (u.uSun.value as THREE.Vector3).set(sun.x, sun.y, sun.z);
    u.uPixelRatio.value = Math.max(1, frame.height / 1080);
    u.uSolarGm.value = Math.sqrt(solarGm / GM_SUN);
    u.uOrtho.value = frame.orthographic ? 1 : 0;
    // Вблизи планеты пояса — слабый фон, в общем плане системы они видны отчётливо.
    const sunDistance = Math.hypot(sun.x, sun.y, sun.z) / AU_KM;
    u.uBrightness.value = 0.6 + 2.4 * Math.min(1, Math.max(0, (sunDistance - 3) / 9));
    (u.uGroups.value as THREE.Vector4).set(g.asteroids ? 1 : 0, g.asteroids ? 1 : 0, g.kuiperBelt ? 1 : 0, g.asteroids ? 1 : 0);
    this.scan(frame, sun);
  }

  /** Точное положение тела каталога относительно Солнца, км. */
  positionOf(index: number, time: number): Vec3 {
    const o = index * FIELDS; const d = this.data;
    const a = d[o] * AU_KM; const e = d[o + 1];
    const n = GAUSS_K / d[o] ** 1.5;
    const E = solveKepler((d[o + 5] + (n * time) / DAY_S) % TWO_PI, e);
    const { P, Q } = perifocalBasis(d[o + 2], d[o + 3], d[o + 4]);
    const x = a * (Math.cos(E) - e); const y = a * Math.sqrt(1 - e * e) * Math.sin(E);
    return { x: P.x * x + Q.x * y, y: P.y * x + Q.y * y, z: P.z * x + Q.z * y };
  }

  private rebase(time: number): void {
    const phase = this.points!.geometry.getAttribute('phase') as THREE.BufferAttribute;
    this.epoch = time;
    for (let i = 0; i < this.count; i++) {
      const o = i * FIELDS;
      phase.setY(i, (this.data[o + 5] + (GAUSS_K / this.data[o] ** 1.5) * (time / DAY_S)) % TWO_PI);
    }
    phase.needsUpdate = true;
  }

  /** Поиск ближайших к камере тел по частям: полный обход занимает около 50 кадров. */
  private scan(frame: FrameContext, sun: Vec3): void {
    for (let k = 0; k < SCAN_PER_FRAME; k++) {
      const i = this.cursor; this.cursor = (this.cursor + 1) % this.count;
      const p = this.positionOf(i, frame.time);
      const d = Math.hypot(p.x + sun.x, p.y + sun.y, p.z + sun.z);
      // Диаметр по абсолютной величине при альбедо 0,14.
      if (d < NEAR_DISTANCE_KM) this.near.set(i, { distance: d, size: (1329 / Math.sqrt(0.14)) * 10 ** (-this.data[i * FIELDS + 6] / 5) }); else this.near.delete(i);
    }
    const rocks = this.rocks!;
    let n = 0;
    for (const [i, { size }] of this.near) {
      if (n >= NEAR_LIMIT) break;
      const p = this.positionOf(i, frame.time);
      this.dummy.position.set(p.x + sun.x, p.y + sun.y, p.z + sun.z);
      const spin = frame.time / (14400 + (i % 97) * 500);
      this.dummy.rotation.set(i, spin % TWO_PI, i * 1.7);
      this.dummy.scale.setScalar(size / 2);
      this.dummy.updateMatrix();
      rocks.setMatrixAt(n++, this.dummy.matrix);
    }
    rocks.count = n;
    rocks.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { this.points?.geometry.dispose(); this.points?.material.dispose(); this.rocks?.geometry.dispose(); (this.rocks?.material as THREE.Material | undefined)?.dispose(); }
}

/** Каменная глыба неправильной формы. */
export function rockGeometry(seed: number, detail = 3): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const rnd = createRandom(seed);
  const bumps = Array.from({ length: 14 }, () => ({ d: new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize(), h: (rnd() - 0.6) * 0.42, w: 0.25 + rnd() * 0.5 }));
  const p = g.getAttribute('position') as THREE.BufferAttribute; const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (const b of bumps) r += b.h * Math.exp(-(v.angleTo(b.d) ** 2) / (b.w * b.w));
    v.multiplyScalar(r); v.y *= 0.82; v.z *= 0.72;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
