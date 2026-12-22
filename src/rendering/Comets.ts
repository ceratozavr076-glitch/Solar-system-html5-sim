/**
 * Комы и хвосты комет. Пылевой хвост строится по модели Финсона — Пробштейна: частицы, выброшенные
 * ядром в прошлом, движутся вокруг Солнца с ослабленным притяжением (1 − β)·μ. Ионный хвост направлен
 * по солнечному ветру с учётом орбитального движения кометы.
 */
import * as THREE from 'three';
import { AU_KM, DAY_S } from '../constants';
import { propagateKepler } from '../core/OrbitalMechanics';
import { COMETS, type CometInfo } from '../data/comets';
import { addScaled, createRandom, dot, hashString, length, normalize, scale, sub, type Vec3 } from '../utils/math';
import type { FrameContext, RenderBody } from './frame';
import comaFrag from './Shaders/coma.frag.glsl?raw';
import dustFrag from './Shaders/dust.frag.glsl?raw';
import dustVert from './Shaders/dust.vert.glsl?raw';
import glowVert from './Shaders/glow.vert.glsl?raw';
import ionFrag from './Shaders/ion.frag.glsl?raw';
import plumeVert from './Shaders/plume.vert.glsl?raw';
import { ADDITIVE, fragment, shaderMaterial } from './shared';

const AGES = 24;
const BETAS = 6;
const PARTICLES = 5000;
const SOLAR_WIND_KMS = 400;
/** Дальше этого расстояния лёд не испаряется. */
const ACTIVE_AU = 4.5;
const MAX_AGE_DAYS = 90;
const GRID_UNIT = 1e6;
const INFO = new Map(COMETS.map((c) => [c.id, c]));
const DEFAULT_INFO: CometInfo = { ...COMETS[0], id: '', absoluteMagnitude: 9, activity: 10 };

class CometTail {
  readonly group = new THREE.Group();
  private readonly grid = new Float32Array(AGES * BETAS * 4);
  private readonly gridTexture = new THREE.DataTexture(this.grid, AGES, BETAS, THREE.RGBAFormat, THREE.FloatType);
  private readonly coma: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ion: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private lastTime = NaN;

