/**
 * Сцена: связывает снимок физики с отрисовкой. Мир задан в километрах и сдвинут так, что камера
 * всегда находится в начале координат: двойная точность сохраняется до последней матрицы.
 */
import * as THREE from 'three';
import { AU_KM, C2, DEFAULT_FOV_DEG, GM_SUN, SCENE_FAR_KM, SCENE_NEAR_KM, TARGET_FPS } from '../constants';
import { bodyMatrix } from '../core/Rotation';
import type { BodySpec, CollisionReport, Snapshot } from '../core/types';
import type { SettingsStore } from '../app/Settings';
import { CATALOG_BY_ID } from '../data/bodies';
import { STYLE_VISUALS, VISUALS, type BodyVisual, type SurfaceStyle } from '../data/visuals';
import { clamp, conjugate, dot, hashString, length, rotateByQuat, sub, type Quat, type Vec3 } from '../utils/math';
import { createLogger, describeError } from '../utils/logger';
import { Comets } from './Comets';
import { Effects } from './Effects';
import type { FrameContext, RenderBody } from './frame';
import { computeLighting, starColor } from './Lighting';
import { Magnetospheres } from './Magnetosphere';
import { Orbits } from './Orbits';
import { PlanetRenderer, type RenderServices } from './PlanetRenderer';
import { PostProcessing, type Flare, type Lens } from './PostProcessing';
import { ProceduralMaps } from './ProceduralMaps';
import { bandRings, saturnRings, type RingTextures } from './RingTextures';
import { shared } from './shared';
import { SmallBodies } from './SmallBodies';
import { StarRenderer } from './StarRenderer';
import { Starfield } from './Starfield';
import { TerrainPatch, terrainHeight } from './Terrain';
import { TextureLibrary } from './TextureLibrary';

const log = createLogger('Сцена');

/** Поза камеры в барицентрической системе. */
export interface CameraPose { position: Vec3; orientation: Quat; /** Угол обзора по вертикали, рад. */ fov: number; /** Половина высоты кадра в км для ортографической проекции. */ orthoHeight: number | null }

export interface FrameStats { calls: number; triangles: number; textures: number; memoryMb: number; scale: number }

const NEAR_LIGHT = { sunDir: { x: 1, y: 0, z: 0 }, sunAngle: 0.005, sunColor: [1, 1, 1] as const, sunDistance: AU_KM, occluders: [], shineDir: { x: 1, y: 0, z: 0 }, shineColor: [0, 0, 0] as const };
/** Яркость, к которой приводится освещённая поверхность цели. */
const KEY_VALUE = 0.62;
/** Показатель сжатия различий альбедо: тёмный Фобос остаётся темнее Энцелада, но виден. */
const ALBEDO_ADAPTATION = 0.72;
/** Альбедо для экспозиции тел, чья карта хранит истинный цвет (Земля). */
const EARTH_KEY_ALBEDO = 0.2;
const NIGHT_BOOST = 5;
const MIN_LENS_PIXELS = 0.15;
const MAX_LENS = 4;
const ADAPT_LOW = 0.8;
const ADAPT_HIGH = 0.95;
/** Наблюдатель над облаками планеты-гиганта, км над уровнем 1 бар. */
const GAS_GIANT_VIEW_KM = 45;

/** Облик тела: из каталога, унаследованный или по стилю поверхности. */
export function visualFor(spec: BodySpec): BodyVisual {
  const source = spec.appearance ?? spec.id;
  if (VISUALS[source]) return VISUALS[source];
  if (spec.kind === 'comet') return { ...STYLE_VISUALS.nucleus, seed: hashString(spec.id) % 1000 };
  const style = (source in STYLE_VISUALS ? source : spec.kind === 'planet' ? 'rocky' : 'cratered') as SurfaceStyle;
  return { ...STYLE_VISUALS[style], seed: hashString(spec.id) % 1000 };
}

