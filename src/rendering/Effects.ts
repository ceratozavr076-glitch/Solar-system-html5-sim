/**
 * Зрелищная часть столкновений: вспышка, ударная волна, завеса выбросов, осколки; метеоры в атмосфере Земли.
 * Объекты берутся из пулов: во время полёта новых буферов не создаётся.
 */
import * as THREE from 'three';
import { JOULES_PER_MEGATON, MAX_ACTIVE_FRAGMENTS } from '../constants';
import type { CollisionReport } from '../core/types';
import { add, addScaled, clamp, createRandom, cross, dot, length, mulMatVec, normalize, randomDirection, scale, sub, transpose, type Vec3 } from '../utils/math';
import type { FrameContext, RenderBody } from './frame';
import { rockGeometry } from './SmallBodies';
import blastFrag from './Shaders/blast.frag.glsl?raw';
import ejectaFrag from './Shaders/ejecta.frag.glsl?raw';
import ejectaVert from './Shaders/ejecta.vert.glsl?raw';
import flashFrag from './Shaders/flash.frag.glsl?raw';
import glowVert from './Shaders/glow.vert.glsl?raw';
import meteorFrag from './Shaders/meteor.frag.glsl?raw';
import meteorVert from './Shaders/meteor.vert.glsl?raw';
import shellVert from './Shaders/shell.vert.glsl?raw';
import { ADDITIVE, fragment, shaderMaterial } from './shared';

type ShaderMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** Длительность показа удара, с реального времени. */
const EFFECT_SECONDS = 16;
const IMPACT_POOL = 4;
const EJECTA_PARTICLES = 6000;
const METEOR_POOL = 24;
const METEOR_HEIGHT_KM = 105;
const METEOR_RANGE_KM = 1400;
const MAX_METEOR_ALTITUDE_KM = 3000;
/** Спорадический фон, метеоров в секунду в поле зрения (усилен для наглядности). */
const METEOR_RATE = 0.35;
/** Потоки: день года максимума, полуширина в сутках, усиление. */
const SHOWERS: readonly (readonly [day: number, width: number, gain: number])[] = [[3, 1, 6], [112, 2, 2], [126, 4, 3], [211, 5, 2], [224, 3, 8], [295, 4, 2.5], [321, 2, 2], [348, 2, 9]];

interface Impact {
  group: THREE.Group; flash: ShaderMesh; blast: ShaderMesh; ejecta: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  active: boolean; age: number; targetId: string; local: Vec3; localDirection: Vec3; report: CollisionReport | null;
}
interface Meteor { mesh: ShaderMesh; active: boolean; age: number; life: number; start: Vec3; velocity: Vec3; light: number }

export class Effects {
  readonly group = new THREE.Group();
  private readonly impacts: Impact[] = [];
  private readonly meteors: Meteor[] = [];
  private readonly fragments: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly sparks: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly firstSeen = new Map<string, number>();
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly random = createRandom(20190715);
  private meteorDebt = 0;

