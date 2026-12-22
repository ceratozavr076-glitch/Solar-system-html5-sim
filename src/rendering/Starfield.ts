/** Небо: звёзды каталога Hipparcos, панорама Млечного Пути, далёкие тела как светящиеся точки. */
import * as THREE from 'three';
import { AU_KM } from '../constants';
import starsUrl from '../data/catalogs/stars.bin?url';
import { EQUATORIAL_TO_ECLIPTIC, transpose } from '../utils/math';
import type { FrameContext } from './frame';
import { luminosity, starColor } from './Lighting';
import skyFrag from './Shaders/sky.frag.glsl?raw';
import starsFrag from './Shaders/stars.frag.glsl?raw';
import starsVert from './Shaders/stars.vert.glsl?raw';
import { ADDITIVE, BLACK, fragment, shaderMaterial, toMatrix3 } from './shared';
import { fetchOk, type TextureLibrary } from './TextureLibrary';

const STRIDE = 12;
const HEADER = 8;
/** Радиус небесной сферы: внутри дальней плоскости отсечения. */
const SKY_RADIUS = 1e10;
const SKY_VERTEX = 'varying vec3 vRay; void main() { vRay = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }';
const MAX_BEACONS = 128;
const REFERENCE_FOV = 0.8;
/** Яркость звёзд и Млечного Пути относительно белой поверхности. */
const STAR_GAIN = 4.2;
const SKY_GAIN = 0.9;
/** Величина, при которой поток звезды в шейдере равен единице, и предельный поток точки планеты. */
const MAGNITUDE_ZERO = 2.2;
const BEACON_FLUX = 26;
/** Звёздная величина Солнца на расстоянии 1 а.е. */
const SUN_MAGNITUDE = -26.74;

export interface CatalogStar { hip: number; direction: THREE.Vector3; magnitude: number }

/** Температура звезды по показателю цвета B−V (Ballesteros 2012). */
export const temperatureFromColor = (bv: number): number => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));

export class Starfield {
  readonly group = new THREE.Group();
  private stars: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly beacons: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly beaconPosition = new Float32Array(MAX_BEACONS * 3);
  private readonly beaconMagnitude = new Float32Array(MAX_BEACONS);
  private readonly beaconTint = new Float32Array(MAX_BEACONS * 3);
  private readonly starUniforms = { uBrightness: { value: 1 }, uPixelRatio: { value: 1 }, uZoom: { value: 1 } };
  readonly brightest: CatalogStar[] = [];