export function axesFor(spec: BodySpec): [number, number, number] {
  const c = CATALOG_BY_ID.get(spec.appearance ?? spec.id);
  if (!c) return [spec.radius, spec.radius, spec.radius];
  const k = spec.radius / c.radius;
  return [c.axes[0] * k, c.axes[1] * k, c.axes[2] * k];
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly textures: TextureLibrary;
  readonly starfield: Starfield;
  readonly orbits = new Orbits();
  readonly effects = new Effects();
  readonly smallBodies = new SmallBodies();
  private readonly scene = new THREE.Scene();
  private readonly perspective = new THREE.PerspectiveCamera(DEFAULT_FOV_DEG, 1, SCENE_NEAR_KM, SCENE_FAR_KM);
  private readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -SCENE_FAR_KM, SCENE_FAR_KM);
  private readonly post: PostProcessing;
  private readonly comets = new Comets();
  private readonly magnetospheres = new Magnetospheres();
  private readonly procedural: ProceduralMaps;
  private readonly terrain: TerrainPatch;
  /** Наблюдатель на поверхности: подробная местность строится вокруг этой точки. */
  observer: { id: string; lon: number; lat: number } | null = null;
  private readonly planets = new Map<string, PlanetRenderer>();
  private readonly stars = new Map<string, StarRenderer>();
  private readonly sunLight = new THREE.DirectionalLight('#ffffff', 1);
  private readonly ringTextures = new Map<string, RingTextures>();
  private saturn: RingTextures | null = null;
  private environment: THREE.Texture | null = null;
  private bodies: RenderBody[] = [];
  private byId = new Map<string, RenderBody>();
  private specs: BodySpec[] = [];
  private exposure = 1;
  private scaleFactor = 1;
  private slowFrames = 0;
  private fastFrames = 0;
  /** Последний кадр: для выбора тел мышью, подписей и инструментов. */
  frame: FrameContext | null = null;
  readonly stats: FrameStats = { calls: 0, triangles: 0, textures: 0, memoryMb: 0, scale: 1 };

  constructor(readonly canvas: HTMLCanvasElement, private readonly settings: SettingsStore) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', reversedDepthBuffer: true, preserveDrawingBuffer: false });
    if (!this.renderer.capabilities.reversedDepthBuffer) {
      // Без EXT_clip_control точность глубины обеспечивает логарифмический буфер.
      log.warn('Обратный буфер глубины недоступен, используется логарифмический');
      this.renderer.dispose();
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
    }
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, 1);
    this.textures = new TextureLibrary(this.renderer);
    this.starfield = new Starfield(this.textures);
    this.procedural = new ProceduralMaps(this.renderer);
    this.post = new PostProcessing(this.renderer);
    this.terrain = new TerrainPatch(this.scene);
    this.scene.matrixWorldAutoUpdate = true;
    this.scene.add(this.starfield.group, this.smallBodies.group, this.orbits.group, this.comets.group, this.magnetospheres.group, this.effects.group, this.sunLight, this.sunLight.target);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); log.error('Видеокарта потеряла контекст WebGL: перезагрузите страницу'); });
  }

  /** Загрузка каталогов и предварительных карт. */
  async load(report: (fraction: number, label: string) => void): Promise<void> {
    const names = new Set<string>(['sun', 'sky']);
    for (const v of Object.values(VISUALS)) for (const n of [v.albedo, v.night, v.clouds, v.hidden]) if (n) names.add(n);
    const guard = async (label: string, task: Promise<void>): Promise<void> => { try { await task; } catch (error) { log.error(`Не загружено: ${label}`, describeError(error)); } };
    let maps = 0; let extra = 0;
    const update = (label: string): void => report(maps * 0.7 + extra * 0.1, label);
    const step = async (label: string, task: Promise<void>): Promise<void> => { await guard(label, task); extra++; update(label); };
    await Promise.all([
      this.textures.preload([...names], (f) => { maps = f; update('карты поверхностей'); }),
      step('каталог звёзд', this.starfield.load()),
      step('орбиты астероидов', this.smallBodies.load()),
      step('кольца Сатурна', saturnRings().then((r) => { this.saturn = r; })),
    ]);
    const sky = this.starfield.environmentSource;
    if (sky) {
      // Освещение каменных обломков и кабины светом звёздного неба.
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      sky.mapping = THREE.EquirectangularReflectionMapping;
      this.environment = pmrem.fromEquirectangular(sky).texture;
      sky.mapping = THREE.UVMapping;
      this.scene.environment = this.environment;
      this.scene.environmentIntensity = 0.02;
      pmrem.dispose();
    }
  }

  // ─── Тела ─────────────────────────────────────────────────────────────────
  setBodies(specs: BodySpec[]): void {
    const previous = new Map(this.specs.map((s) => [s.id, s]));
    this.specs = specs;
    const alive = new Set(specs.map((s) => s.id));
    const stale = (id: string): boolean => {
      const now = specs.find((s) => s.id === id); const old = previous.get(id);
      return !now || !old || now.radius !== old.radius || now.kind !== old.kind || now.appearance !== old.appearance || now.color !== old.color || now.temperature !== old.temperature;
    };
    for (const [id, p] of this.planets) if (!alive.has(id) || stale(id)) { p.dispose(); this.planets.delete(id); }
    for (const [id, s] of this.stars) if (!alive.has(id) || stale(id)) { s.dispose(); this.stars.delete(id); }
    this.bodies = specs.map((spec) => {
      const old = this.byId.get(spec.id);
      return {
        id: spec.id, spec, visual: visualFor(spec), axes: axesFor(spec), position: old?.position ?? { x: 0, y: 0, z: 0 }, velocity: old?.velocity ?? { x: 0, y: 0, z: 0 },
        matrix: old?.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1], relative: { x: 0, y: 0, z: 0 }, distance: 1, pixels: 0, visible: true, lighting: old?.lighting ?? NEAR_LIGHT,
      } satisfies RenderBody;
    });
    this.byId = new Map(this.bodies.map((b) => [b.id, b]));
  }

  /** Перенос снимка физики в объекты кадра. */
  applySnapshot(snapshot: Snapshot): void {
    if (snapshot.states.length !== this.bodies.length * 6) return;
    for (const { index, spin } of snapshot.spins ?? []) if (this.bodies[index]) this.bodies[index].spec.spin = spin;
    const s = snapshot.states;
    this.bodies.forEach((b, i) => {
      const o = i * 6;
      b.position = { x: s[o], y: s[o + 1], z: s[o + 2] };
      b.velocity = { x: s[o + 3], y: s[o + 4], z: s[o + 5] };
      if (b.spec.kind !== 'fragment') b.matrix = bodyMatrix(b.spec.id, snapshot.time, b.spec.spin);
    });
    computeLighting(this.bodies);
  }

  body(id: string | null): RenderBody | undefined { return id ? this.byId.get(id) : undefined; }
  get all(): readonly RenderBody[] { return this.bodies; }

  impact(report: CollisionReport): void { this.effects.trigger(report, this.byId.get(report.targetId)); this.planets.get(report.targetId); }

  private views(body: RenderBody): PlanetRenderer | StarRenderer {
    const isStar = body.spec.kind === 'star';
    const existing = isStar ? this.stars.get(body.id) : this.planets.get(body.id);
    if (existing) return existing;
    if (isStar) { const s = new StarRenderer(body, this.textures); this.stars.set(body.id, s); this.scene.add(s.group); return s; }
    const services: RenderServices = { textures: this.textures, procedural: this.procedural, rings: (b) => this.rings(b) };
    const p = new PlanetRenderer(body, services);
    this.planets.set(body.id, p); this.scene.add(p.group);
    return p;
  }

  private rings(body: RenderBody): RingTextures | null {
    const spec = body.visual.rings;
    if (!spec) return null;
    if (spec.profile === 'saturn') return this.saturn;
    let t = this.ringTextures.get(body.id);
    if (!t) { t = bandRings(spec); this.ringTextures.set(body.id, t); }
    return t;
  }

  // ─── Кадр ─────────────────────────────────────────────────────────────────
  render(pose: CameraPose, time: number, dt: number, simDt: number, selectedId: string | null, trailedIds: ReadonlySet<string>, output: THREE.WebGLRenderTarget | null = null): void {
    const g = this.settings.graphics; const overlays = this.settings.overlays;
    this.resize();
    const width = this.canvas.width; const height = this.canvas.height;
    const camera = this.placeCamera(pose, width / height);
    this.adaptExposure(pose, selectedId, dt);
    const pixelAngle = pose.orthoHeight !== null ? (2 * pose.orthoHeight) / height : (2 * Math.tan(pose.fov / 2)) / height;
    const frame: FrameContext = {
      time, dt, simDt, bodies: this.bodies, byId: this.byId, camera, cameraPosition: pose.position, pixelAngle, orthographic: pose.orthoHeight !== null, width, height, exposure: this.exposure, settings: g, selectedId,
    };
    this.frame = frame;
    this.project(frame, pose);
    computeLighting(this.bodies);
    shared.uExposure.value = this.exposure;
    shared.uDirectOutput.value = this.renderer.xr.isPresenting ? 1 : 0;
    shared.uTime.value = (performance.now() / 1000) % 3600;
    this.textures.maxWidth = g.textureSize;
    this.textures.update(dt);
    // Прозрачные слои рисуются от дальних тел к ближним.
    const order = new Map<string, number>();
    [...this.bodies].filter((b) => b.spec.kind !== 'fragment').sort((a, b) => b.distance - a.distance).forEach((b, k) => order.set(b.id, k + 1));
    for (const b of this.bodies) {
      if (b.spec.kind === 'fragment') continue;
      const existing = b.spec.kind === 'star' ? this.stars.get(b.id) : this.planets.get(b.id);
      if (!existing && (!b.visible || b.pixels <= 0.4) && !(b.visual.rings && b.pixels > 0.2)) continue;
      if (existing && !b.visible) { existing.group.visible = false; continue; }
      this.views(b).update(b, frame, order.get(b.id)!);
    }
    this.updateTerrain(frame);
    const rank = (id: string): number => order.get(id) ?? 0;
    this.starfield.setGrid(overlays.grid);
    this.starfield.update(frame, this.glare(frame));
    const sun = this.byId.get('sun') ?? null;
    this.smallBodies.update(frame, sun?.relative ?? null, sun?.spec.mu ?? GM_SUN);
    this.orbits.update(frame, overlays, trailedIds);
    this.comets.update(frame, rank);
    this.magnetospheres.update(frame, rank);
    this.effects.update(frame);
    this.aimSunLight(frame, selectedId);

    this.renderer.info.reset();
    if (this.renderer.xr.isPresenting) { this.renderer.setRenderTarget(null); this.renderer.clear(); this.renderer.render(this.scene, camera); }
    else {
      this.post.resize(width, height, g.antialias);
      this.post.render(this.scene, {
        settings: g, camera, cameraPosition: pose.position, orientation: pose.orientation, lenses: g.lensing ? this.lenses(frame, pose) : [], flare: this.flare(frame, pose),
        focusDistance: Math.max(1e-3, this.focusDistance(selectedId)),
      }, output);
    }
    const info = this.renderer.info;
    Object.assign(this.stats, { calls: info.render.calls, triangles: info.render.triangles, textures: info.memory.textures, memoryMb: Math.round(this.textures.memoryBytes / 1e6), scale: this.scaleFactor });
  }

  private updateTerrain(frame: FrameContext): void {
    const o = this.observer; const body = o ? this.byId.get(o.id) : undefined; const planet = o ? this.planets.get(o.id) : undefined;
    if (!o || !body || !planet) { this.terrain.hide(); return; }
    const name = body.visual.heights;
    const field = name ? this.textures.heightField(name) : undefined;
    if (name && !field) void this.textures.loadHeights(name);
    this.terrain.show(planet, body, o.lon, o.lat, field, frame);
  }

  /** Высота местности по направлению в осях тела, км. */
  terrainAt(body: RenderBody, direction: Vec3): number {
    if (body.visual.lambert === 1) return GAS_GIANT_VIEW_KM;
    const name = body.visual.heights;
    return terrainHeight(body, direction, name ? this.textures.heightField(name) : undefined, this.settings.graphics.relief);
  }

  /** Сброс истории кадров после скачка камеры или времени. */
  resetHistory(): void { this.post.reset = true; }

  private focusDistance(selectedId: string | null): number {
    const b = this.body(selectedId);
    return b ? Math.max(b.distance - b.spec.radius, b.spec.radius * 0.01) : 1e6;
  }

  private placeCamera(pose: CameraPose, aspect: number): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    if (pose.orthoHeight !== null) {
      const c = this.orthographic; const h = pose.orthoHeight;
      c.left = -h * aspect; c.right = h * aspect; c.top = h; c.bottom = -h;
      c.quaternion.set(pose.orientation.x, pose.orientation.y, pose.orientation.z, pose.orientation.w);
      c.updateProjectionMatrix(); c.updateMatrixWorld();
      return c;
    }
    const c = this.perspective;
    c.fov = (pose.fov * 180) / Math.PI; c.aspect = aspect;
    c.position.set(0, 0, 0);
    c.quaternion.set(pose.orientation.x, pose.orientation.y, pose.orientation.z, pose.orientation.w);
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    return c;
  }

  /** Положение относительно камеры, видимый размер, отсечение по кадру и взаимному перекрытию. */
  private project(frame: FrameContext, pose: CameraPose): void {
    const inverse = conjugate(pose.orientation);
    const aspect = frame.width / frame.height;
    const diagonal = Math.atan(Math.tan(pose.fov / 2) * Math.hypot(1, aspect));
    for (const b of this.bodies) {
      b.relative = sub(b.position, frame.cameraPosition);
      b.distance = Math.max(length(b.relative), 1e-6);
      if (frame.orthographic) { b.pixels = b.spec.radius / frame.pixelAngle; b.visible = true; continue; }
      const angular = Math.asin(Math.min(1, b.spec.radius / b.distance));
      b.pixels = Math.tan(Math.min(angular, 1.5)) / frame.pixelAngle;
      const reach = Math.max(b.axes[0], b.visual.rings?.outer ?? 0, b.spec.radius * 1.25) * 1.1;
      const local = rotateByQuat(inverse, b.relative);
      const off = Math.acos(clamp(-local.z / b.distance, -1, 1));
      b.visible = off - Math.asin(Math.min(1, reach / b.distance)) < diagonal;
    }
    if (frame.orthographic) return;
    // Перекрытие: тело целиком внутри конуса более близкого непрозрачного тела не рисуется.
    const big = this.bodies.filter((b) => b.visible && b.pixels > 12);
    for (const b of this.bodies) {
      if (!b.visible || b.visual.rings) continue;
      const mine = Math.asin(Math.min(1, b.spec.radius * 1.3 / b.distance));
      for (const o of big) {
        if (o === b || o.distance >= b.distance) continue;
        const theirs = Math.asin(Math.min(1, (Math.min(...o.axes) * 0.98) / o.distance));
        if (theirs <= mine) continue;
        if (Math.acos(clamp(dot(o.relative, b.relative) / (o.distance * b.distance), -1, 1)) + mine < theirs) { b.visible = false; break; }
      }
    }
  }

  /** Экспозиция подстраивается под освещённость и альбедо выбранного тела. */
  private adaptExposure(pose: CameraPose, selectedId: string | null, dt: number): void {
    const target = this.body(selectedId);
    let flux: number; let albedo = 0.3; let boost = 1;
    if (target && target.spec.kind !== 'star') {
      flux = target.lighting.sunColor[1] || 1e-3;
      albedo = Math.max(target.visual.reflectance || EARTH_KEY_ALBEDO, 0.04);
      const toCamera = sub(pose.position, target.position); const d = length(toCamera);
      const phase = dot(toCamera, target.lighting.sunDir) / Math.max(d, 1e-6);
      // На ночной стороне глаз привыкает к темноте.
      boost = 1 + (NIGHT_BOOST - 1) * clamp((-phase - 0.55) / 0.4, 0, 1) * clamp(3 - d / target.spec.radius, 0, 1);
    } else {
      const sun = this.byId.get('sun'); const d = sun ? length(sub(sun.position, pose.position)) / AU_KM : 1;
      flux = 1 / Math.max(d * d, 1e-4);
      flux = clamp(flux, 2e-4, 4);
    }
    const wanted = (KEY_VALUE / (flux * albedo ** ALBEDO_ADAPTATION)) * boost * 2 ** this.settings.graphics.exposure;
    const rate = 1 - Math.exp(-dt * 2.5);
    this.exposure = Math.exp(Math.log(this.exposure) + (Math.log(wanted) - Math.log(this.exposure)) * (dt > 0 ? rate : 1));
  }

  /** Доля кадра, занятая ярким диском: приглушает звёзды. */
  private glare(frame: FrameContext): number {
    let sum = 0;
    const area = frame.width * frame.height;
    for (const b of frame.bodies) if (b.visible && b.pixels > 8 && !frame.orthographic) sum += Math.min(1, (Math.PI * b.pixels ** 2) / area) * (b.spec.kind === 'star' ? 4 : 0.8);
    return Math.min(sum, 3);
  }

  private toScreen(frame: FrameContext, pose: CameraPose, p: Vec3): { x: number; y: number; ahead: boolean } {
    const v = rotateByQuat(conjugate(pose.orientation), p);
    const tan = Math.tan(pose.fov / 2);
    return { x: 0.5 + v.x / (-v.z * tan * (frame.width / frame.height)) / 2, y: 0.5 + v.y / (-v.z * tan) / 2, ahead: v.z < 0 };
  }

  private flare(frame: FrameContext, pose: CameraPose): Flare | null {
    if (frame.orthographic) return null;
    const star = frame.bodies.filter((b) => b.spec.kind === 'star' && b.spec.appearance !== 'blackhole').sort((a, b) => b.pixels - a.pixels)[0];
    if (!star) return null;
    const s = this.toScreen(frame, pose, star.relative);
    if (!s.ahead || s.x < -0.1 || s.x > 1.1 || s.y < -0.1 || s.y > 1.1) return null;
    // Доля диска, не закрытая телами.
    let open = 1; const angle = Math.asin(Math.min(1, star.spec.radius / star.distance));
    for (const b of frame.bodies) {
      if (b === star || b.distance >= star.distance || b.spec.kind === 'fragment') continue;
      const r = Math.asin(Math.min(1, b.spec.radius / b.distance)); const gap = Math.acos(clamp(dot(b.relative, star.relative) / (b.distance * star.distance), -1, 1));
      open *= 1 - clamp((r + angle - gap) / Math.max(2 * Math.min(r, angle), 1e-9), 0, 1);
    }
    const size = star.pixels / frame.height;
    const color = new THREE.Color(...starColor(star.spec.temperature ?? 5772).map((c) => 0.6 + 0.4 * Math.min(c, 1.6)) as [number, number, number]);
    return { x: s.x, y: s.y, strength: open * clamp(1.1 - size * 6, 0, 1) * clamp(size * 900, 0.15, 1), color };
  }

  private lenses(frame: FrameContext, pose: CameraPose): Lens[] {
    const gain = this.settings.graphics.lensingGain; const tan = 2 * Math.tan(pose.fov / 2);
    const out: Lens[] = [];
    for (const b of frame.bodies) {
      if (b.spec.mu < 1e6 || !b.visible) continue;
      const rs = (2 * b.spec.mu) / C2;
      // Источники — звёзды на бесконечности: θE = √(2·rs/D).
      const einstein = Math.sqrt((2 * rs) / b.distance) * Math.sqrt(gain);
      const hole = b.spec.appearance === 'blackhole';
      const pixels = einstein / frame.pixelAngle;
      if (pixels < MIN_LENS_PIXELS || (!hole && b.pixels > pixels * 60)) continue;
      const s = this.toScreen(frame, pose, b.relative);
      if (!s.ahead) continue;
      out.push({ x: s.x, y: s.y, einstein: einstein / tan, shadow: hole ? (2.6 * rs) / b.distance / tan : 0, distance: b.distance });
    }
    return out.sort((a, b) => b.einstein - a.einstein).slice(0, MAX_LENS);
  }

  /** Свет для обычных материалов (глыбы, кабина). */
  private aimSunLight(frame: FrameContext, selectedId: string | null): void {
    const target = this.body(selectedId); const sun = this.byId.get('sun');
    const dir = target?.lighting.sunDir ?? (sun ? sub(sun.position, frame.cameraPosition) : { x: 1, y: 0, z: 0 });
    const l = Math.max(length(dir), 1e-9);
    this.sunLight.position.set(dir.x / l, dir.y / l, dir.z / l);
    this.sunLight.intensity = Math.min(12, Math.PI * 1.4 * (target?.lighting.sunColor[1] ?? 1) * this.exposure);
  }

  // ─── Размер и служебное ───────────────────────────────────────────────────
  private resize(): void {
    if (this.renderer.xr.isPresenting) return;
    const g = this.settings.graphics;
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * g.resolutionScale * this.scaleFactor;
    const w = Math.max(2, Math.round(this.canvas.clientWidth * ratio)); const h = Math.max(2, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.renderer.setSize(w, h, false); this.post.reset = true; }
  }

  /** Удерживает целевую частоту кадров изменением разрешения. */
  adaptResolution(fps: number): void {
    if (!this.settings.graphics.adaptiveResolution) { this.scaleFactor = 1; return; }
    if (fps < TARGET_FPS * ADAPT_LOW) { this.slowFrames++; this.fastFrames = 0; } else if (fps > TARGET_FPS * ADAPT_HIGH) { this.fastFrames++; this.slowFrames = 0; }
    if (this.slowFrames >= 3 && this.scaleFactor > 0.55) { this.scaleFactor = Math.max(0.5, this.scaleFactor * 0.88); this.slowFrames = 0; }
    if (this.fastFrames >= 12 && this.scaleFactor < 1) { this.scaleFactor = Math.min(1, this.scaleFactor * 1.06); this.fastFrames = 0; }
  }

  /** Экранные координаты точки мира в пикселях CSS. */
  screenPosition(world: Vec3): { x: number; y: number; ahead: boolean } | null {
    const f = this.frame;
    if (!f) return null;
    const p = new THREE.Vector3(world.x - f.cameraPosition.x, world.y - f.cameraPosition.y, world.z - f.cameraPosition.z).applyMatrix4(f.camera.matrixWorldInverse);
    const ahead = p.z < 0 || f.orthographic;
    p.applyMatrix4(f.camera.projectionMatrix);
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight, ahead };
  }

  /** Сцена для экспорта в glTF и USD. */
  get root(): THREE.Scene { return this.scene; }

  dispose(): void {
    for (const p of this.planets.values()) p.dispose();
    for (const s of this.stars.values()) s.dispose();
    this.comets.dispose(); this.magnetospheres.dispose(); this.effects.dispose(); this.orbits.dispose(); this.smallBodies.dispose(); this.procedural.dispose(); this.terrain.dispose(); this.post.dispose(); this.textures.clear();
    this.environment?.dispose();
    this.renderer.dispose();
  }
}
