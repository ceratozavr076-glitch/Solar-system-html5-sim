/** Отрисовка одного тела: поверхность, облака, атмосфера, сияния, кольца, выбросы. */
import * as THREE from 'three';
import { AU_KM, DAY_S, DEG, JULIAN_YEAR_S, MAX_SHADER_CRATERS, TWO_PI } from '../constants';
import type { Crater } from '../core/types';
import type { AtmosphereParams, PlumeSpec } from '../data/visuals';
import { dot, fromSpherical, length, mulMatVec, normalize, scale, transpose, type Vec3 } from '../utils/math';
import { computeAtmosphere, MULTI_SIZE, TRANSMITTANCE_HEIGHT, TRANSMITTANCE_WIDTH } from './AtmosphereModel';
import type { FrameContext, RenderBody } from './frame';
import { starColor } from './Lighting';
import type { ProceduralMaps, ProceduralSurface } from './ProceduralMaps';
import type { RingTextures } from './RingTextures';
import atmosphereFrag from './Shaders/atmosphere.frag.glsl?raw';
import atmosphereVert from './Shaders/atmosphere.vert.glsl?raw';
import auroraFrag from './Shaders/aurora.frag.glsl?raw';
import comaFrag from './Shaders/coma.frag.glsl?raw';
import glowVert from './Shaders/glow.vert.glsl?raw';
import cloudsFrag from './Shaders/clouds.frag.glsl?raw';
import planetFrag from './Shaders/planet.frag.glsl?raw';
import planetVert from './Shaders/planet.vert.glsl?raw';
import plumeFrag from './Shaders/plume.frag.glsl?raw';
import plumeVert from './Shaders/plume.vert.glsl?raw';
import ringsFrag from './Shaders/rings.frag.glsl?raw';
import ringsVert from './Shaders/rings.vert.glsl?raw';
import { ADDITIVE, BLACK, cubeSphere, fragment, shaderMaterial, toMatrix3, TRANSMISSIVE, WHITE, type Uniforms } from './shared';
import { heightTexture, mapInfo, type TextureLibrary } from './TextureLibrary';

/** Число ячеек на ребро куба для уровней детализации и порог радиуса в пикселях. */
const LOD_LEVELS: readonly (readonly [pixels: number, segments: number])[] = [[24, 8], [90, 20], [320, 48], [900, 96], [Infinity, 192]];
const SHELL_SEGMENTS = 48;
/** Полные карты загружаются, когда тело заметно на экране. */
const FULL_MAP_PIXELS = 70;
const DETAIL_PIXELS = 200;
const ATMOSPHERE_PIXELS = 4;
const RING_PIXELS = 1.5;
/** Остывание расплава в кратере, с. */
const CRATER_COOLING_S = 30 * DAY_S;
/** Облачный слой обгоняет поверхность, оборотов в секунду. */
/** Свечение лавовых озёр: размер ореола, км, и яркость при 1300 К. */
const LAVA_GLOW_KM = 70;
const LAVA_BRIGHTNESS = 1.1;
const CLOUD_DRIFT = 1 / (90 * DAY_S);
/** Ночные огни усилены: при дневной экспозиции настоящие огни не видны. */
const CITY_LIGHTS = 0.75;
/** Освещённость ночной стороны на экране. */
const NIGHT_FLOOR = 3.2e-3;

let geometries: THREE.BufferGeometry[] | null = null;
let shell: THREE.BufferGeometry | null = null;
const lodGeometry = (level: number): THREE.BufferGeometry => (geometries ??= LOD_LEVELS.map(([, n]) => cubeSphere(n)))[level];
const shellGeometry = (): THREE.BufferGeometry => (shell ??= cubeSphere(SHELL_SEGMENTS));

export interface RenderServices { textures: TextureLibrary; procedural: ProceduralMaps; rings: (body: RenderBody) => RingTextures | null }

const v3 = (): THREE.Vector3 => new THREE.Vector3();
const setVec = (out: THREE.Vector3, v: Vec3): THREE.Vector3 => out.set(v.x, v.y, v.z);