  constructor(private readonly info: CometInfo, id: string) {
    const rnd = createRandom(hashString(id));
    this.coma = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shaderMaterial({
      vertexShader: glowVert, fragmentShader: fragment(comaFrag), ...ADDITIVE, uniforms: { uColor: { value: new THREE.Color(info.color) }, uStrength: { value: 0 }, uSize: { value: 1 } },
    }));
    const geometry = new THREE.BufferGeometry();
    const seed = new Float32Array(PARTICLES * 4); const jitter = new Float32Array(PARTICLES * 3);
    for (let i = 0; i < PARTICLES; i++) {
      seed.set([rnd() ** 0.8, rnd() ** 1.4, rnd(), rnd()], i * 4);
      // Нормальный разброс скоростей выброса.
      for (let c = 0; c < 3; c++) jitter[i * 3 + c] = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.2831853 * rnd()) * 0.5;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
    geometry.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    geometry.setAttribute('jitter', new THREE.BufferAttribute(jitter, 3));
    this.gridTexture.minFilter = THREE.LinearFilter; this.gridTexture.magFilter = THREE.LinearFilter;
    this.dust = new THREE.Points(geometry, shaderMaterial({
      vertexShader: dustVert, fragmentShader: fragment(dustFrag), ...ADDITIVE,
      uniforms: { uGrid: { value: this.gridTexture }, uNucleus: { value: new THREE.Vector3() }, uSpread: { value: 1 }, uPixelRatio: { value: 1 }, uPixelAngle: { value: 1 }, uStrength: { value: 0 }, uColor: { value: new THREE.Color(info.dustColor) } },
    }));
    this.ion = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 24).translate(0, 0.5, 0), shaderMaterial({
      vertexShader: plumeVert, fragmentShader: fragment(ionFrag), side: THREE.DoubleSide, ...ADDITIVE,
      uniforms: { uBase: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3() }, uHeight: { value: 1 }, uWidth: { value: 1 }, uColor: { value: new THREE.Color(info.ionColor) }, uStrength: { value: 0 }, uSeed: { value: hashString(id) % 100 } },
    }));
    this.group.add(this.coma, this.dust, this.ion);
    for (const c of this.group.children) c.frustumCulled = false;
  }

  update(body: RenderBody, sun: RenderBody, frame: FrameContext, order: number): void {
    const r = sub(body.position, sun.position); const v = sub(body.velocity, sun.velocity);
    const au = length(r) / AU_KM;
    this.group.visible = au < ACTIVE_AU && !frame.orthographic && frame.settings.comets;
    if (!this.group.visible) return;
    // Производительность растёт как r^(−K₁/2,5); сжатие диапазона оставляет видимыми и слабые кометы.
    const magnitude = this.info.absoluteMagnitude + this.info.activity * Math.log10(au);
    const output = Math.min(3, 10 ** (-0.16 * (magnitude - 6)));
    const fade = Math.min(1, (ACTIVE_AU - au) / 1.5);
    const comaSize = 9e4 * Math.sqrt(output) * Math.min(1.6, Math.max(0.4, au));
    const p = new THREE.Vector3(body.relative.x, body.relative.y, body.relative.z);
    this.coma.position.copy(p); this.coma.updateMatrixWorld();
    this.coma.material.uniforms.uSize.value = comaSize;
    this.coma.material.uniforms.uStrength.value = output * fade * 1.5;
    if (!(Math.abs(frame.time - this.lastTime) < 600)) { this.buildGrid(r, v, sun.spec.mu, au); this.lastTime = frame.time; }
    const d = this.dust.material.uniforms;
    (d.uNucleus.value as THREE.Vector3).copy(p);
    d.uSpread.value = comaSize * 3.4; d.uPixelAngle.value = frame.pixelAngle; d.uStrength.value = 0.05 * output * fade; d.uPixelRatio.value = 1;
    const i = this.ion.material.uniforms;
    const antisolar = normalize(r);
    // Аберрация: плазма сносится назад относительно движущегося ядра.
    const transverse = addScaled(v, antisolar, -dot(v, antisolar));
    const direction = normalize(addScaled(scale(antisolar, SOLAR_WIND_KMS), transverse, -1));
    const span = 2.6e7 * Math.sqrt(output) * Math.min(1.3, 1 / Math.sqrt(au));
    (i.uBase.value as THREE.Vector3).copy(p); (i.uUp.value as THREE.Vector3).set(direction.x, direction.y, direction.z);
    i.uHeight.value = span; i.uWidth.value = span * 0.09; i.uStrength.value = 0.33 * output * fade;
    this.group.children.forEach((c, k) => { c.renderOrder = order + 0.5 + k * 0.01; });
  }

  private buildGrid(r: Vec3, v: Vec3, mu: number, au: number): void {
    const oldest = MAX_AGE_DAYS * Math.min(1, 0.35 + au * 0.5) * DAY_S;
    for (let a = 0; a < AGES; a++) {
      const tau = ((a / (AGES - 1)) ** 2) * oldest;
      const past = tau > 0 ? propagateKepler({ r, v }, mu, -tau) : { r, v };
      for (let b = 0; b < BETAS; b++) {
        const beta = 0.02 + 1.1 * (b / (BETAS - 1)) ** 1.6;
        const now = tau > 0 ? drift(past.r, past.v, mu * (1 - beta), tau) : r;
        const o = (b * AGES + a) * 4;
        this.grid[o] = (now.x - r.x) / GRID_UNIT; this.grid[o + 1] = (now.y - r.y) / GRID_UNIT; this.grid[o + 2] = (now.z - r.z) / GRID_UNIT; this.grid[o + 3] = 1;
      }
    }
    this.gridTexture.needsUpdate = true;
  }

  dispose(): void {
    for (const c of [this.coma, this.dust, this.ion]) { c.geometry.dispose(); c.material.dispose(); }
    this.gridTexture.dispose();
    this.group.removeFromParent();
  }
}

/** Движение частицы; при β ≥ 1 свет отталкивает её сильнее, чем притягивает Солнце. */
function drift(r: Vec3, v: Vec3, mu: number, dt: number): Vec3 {
  if (mu > 1) return propagateKepler({ r, v }, mu, dt).r;
  let p = r; let u = v; const steps = 24; const h = dt / steps;
  for (let k = 0; k < steps; k++) {
    p = addScaled(p, u, h / 2);
    u = addScaled(u, p, (-mu * h) / length(p) ** 3);
    p = addScaled(p, u, h / 2);
  }
  return p;
}

export class Comets {
  readonly group = new THREE.Group();
  private readonly tails = new Map<string, CometTail>();

  update(frame: FrameContext, order: (id: string) => number): void {
    const sun = frame.byId.get('sun');
    const alive = new Set<string>();
    if (sun) for (const body of frame.bodies) {
      if (body.spec.kind !== 'comet') continue;
      alive.add(body.id);
      let tail = this.tails.get(body.id);
      if (!tail) { tail = new CometTail(INFO.get(body.id) ?? DEFAULT_INFO, body.id); this.tails.set(body.id, tail); this.group.add(tail.group); }
      tail.update(body, sun, frame, order(body.id));
    }
    for (const [id, tail] of this.tails) if (!alive.has(id)) { tail.dispose(); this.tails.delete(id); }
  }

  dispose(): void { for (const t of this.tails.values()) t.dispose(); this.tails.clear(); }
}