  constructor(private readonly textures: TextureLibrary) {
    const toEquatorial = toMatrix3(transpose(EQUATORIAL_TO_ECLIPTIC), new THREE.Matrix3());
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 48, 24), shaderMaterial({
      vertexShader: SKY_VERTEX, fragmentShader: fragment(skyFrag), side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: { uSky: { value: BLACK }, uBrightness: { value: 1 }, uGrid: { value: 0 }, uToEquatorial: { value: toEquatorial } },
    }));
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.beaconPosition, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('magnitude', new THREE.BufferAttribute(this.beaconMagnitude, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('tint', new THREE.BufferAttribute(this.beaconTint, 3).setUsage(THREE.DynamicDrawUsage));
    this.beacons = new THREE.Points(geometry, this.pointMaterial());
    this.beacons.frustumCulled = false;
    this.beacons.renderOrder = -990;
    this.group.add(this.sky, this.beacons);
  }

  async load(): Promise<void> {
    const buffer = await (await fetchOk(starsUrl)).arrayBuffer();
    const view = new DataView(buffer);
    const count = view.getUint32(4, true);
    const position = new Float32Array(count * 3); const magnitude = new Float32Array(count); const tint = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = HEADER + i * STRIDE;
      for (let c = 0; c < 3; c++) position[i * 3 + c] = view.getInt16(o + c * 2, true) / 32767;
      magnitude[i] = view.getInt16(o + 6, true) / 1000;
      tint.set(starColor(temperatureFromColor(view.getInt8(o + 8) / 50)).map((v) => Math.min(v, 2.2)), i * 3);
      if (i < 200) this.brightest.push({ hip: view.getUint8(o + 9) | (view.getUint8(o + 10) << 8) | (view.getUint8(o + 11) << 16), direction: new THREE.Vector3().fromArray(position, i * 3).normalize(), magnitude: magnitude[i] });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('magnitude', new THREE.BufferAttribute(magnitude, 1));
    geometry.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    this.stars = new THREE.Points(geometry, this.pointMaterial());
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -995;
    this.group.add(this.stars);
  }

  private pointMaterial(): THREE.ShaderMaterial {
    return shaderMaterial({ vertexShader: starsVert, fragmentShader: fragment(starsFrag), uniforms: this.starUniforms, ...ADDITIVE, depthTest: false });
  }

  update(frame: FrameContext, glare: number): void {
    const g = frame.settings;
    // Яркий диск в кадре снижает чувствительность к слабым звёздам, как у настоящей камеры.
    const adaptation = 1 / (1 + 1.6 * glare);
    this.starUniforms.uBrightness.value = STAR_GAIN * g.starBrightness * adaptation;
    this.starUniforms.uPixelRatio.value = Math.max(1, frame.height / 1080);
    this.starUniforms.uZoom.value = frame.orthographic ? 1 : REFERENCE_FOV / Math.max(frame.pixelAngle * frame.height, 1e-3);
    const u = this.sky.material.uniforms;
    u.uSky.value = this.textures.request('sky')?.texture ?? this.textures.preview('sky') ?? BLACK;
    u.uBrightness.value = SKY_GAIN * g.milkyWay * adaptation;
    this.updateBeacons(frame, adaptation);
  }

  setGrid(on: boolean): void { this.sky.material.uniforms.uGrid.value = on ? 1 : 0; }

  /** Видимые звёздные величины тел, слишком далёких для сетки. */
  private updateBeacons(frame: FrameContext, adaptation: number): void {
    let n = 0;
    for (const b of frame.bodies) {
      if (n >= MAX_BEACONS) break;
      if (b.spec.kind === 'fragment' || b.pixels > 1.6 || frame.orthographic) continue;
      const d = b.distance / AU_KM;
      let magnitude: number;
      if (b.spec.kind === 'star') magnitude = SUN_MAGNITUDE + 5 * Math.log10(d) - 2.5 * Math.log10(Math.max(luminosity(b.spec), 1e-12));
      else {
        const r = Math.max(b.lighting.sunDistance / AU_KM, 1e-6);
        const cosPhase = -(b.relative.x * b.lighting.sunDir.x + b.relative.y * b.lighting.sunDir.y + b.relative.z * b.lighting.sunDir.z) / b.distance;
        const phase = Math.max((1 + cosPhase) / 2, 1e-3);
        // H = 5·lg(1329 / (D·√p)); видимая величина m = H + 5·lg(r·Δ) − 2,5·lg(φ).
        const H = 5 * Math.log10(1329 / (2 * b.spec.radius * Math.sqrt(Math.max(b.visual.reflectance, 0.03))));
        magnitude = H + 5 * Math.log10(r * d) - 2.5 * Math.log10(phase);
      }
      // Точка не ярче диска, который она заменяет, но и не слабее заметной звезды.
      if (b.spec.kind !== 'star') {
        const surface = b.visual.reflectance * b.lighting.sunColor[1] * frame.exposure * Math.PI * b.pixels ** 2;
        magnitude = Math.max(magnitude, MAGNITUDE_ZERO - Math.log2(Math.max(surface * 0.6, BEACON_FLUX) / STAR_GAIN) / 1.3288);
      }
      // Плавный переход между точкой и диском.
      magnitude += Math.max(0, (b.pixels - 0.8) / 0.8) * 4;
      this.beaconPosition[n * 3] = b.relative.x / b.distance; this.beaconPosition[n * 3 + 1] = b.relative.y / b.distance; this.beaconPosition[n * 3 + 2] = b.relative.z / b.distance;
      // Точка планеты не ослабляется адаптацией сильнее второй величины.
      this.beaconMagnitude[n] = Math.min(magnitude, 9) + 2.5 * Math.log10(Math.max(adaptation, 0.3));
      const c = new THREE.Color(b.spec.color ?? '#ffffff'); const y = Math.max(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, 0.02);
      this.beaconTint[n * 3] = Math.min(c.r / y, 2); this.beaconTint[n * 3 + 1] = Math.min(c.g / y, 2); this.beaconTint[n * 3 + 2] = Math.min(c.b / y, 2);
      n++;
    }
    const geometry = this.beacons.geometry;
    geometry.setDrawRange(0, n);
    for (const name of ['position', 'magnitude', 'tint']) geometry.getAttribute(name).needsUpdate = true;
  }

  /** Равномерная карта неба для отражений на блестящих предметах. */
  get environmentSource(): THREE.Texture | undefined { return this.textures.preview('sky'); }
}