/** Uniform-переменные освещения, общие для слоёв одного тела. */
function lightingUniforms(): Uniforms {
  return {
    uToWorld: { value: new THREE.Matrix3() }, uSunDir: { value: v3() }, uSunAngle: { value: 0.005 }, uSunColor: { value: v3() },
    uOccluders: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }, uOccluderTint: { value: Array.from({ length: 4 }, v3) }, uOccluderCount: { value: 0 },
    uShineDir: { value: v3() }, uShineColor: { value: v3() }, uAmbient: { value: v3() },
  };
}

function floatTexture(data: Float32Array, width: number, height: number): THREE.DataTexture {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const t = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export class PlanetRenderer {
  readonly group = new THREE.Group();
  private readonly surface: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly light = lightingUniforms();
  private readonly air: Uniforms = {
    uSquash: { value: new THREE.Vector3(1, 1, 1) }, uCamera: { value: v3() },
    uAtmosphere: { value: { ground: 1, top: 2 } }, uTransmittance: { value: WHITE }, uMultiScatter: { value: BLACK },
  };
  private atmosphere: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private clouds: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private aurora: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private rings: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private plumes: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; lava: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null; spec: PlumeSpec; direction: Vec3 }[] = [];
  private procedural: ProceduralSurface | null = null;
  private heights: THREE.Texture | null = null;
  private heightsRequested = false;
  private readonly owned: { dispose(): void }[] = [];
  private airParams: AtmosphereParams | null = null;
  /** Расплав поверхности после гигантского удара: 1 сразу после удара, 0 — застывшая кора. */
  molten = 0;

  constructor(private body: RenderBody, private readonly services: RenderServices) {
    const { visual, axes } = body;
    const radius = axes[0];
    this.surface = new THREE.Mesh(lodGeometry(0), this.createSurfaceMaterial());
    this.surface.matrixAutoUpdate = false;
    this.group.add(this.surface);
    if (visual.atmosphere) this.createAtmosphere(visual.atmosphere, radius);
    if (visual.clouds) this.createClouds(radius);
    if (visual.aurora) this.createAurora(radius);
    if (visual.rings) this.createRings();
    for (const spec of visual.plumes ?? []) this.createPlume(spec);
    for (const child of this.group.children) child.frustumCulled = false;
  }

  private createSurfaceMaterial(): THREE.ShaderMaterial {
    const { visual, axes, spec } = this.body;
    const material = shaderMaterial({
      vertexShader: planetVert, fragmentShader: fragment(planetFrag, { ocean: true }),
      uniforms: {
        ...this.light, ...this.air,
        uAxes: { value: new THREE.Vector3(...axes) }, uHeightMap: { value: BLACK }, uHeightScale: { value: 0 }, uHasHeight: { value: 0 },
        uCraterCount: { value: 0 }, uCraters: { value: Array.from({ length: MAX_SHADER_CRATERS }, () => new THREE.Vector4()) },
        uCraterInfo: { value: Array.from({ length: MAX_SHADER_CRATERS }, () => new THREE.Vector4()) },
        uAlbedoMap: { value: BLACK }, uLowMap: { value: WHITE }, uAlbedoReady: { value: 0 }, uAlbedoScale: { value: new THREE.Vector3(1, 1, 1) },
        uNormalMap: { value: BLACK }, uHasNormal: { value: 0 }, uSlopeGain: { value: 1 }, uReliefScale: { value: 1 },
        uBumpFromAlbedo: { value: visual.bump ?? 0 }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 512) },
        uRoughness: { value: visual.roughness }, uMetallic: { value: visual.metallic ?? 0 }, uSpecular: { value: visual.specular ?? 0.35 }, uLambertShare: { value: visual.lambert },
        uDetail: { value: visual.detail ?? 0 }, uRadius: { value: spec.radius }, uSaturation: { value: visual.saturation ?? 1 },
        uWaterMap: { value: BLACK }, uHasWater: { value: 0 }, uWind: { value: 7 }, uNightMap: { value: BLACK }, uHasNight: { value: 0 }, uNightStrength: { value: 0 },
        uCloudMap: { value: BLACK }, uHasClouds: { value: 0 }, uCloudShift: { value: 0 }, uCloudHeight: { value: 7 }, uSeaIce: { value: new THREE.Vector2(2, 2) },
        uHasAtmosphere: { value: 0 }, uHaze: { value: 0 }, uHazeColor: { value: new THREE.Vector3(...(visual.haze?.color ?? [0, 0, 0])) },
        uHasRings: { value: 0 }, uRingMap: { value: BLACK }, uRingRange: { value: new THREE.Vector2(1, 2) }, uRingNormal: { value: new THREE.Vector3(0, 0, 1) },
        uMolten: { value: 0 }, uEmission: { value: v3() }, uHole: { value: new THREE.Vector4(0, 0, 1, 2) },
      },
    });
    this.owned.push(material);
    return material;
  }

  private createAtmosphere(p: AtmosphereParams, radius: number): void {
    this.airParams = p;
    const tables = computeAtmosphere(p, radius);
    const transmittance = floatTexture(tables.transmittance, TRANSMITTANCE_WIDTH, TRANSMITTANCE_HEIGHT);
    const multi = floatTexture(tables.multi, MULTI_SIZE, MULTI_SIZE);
    this.owned.push(transmittance, multi);
    this.air.uAtmosphere.value = { ground: tables.ground, top: tables.top };
    this.air.uTransmittance.value = transmittance;
    this.air.uMultiScatter.value = multi;
    (this.air.uSquash.value as THREE.Vector3).set(1, radius / this.body.axes[1], radius / this.body.axes[2]);
    const scaleShell = (tables.top / radius) * 1.003;
    this.atmosphere = this.shellMesh(atmosphereFrag, scaleShell, {
      uRayleigh: { value: new THREE.Vector3(...p.rayleigh) }, uRayleighHeight: { value: p.rayleighHeight },
      uMie: { value: new THREE.Vector3(...p.mie) }, uMieExtinction: { value: new THREE.Vector3(...p.mieExtinction) }, uMieHeight: { value: p.mieHeight }, uMieG: { value: new THREE.Vector3(...p.mieG) },
      uAbsorption: { value: new THREE.Vector3(...p.absorption) }, uAbsorptionLayer: { value: new THREE.Vector2(...p.absorptionLayer) }, uStrength: { value: 1 },
    }, TRANSMISSIVE, { ATMOSPHERE_STEPS: 16 });
    this.surface.material.uniforms.uHasAtmosphere.value = 1;
  }

  private createClouds(radius: number): void {
    const [bottom, top] = this.body.visual.cloudLayer ?? [2, 10];
    this.clouds = this.shellMesh(cloudsFrag, ((radius + top) / radius) * 1.0008, {
      uCloudMap: { value: BLACK }, uCloudShift: this.surface.material.uniforms.uCloudShift, uCloudLayer: { value: new THREE.Vector2(bottom, top) }, uRadius: { value: radius },
    }, TRANSMISSIVE, { CLOUD_STEPS: 8 });
  }

  private createAurora(radius: number): void {
    const a = this.body.visual.aurora!; const m = this.body.visual.magnetosphere;
    const pole = m ? fromSpherical(m.longitude * DEG, (90 - m.colatitude) * DEG) : { x: 0, y: 0, z: 1 };
    this.aurora = this.shellMesh(auroraFrag, (radius + a.top) / radius * 1.001, {
      uRadius: { value: radius }, uAuroraLayer: { value: new THREE.Vector2(a.bottom, a.top) }, uMagneticPole: { value: setVec(v3(), pole) }, uOval: { value: new THREE.Vector2(a.ovalInner, a.ovalOuter) },
      uAuroraLow: { value: new THREE.Vector3(...a.low) }, uAuroraHigh: { value: new THREE.Vector3(...a.high) }, uStrength: { value: 0 },
    }, ADDITIVE, { AURORA_STEPS: 14 });
  }

  private shellMesh(source: string, size: number, uniforms: Uniforms, blending: typeof ADDITIVE | typeof TRANSMISSIVE, defines: Record<string, number>): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const [a, b, c] = this.body.axes;
    const material = shaderMaterial({
      vertexShader: atmosphereVert, fragmentShader: fragment(source), defines, ...blending,
      uniforms: { ...this.light, ...this.air, ...uniforms, uShell: { value: new THREE.Vector3(a * size, b * size, c * size) } },
    });
    const mesh = new THREE.Mesh(shellGeometry(), material);
    mesh.matrixAutoUpdate = false;
    this.owned.push(material);
    this.group.add(mesh);
    return mesh;
  }

  private createRings(): void {
    const spec = this.body.visual.rings!;
    const geometry = new THREE.RingGeometry(spec.inner * 0.999, spec.outer * 1.001, 256, 1);
    const material = shaderMaterial({
      vertexShader: ringsVert, fragmentShader: fragment(ringsFrag), side: THREE.DoubleSide, ...TRANSMISSIVE,
      uniforms: {
        ...this.light, uAxes: this.surface.material.uniforms.uAxes, uRingMap: { value: BLACK }, uRingScatter: { value: BLACK }, uRingRange: { value: new THREE.Vector2(spec.inner, spec.outer) },
        uRingNormal: this.surface.material.uniforms.uRingNormal, uRingBrightness: { value: spec.brightness }, uPlanetShine: { value: v3() }, uGrain: { value: 1 },
      },
    });
    this.rings = new THREE.Mesh(geometry, material);
    this.rings.matrixAutoUpdate = false;
    this.owned.push(geometry, material);
    this.group.add(this.rings);
  }

  private createPlume(spec: PlumeSpec): void {
    const geometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const material = shaderMaterial({
      vertexShader: plumeVert, fragmentShader: fragment(plumeFrag), side: THREE.DoubleSide, ...ADDITIVE,
      uniforms: {
        uBase: { value: v3() }, uUp: { value: v3() }, uHeight: { value: spec.height }, uWidth: { value: spec.width * (spec.shape === 'umbrella' ? 1.02 : 1) }, uColor: { value: new THREE.Vector3(...spec.color) },
        uStrength: { value: spec.strength }, uJet: { value: spec.shape === 'jet' ? 1 : 0 }, uSeed: { value: spec.lat + spec.lon * 0.13 }, uSunDir: this.light.uSunDir, uSunColor: this.light.uSunColor,
      },
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    this.owned.push(geometry, material);
    let lava: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
    if (spec.lava) {
      // Лавовое озеро светится само: его видно на ночной стороне.
      const [r, g, b] = starColor(spec.lava);
      const glow = shaderMaterial({ vertexShader: glowVert, fragmentShader: fragment(comaFrag), ...ADDITIVE, uniforms: { uColor: { value: new THREE.Vector3(r, g, b) }, uStrength: { value: LAVA_BRIGHTNESS * (spec.lava / 1300) ** 4 }, uSize: { value: LAVA_GLOW_KM } } });
      const plane = new THREE.PlaneGeometry(2, 2);
      lava = new THREE.Mesh(plane, glow);
      this.owned.push(plane, glow);
      this.group.add(lava);
    }
    this.plumes.push({ mesh, lava, spec, direction: fromSpherical(spec.lon * DEG, spec.lat * DEG) });
    this.group.add(mesh);
  }

  // ─── Кадр ─────────────────────────────────────────────────────────────────
  update(body: RenderBody, frame: FrameContext, order: number): void {
    this.body = body;
    const { visual, relative, matrix } = body;
    const visible = body.visible && body.pixels > 0.4;
    this.group.visible = visible || (this.rings !== null && body.pixels > 0.2);
    if (!this.group.visible) return;
    const u = this.surface.material.uniforms;
    const g = frame.settings;
    this.updateLighting(body);
    // Слабый свет звёздного неба задан относительно экрана: ночная сторона едва различима при любой экспозиции.
    (this.light.uAmbient.value as THREE.Vector3).set(0.95, 1, 1.25).multiplyScalar(NIGHT_FLOOR / frame.exposure);
    // Кадр повёрнут по осям эклиптики: матрица модели содержит только ориентацию и положение относительно камеры.
    this.surface.matrix.set(
      matrix[0], matrix[1], matrix[2], relative.x, matrix[3], matrix[4], matrix[5], relative.y, matrix[6], matrix[7], matrix[8], relative.z, 0, 0, 0, 1,
    );
    this.surface.matrixWorldNeedsUpdate = true;
    const level = LOD_LEVELS.findIndex(([p]) => body.pixels * g.meshQuality < p);
    this.surface.geometry = lodGeometry(Math.max(0, level));
    this.surface.renderOrder = order;
    const cameraLocal = mulMatVec(transpose(matrix), scale(relative, -1));
    const squash = this.air.uSquash.value as THREE.Vector3;
    (this.air.uCamera.value as THREE.Vector3).set(cameraLocal.x * squash.x, cameraLocal.y * squash.y, cameraLocal.z * squash.z);
    this.updateMaps(body, frame);
    this.updateCraters(body.spec.craters, frame.time);
    u.uReliefScale.value = g.relief;
    u.uDetail.value = body.pixels > DETAIL_PIXELS ? (visual.detail ?? 0) * g.surfaceDetail : 0;
    u.uMolten.value = this.molten;
    u.uHaze.value = visual.haze && !g.revealSurfaces ? visual.haze.opacity : 0;
    u.uNightStrength.value = g.cityLights ? CITY_LIGHTS : 0;
    if (visual.style === 'lava') (u.uEmission.value as THREE.Vector3).set(0.05, 0.012, 0.002);
    this.updateAir(body, frame, order);
    this.updateRings(body, frame, order);
    this.updatePlumes(body, frame, order);
  }

  private updateLighting(body: RenderBody): void {
    const l = body.lighting; const u = this.light;
    toMatrix3(body.matrix, u.uToWorld.value as THREE.Matrix3);
    setVec(u.uSunDir.value as THREE.Vector3, l.sunDir);
    u.uSunAngle.value = Math.max(l.sunAngle, 1e-4);
    (u.uSunColor.value as THREE.Vector3).set(...l.sunColor);
    u.uOccluderCount.value = l.occluders.length;
    l.occluders.forEach((o, k) => {
      (u.uOccluders.value as THREE.Vector4[])[k].set(o.offset.x, o.offset.y, o.offset.z, o.radius);
      (u.uOccluderTint.value as THREE.Vector3[])[k].set(...o.tint);
    });
    setVec(u.uShineDir.value as THREE.Vector3, l.shineDir);
    (u.uShineColor.value as THREE.Vector3).set(...l.shineColor);
  }

  private updateMaps(body: RenderBody, frame: FrameContext): void {
    const { textures } = this.services; const { visual } = body;
    const u = this.surface.material.uniforms;
    const wantFull = body.pixels > FULL_MAP_PIXELS;
    if (!visual.albedo) { this.useProcedural(body); return; }
    const name = visual.hidden && frame.settings.revealSurfaces ? visual.hidden : visual.albedo;
    const low = textures.preview(name);
    if (low) u.uLowMap.value = low;
    const info = mapInfo(name);
    const scaleTo = visual.reflectance > 0 && info?.mean ? visual.reflectance / Math.max(0.2126 * info.mean[0] + 0.7152 * info.mean[1] + 0.0722 * info.mean[2], 1e-3) : 1.15;
    (u.uAlbedoScale.value as THREE.Vector3).setScalar(scaleTo);
    const full = wantFull ? textures.request(name) : null;
    u.uAlbedoReady.value = full ? full.fade : 0;
    if (full) { u.uAlbedoMap.value = full.texture; (u.uTexel.value as THREE.Vector2).set(1 / full.width, 2 / full.width); } else (u.uTexel.value as THREE.Vector2).set(1 / 1024, 1 / 512);
    const showRelief = !visual.hidden || frame.settings.revealSurfaces;
    const normal = wantFull && visual.normal && showRelief ? textures.request(visual.normal) : null;
    u.uHasNormal.value = normal ? 1 : 0;
    if (normal) { u.uNormalMap.value = normal.texture; u.uSlopeGain.value = mapInfo(visual.normal!)?.gain ?? 1; }
    u.uBumpFromAlbedo.value = normal || !wantFull ? 0 : (visual.bump ?? 0);
    if (wantFull && visual.heights && showRelief && !this.heightsRequested) {
      this.heightsRequested = true;
      void textures.loadHeights(visual.heights).then((field) => { if (field) { this.heights = heightTexture(field); this.owned.push(this.heights); } });
    }
    u.uHasHeight.value = this.heights && showRelief ? 1 : 0;
    if (this.heights) { u.uHeightMap.value = this.heights; u.uHeightScale.value = frame.settings.relief; }
    if (visual.water) { const w = wantFull ? textures.request(visual.water) : null; u.uHasWater.value = w ? 1 : 0; if (w) u.uWaterMap.value = w.texture; this.updateSeaIce(frame.time); }
    if (visual.night) { const n = (wantFull ? textures.request(visual.night)?.texture : null) ?? textures.preview(visual.night); u.uHasNight.value = n ? 1 : 0; if (n) u.uNightMap.value = n; }
    if (visual.clouds) {
      const c = (wantFull ? textures.request(visual.clouds)?.texture : null) ?? textures.preview(visual.clouds);
      const on = c && frame.settings.clouds ? 1 : 0;
      u.uHasClouds.value = on; u.uCloudShift.value = (frame.time * CLOUD_DRIFT) % 1;
      if (c) { u.uCloudMap.value = c; if (this.clouds) this.clouds.material.uniforms.uCloudMap.value = c; }
      if (this.clouds) this.clouds.visible = on === 1;
    }
  }

  private useProcedural(body: RenderBody): void {
    const { visual, spec } = body;
    const u = this.surface.material.uniforms;
    if (!this.procedural) {
      this.procedural = this.services.procedural.create(visual.style ?? 'rocky', visual.seed ?? 1, spec.color ?? '#998877', body.pixels > 0 && spec.kind === 'comet' ? 1024 : 2048);
      this.owned.push(this.procedural);
      u.uLowMap.value = this.procedural.albedo; u.uAlbedoMap.value = this.procedural.albedo;
      u.uNormalMap.value = this.procedural.normal; u.uHasNormal.value = 1; u.uSlopeGain.value = this.procedural.gain;
      u.uHeightMap.value = this.procedural.height; u.uHasHeight.value = 1;
      (u.uTexel.value as THREE.Vector2).set(1 / 2048, 1 / 1024);
      const c = new THREE.Color(spec.color ?? '#998877');
      const luminance = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      // Цвет палитры служит оттенком, а яркость задаётся измеренным альбедо.
      if (visual.style !== 'ocean' && visual.style !== 'lava') (u.uAlbedoScale.value as THREE.Vector3).setScalar(visual.reflectance / Math.max(luminance, 0.02));
    }
    const reliefKm = { rocky: 0.012, cratered: 0.03, icy: 0.006, gas: 0, lava: 0.01, ocean: 0.006, nucleus: 0.34 }[visual.style ?? 'rocky'] * spec.radius;
    u.uHeightScale.value = reliefKm;
  }

  /** Кромка морского льда сдвигается по сезонам (по спутниковым данным NSIDC). */
  private updateSeaIce(time: number): void {
    const year = ((time / JULIAN_YEAR_S) % 1 + 1) % 1;
    // Наибольшая площадь льда в Арктике — в марте, в Антарктике — в сентябре.
    const north = 74 - 5.5 * Math.cos(TWO_PI * (year - 0.2)); const south = 65.5 + 4 * Math.cos(TWO_PI * (year - 0.2));
    (this.surface.material.uniforms.uSeaIce.value as THREE.Vector2).set(Math.sin(north * DEG), Math.sin(south * DEG));
  }

  private updateCraters(craters: readonly Crater[] | undefined, time: number): void {
    const u = this.surface.material.uniforms;
    const list = (craters ?? []).slice(-MAX_SHADER_CRATERS);
    u.uCraterCount.value = list.length;
    list.forEach((c, k) => {
      const d = fromSpherical(c.lon, c.lat);
      (u.uCraters.value as THREE.Vector4[])[k].set(d.x, d.y, d.z, Math.max(c.diameter / 2 / this.body.spec.radius, 1e-4));
      const heat = c.diameter > 3 ? Math.exp(-Math.max(0, time - c.time) / CRATER_COOLING_S) : 0;
      (u.uCraterInfo.value as THREE.Vector4[])[k].set(c.depth, heat, time - c.time, (c.energy % 1000) / 37);
    });
  }

  private updateAir(body: RenderBody, frame: FrameContext, order: number): void {
    const g = frame.settings;
    const inside = this.airParams !== null && length(body.relative) < this.airParams.top + body.axes[0] * 1.004;
    const place = (mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, on: boolean, sub: number): void => {
      mesh.visible = on;
      if (!on) return;
      mesh.matrix.copy(this.surface.matrix);
      mesh.matrixWorldNeedsUpdate = true;
      mesh.renderOrder = order + sub;
      mesh.material.side = inside ? THREE.BackSide : THREE.FrontSide;
      mesh.material.depthTest = !inside;
    };
    if (this.clouds) place(this.clouds, g.clouds && body.pixels > ATMOSPHERE_PIXELS, 0.1);
    if (this.atmosphere) {
      const on = g.atmosphere && body.pixels > ATMOSPHERE_PIXELS;
      place(this.atmosphere, on, 0.2);
      this.setDefine(this.atmosphere.material, 'ATMOSPHERE_STEPS', g.atmosphereSteps);
      // Без слоя рассеяния поверхность не должна терять свет в несуществующем воздухе.
      this.surface.material.uniforms.uHasAtmosphere.value = g.atmosphere ? 1 : 0;
      this.atmosphere.material.uniforms.uStrength.value = body.visual.haze && g.revealSurfaces ? 0.15 : 1;
      if (body.visual.haze && g.revealSurfaces) this.surface.material.uniforms.uHasAtmosphere.value = 0;
    }
    if (this.aurora) {
      place(this.aurora, g.aurora && body.pixels > 60, 0.15);
      this.aurora.material.uniforms.uStrength.value = 0.05 * body.visual.aurora!.strength * (body.lighting.sunDistance > 0 ? (AU_KM / body.lighting.sunDistance) ** 1.2 : 1);
    }
  }

  private setDefine(material: THREE.ShaderMaterial, name: string, value: number): void {
    if (material.defines![name] === value) return;
    material.defines![name] = value;
    material.needsUpdate = true;
  }

  private updateRings(body: RenderBody, frame: FrameContext, order: number): void {
    if (!this.rings) return;
    const data = this.services.rings(body);
    const u = this.surface.material.uniforms;
    const on = data !== null && frame.settings.rings && body.pixels > RING_PIXELS;
    this.rings.visible = on;
    u.uHasRings.value = on && frame.settings.shadows ? 1 : 0;
    if (!data) return;
    u.uRingMap.value = data.map;
    (u.uRingRange.value as THREE.Vector2).set(data.inner, data.outer);
    const m = body.matrix;
    (u.uRingNormal.value as THREE.Vector3).set(m[2], m[5], m[8]);
    const r = this.rings.material.uniforms;
    r.uRingMap.value = data.map; r.uRingScatter.value = data.scatter;
    const flux = body.lighting.sunColor[1];
    (r.uPlanetShine.value as THREE.Vector3).setScalar(flux * body.visual.reflectance * 0.02);
    this.rings.matrix.copy(this.surface.matrix);
    this.rings.matrixWorldNeedsUpdate = true;
    this.rings.renderOrder = order + 0.3;
  }

  private updatePlumes(body: RenderBody, frame: FrameContext, order: number): void {
    const on = frame.settings.plumes && body.pixels > 30;
    for (const { mesh, lava, direction, spec } of this.plumes) {
      const up = mulMatVec(body.matrix, direction);
      if (lava) {
        const lift = body.spec.radius * 1.002 + 8;
        lava.visible = on && dot(up, body.relative) < 0;
        lava.position.set(body.relative.x + up.x * lift, body.relative.y + up.y * lift, body.relative.z + up.z * lift);
        lava.updateMatrixWorld();
        lava.renderOrder = order + 0.04;
      }
      const base = { x: body.relative.x + up.x * body.spec.radius, y: body.relative.y + up.y * body.spec.radius, z: body.relative.z + up.z * body.spec.radius };
      // Выброс на дальней стороне виден, только если поднимается над лимбом.
      const facing = dot(normalize(scale(base, -1)), up) > -0.75;
      mesh.visible = on && facing && spec.strength > 0;
      if (!mesh.visible) continue;
      setVec(mesh.material.uniforms.uBase.value as THREE.Vector3, base);
      setVec(mesh.material.uniforms.uUp.value as THREE.Vector3, up);
      mesh.renderOrder = order + 0.05;
    }
  }

  /** Материал поверхности для подробного участка местности под наблюдателем. */
  get surfaceUniforms(): Uniforms { return this.surface.material.uniforms; }
  get surfaceMatrix(): THREE.Matrix4 { return this.surface.matrix; }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.group.removeFromParent();
  }
}