  constructor() {
    for (let i = 0; i < IMPACT_POOL; i++) this.impacts.push(this.createImpact(i));
    const streak = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    for (let i = 0; i < METEOR_POOL; i++) {
      const mesh = new THREE.Mesh(streak, shaderMaterial({ vertexShader: meteorVert, fragmentShader: fragment(meteorFrag), ...ADDITIVE, side: THREE.DoubleSide,
        uniforms: { uHead: { value: new THREE.Vector3() }, uTail: { value: new THREE.Vector3() }, uWidth: { value: 1 }, uLight: { value: 0 }, uColor: { value: new THREE.Color('#5dff9a') } } }));
      mesh.frustumCulled = false; mesh.visible = false;
      this.group.add(mesh);
      this.meteors.push({ mesh, active: false, age: 0, life: 1, start: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, light: 1 });
    }
    this.fragments = new THREE.InstancedMesh(rockGeometry(11, 2), new THREE.MeshStandardMaterial({ roughness: 0.95, emissive: '#ffffff', emissiveIntensity: 0 }), MAX_ACTIVE_FRAGMENTS);
    this.fragments.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ACTIVE_FRAGMENTS * 3), 3);
    this.fragments.count = 0; this.fragments.frustumCulled = false;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_ACTIVE_FRAGMENTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(MAX_ACTIVE_FRAGMENTS * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.sparks = new THREE.Points(g, shaderMaterial({
      vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nattribute vec4 tint; varying vec3 vColor; void main() { vColor = tint.rgb; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_PointSize = tint.a;\n#include <logdepthbuf_vertex>\n}',
      fragmentShader: fragment('#include <logdepthbuf_pars_fragment>\nvarying vec3 vColor; void main() {\n#include <logdepthbuf_fragment>\nvec2 p = gl_PointCoord * 2.0 - 1.0; float r = dot(p, p); if (r > 1.0) discard; gl_FragColor = finish(vColor * exp(-r * 2.5), 1.0); }'),
      ...ADDITIVE,
    }));
    this.sparks.frustumCulled = false; this.sparks.renderOrder = 9000;
    this.group.add(this.fragments, this.sparks);
  }

  private createImpact(seed: number): Impact {
    const group = new THREE.Group(); group.visible = false;
    const flash = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shaderMaterial({ vertexShader: glowVert, fragmentShader: fragment(flashFrag), ...ADDITIVE, uniforms: { uColor: { value: new THREE.Color(1, 0.85, 0.62) }, uStrength: { value: 0 }, uSize: { value: 1 } } }));
    const blast = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), shaderMaterial({ vertexShader: shellVert, fragmentShader: fragment(blastFrag), ...ADDITIVE,
      uniforms: { uImpact: { value: new THREE.Vector3(1, 0, 0) }, uFront: { value: 0 }, uWidth: { value: 0.01 }, uGlow: { value: 0 }, uFireball: { value: 0 }, uColor: { value: new THREE.Color(1, 0.72, 0.42) } } }));
    const rnd = createRandom(97 + seed);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(EJECTA_PARTICLES * 3), 3));
    geometry.setAttribute('seed', new THREE.BufferAttribute(Float32Array.from({ length: EJECTA_PARTICLES * 4 }, rnd), 4));
    const ejecta = new THREE.Points(geometry, shaderMaterial({ vertexShader: ejectaVert, fragmentShader: fragment(ejectaFrag), ...ADDITIVE,
      uniforms: {
        uOrigin: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3() }, uDownrange: { value: new THREE.Vector3() }, uCentre: { value: new THREE.Vector3() }, uCrater: { value: 1 }, uSpeed: { value: 1 }, uGravity: { value: 0.01 },
        uAge: { value: 0 }, uPlanet: { value: 1 }, uPixelAngle: { value: 1 }, uDuration: { value: 1 }, uColor: { value: new THREE.Color('#b5a48e') }, uLight: { value: 1 },
      } }));
    group.add(flash, blast, ejecta);
    group.children.forEach((c, k) => { c.frustumCulled = false; c.renderOrder = 8000 + seed * 10 + k; });
    this.group.add(group);
    return { group, flash, blast, ejecta, active: false, age: 0, targetId: '', local: { x: 1, y: 0, z: 0 }, localDirection: { x: 1, y: 0, z: 0 }, report: null };
  }

  /** Запуск эффекта удара; при нехватке места заменяется самый старый. */
  trigger(report: CollisionReport, target: RenderBody | undefined): void {
    const slot = this.impacts.find((i) => !i.active) ?? this.impacts.reduce((a, b) => (a.age > b.age ? a : b));
    slot.active = true; slot.age = 0; slot.targetId = report.targetId; slot.report = report;
    const toBody = target ? transpose(target.matrix) : null;
    const up = normalize(report.contact);
    slot.local = toBody ? mulMatVec(toBody, up) : up;
    slot.localDirection = toBody ? mulMatVec(toBody, report.direction) : report.direction;
    // Изотропное облако при разрушении не нуждается в кратерной завесе.
    slot.ejecta.visible = report.crater !== null || report.regime === 'erosion' || report.regime === 'partial-accretion';
  }

  get hasActiveImpact(): boolean { return this.impacts.some((i) => i.active); }

  update(frame: FrameContext): void {
    for (const i of this.impacts) if (i.active) this.updateImpact(i, frame);
    this.updateFragments(frame);
    this.updateMeteors(frame);
  }

  private updateImpact(i: Impact, frame: FrameContext): void {
    const body = frame.byId.get(i.targetId); const report = i.report!;
    i.age += frame.simDt === 0 ? 0 : frame.dt;
    if (!body || i.age > EFFECT_SECONDS) { i.active = false; i.group.visible = false; return; }
    i.group.visible = true;
    const t = i.age / EFFECT_SECONDS;
    const up = mulMatVec(body.matrix, i.local); const direction = mulMatVec(body.matrix, i.localDirection);
    const radius = body.spec.radius;
    const origin = addScaled(body.relative, up, radius);
    const size = report.crater ? report.crater.diameter : Math.min(report.impactorRadius * 3, radius);
    const megatons = report.energy / JOULES_PER_MEGATON;
    // Яркость вспышки растёт медленно: диапазон энергий ударов — двадцать порядков.
    const power = clamp(Math.log10(Math.max(megatons, 1e-3)) / 9 + 0.35, 0.2, 2.2);
    const f = i.flash.material.uniforms;
    i.flash.position.set(origin.x, origin.y, origin.z); i.flash.updateMatrixWorld();
    f.uSize.value = Math.max(size * (5 + 22 * t), length(origin) * frame.pixelAngle * 60 * power);
    f.uStrength.value = power * (Math.exp(-i.age * 2.2) * 9 + Math.exp(-i.age * 0.5) * 0.7);
    const b = i.blast.material.uniforms;
    i.blast.position.set(body.relative.x, body.relative.y, body.relative.z);
    i.blast.scale.setScalar(radius * 1.004); i.blast.updateMatrixWorld();
    (b.uImpact.value as THREE.Vector3).set(up.x, up.y, up.z);
    const reach = clamp((size / radius) * 14, 0.02, Math.PI);
    b.uFront.value = reach * (1 - Math.exp(-t * 3.2)); b.uWidth.value = Math.max(reach * 0.035 * (1 + 2 * t), (size / radius) * 0.25);
    b.uGlow.value = Math.exp(-t * 3.4) * power * (body.visual.atmosphere ? 1.5 : 0.35);
    b.uFireball.value = (size / radius) * (1.1 + 1.8 * t) * Math.exp(-t * 2.5);
    if (i.ejecta.visible) {
      const e = i.ejecta.material.uniforms;
      const gravity = (body.spec.mu / radius ** 2);
      // Время опускания завесы по масштабу кратера: √(D/g).
      const physical = 7 * Math.sqrt(size / Math.max(gravity, 1e-7));
      (e.uOrigin.value as THREE.Vector3).set(origin.x, origin.y, origin.z); (e.uUp.value as THREE.Vector3).set(up.x, up.y, up.z); (e.uCentre.value as THREE.Vector3).set(body.relative.x, body.relative.y, body.relative.z);
      const flat = normalize(addScaled(direction, up, -dot(direction, up)), normalize(cross(up, { x: 0.3, y: 0.5, z: 0.8 })));
      (e.uDownrange.value as THREE.Vector3).set(flat.x, flat.y, flat.z);
      e.uCrater.value = size; e.uGravity.value = gravity; e.uSpeed.value = Math.sqrt(gravity * size); e.uDuration.value = physical; e.uAge.value = t * physical; e.uPlanet.value = radius; e.uPixelAngle.value = frame.pixelAngle;
      e.uLight.value = 0.25 * Math.max(0.05, dot(up, body.lighting.sunDir)) * body.lighting.sunColor[1] * frame.exposure;
    }
  }

  private updateFragments(frame: FrameContext): void {
    let n = 0;
    const position = this.sparks.geometry.getAttribute('position') as THREE.BufferAttribute; const tint = this.sparks.geometry.getAttribute('tint') as THREE.BufferAttribute;
    const alive = new Set<string>();
    for (const b of frame.bodies) {
      if (b.spec.kind !== 'fragment' || n >= MAX_ACTIVE_FRAGMENTS) continue;
      alive.add(b.id);
      let seen = this.firstSeen.get(b.id);
      if (seen === undefined) { seen = frame.time; this.firstSeen.set(b.id, seen); }
      // Остывание излучением: крупные обломки светятся дольше.
      const age = Math.abs(frame.time - seen); const heat = Math.exp(-age / (1800 + 9000 * Math.cbrt(b.spec.radius)));
      this.dummy.position.set(b.relative.x, b.relative.y, b.relative.z);
      this.dummy.rotation.set(n * 1.3 + frame.time * 1e-3, n * 0.7 + frame.time * 7e-4, n);
      this.dummy.scale.setScalar(b.spec.radius);
      this.dummy.updateMatrix();
      this.fragments.setMatrixAt(n, this.dummy.matrix);
      this.fragments.setColorAt(n, this.color.set(b.spec.color ?? '#8a7f72').multiplyScalar(0.6));
      position.setXYZ(n, b.relative.x, b.relative.y, b.relative.z);
      const sunlit = 0.16 * Math.min(1.5, b.lighting.sunColor[1] * frame.exposure);
      const size = clamp(1.6 + 0.9 * Math.log10(1 + b.spec.radius) + 1.6 * heat, 1.6, 6);
      const fade = clamp(3.5 / Math.max(b.pixels, 0.5), 0, 1);
      tint.setXYZW(n, (sunlit + 2.4 * heat) * fade, (sunlit * 0.92 + 0.72 * heat * heat) * fade, (sunlit * 0.85 + 0.16 * heat ** 3) * fade, size);
      n++;
    }
    for (const id of this.firstSeen.keys()) if (!alive.has(id)) this.firstSeen.delete(id);
    this.fragments.count = n; this.fragments.instanceMatrix.needsUpdate = n > 0; if (this.fragments.instanceColor) this.fragments.instanceColor.needsUpdate = n > 0;
    this.sparks.geometry.setDrawRange(0, n); position.needsUpdate = n > 0; tint.needsUpdate = n > 0;
  }

  // ─── Метеоры ──────────────────────────────────────────────────────────────
  private updateMeteors(frame: FrameContext): void {
    const earth = frame.byId.get('earth');
    const altitude = earth ? earth.distance - earth.spec.radius : Infinity;
    if (earth && frame.settings.meteors && altitude < MAX_METEOR_ALTITUDE_KM) {
      this.meteorDebt += frame.dt * METEOR_RATE * showerGain(frame.time);
      while (this.meteorDebt >= 1) { this.meteorDebt--; this.spawnMeteor(earth); }
    }
    for (const m of this.meteors) {
      if (!m.active) continue;
      m.age += frame.dt;
      if (m.age > m.life || !earth) { m.active = false; m.mesh.visible = false; continue; }
      const head = add(earth.relative, addScaled(m.start, m.velocity, m.age));
      const tail = addScaled(head, m.velocity, -Math.min(m.age, 0.45));
      const u = m.mesh.material.uniforms;
      (u.uHead.value as THREE.Vector3).set(head.x, head.y, head.z); (u.uTail.value as THREE.Vector3).set(tail.x, tail.y, tail.z);
      u.uWidth.value = Math.max(0.12, length(head) * frame.pixelAngle * 3.2);
      u.uLight.value = m.light * Math.sin((m.age / m.life) * Math.PI);
    }
  }

  private spawnMeteor(earth: RenderBody): void {
    const slot = this.meteors.find((m) => !m.active);
    if (!slot) return;
    const camera = scale(earth.relative, -1); const up = normalize(camera);
    const spread = METEOR_RANGE_KM / earth.spec.radius;
    const place = normalize(addScaled(up, randomDirection(this.random), spread * (0.15 + 0.85 * this.random())));
    // Днём метеоры не видны.
    if (dot(place, earth.lighting.sunDir) > -0.05) return;
    const start = scale(place, earth.spec.radius + METEOR_HEIGHT_KM);
    const heading = normalize(sub(randomDirection(this.random), scale(place, 0.9 + 0.8 * this.random())));
    slot.start = start; slot.velocity = scale(heading, 22 + 45 * this.random()); slot.life = 0.35 + 0.9 * this.random() ** 2; slot.age = 0; slot.active = true; slot.light = 0.5 + 5 * this.random() ** 4;
    slot.mesh.visible = true; slot.mesh.renderOrder = 8500;
  }

  dispose(): void {
    for (const i of this.impacts) for (const o of [i.flash, i.blast, i.ejecta]) { o.geometry.dispose(); o.material.dispose(); }
    for (const m of this.meteors) { m.mesh.geometry.dispose(); m.mesh.material.dispose(); }
    this.fragments.geometry.dispose(); this.fragments.material.dispose(); this.fragments.dispose();
    this.sparks.geometry.dispose(); this.sparks.material.dispose();
  }
}

/** Усиление фона метеоров в дни известных потоков. */
export function showerGain(time: number): number {
  const day = (((time / 86400 + 0.5) % 365.2422) + 365.2422) % 365.2422;
  let gain = 1;
  for (const [peak, width, power] of SHOWERS) { const d = Math.min(Math.abs(day - peak), 365.2422 - Math.abs(day - peak)); gain += power * Math.exp(-((d / width) ** 2)); }
  return gain;
}
