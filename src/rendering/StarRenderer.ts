/** Звёзды и чёрные дыры: фотосфера, корона, аккреционный диск. */
import * as THREE from 'three';
import { SUN_TEMPERATURE_K } from '../constants';
import { bodyMatrix } from '../core/Rotation';
import type { FrameContext, RenderBody } from './frame';
import { starColor } from './Lighting';
import coronaFrag from './Shaders/corona.frag.glsl?raw';
import diskFrag from './Shaders/disk.frag.glsl?raw';
import glowVert from './Shaders/glow.vert.glsl?raw';
import planetVert from './Shaders/planet.vert.glsl?raw';
import ringsVert from './Shaders/rings.vert.glsl?raw';
import sunFrag from './Shaders/sun.frag.glsl?raw';
import { ADDITIVE, BLACK, cubeSphere, fragment, shaderMaterial, toMatrix3, TRANSMISSIVE } from './shared';
import type { TextureLibrary } from './TextureLibrary';

/** Яркость диска в кадре: ослепительная издалека, с различимыми деталями вблизи. */
const FAR_RADIANCE = 900;
const NEAR_RADIANCE = 0.85;
const CORONA_RADII = 6;
const DISK_INNER = 3;
const DISK_OUTER = 14;

export class StarRenderer {
  readonly group = new THREE.Group();
  private readonly surface: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly glow: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private readonly disk: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private readonly rotation = { value: new THREE.Matrix3() };
  readonly blackHole: boolean;
  /** Текущая яркость диска — для бликов объектива. */
  radiance = FAR_RADIANCE;

  constructor(body: RenderBody, private readonly textures: TextureLibrary) {
    this.blackHole = body.spec.appearance === 'blackhole';
    const [r, g, b] = starColor(body.spec.temperature ?? SUN_TEMPERATURE_K);
    // Солнце белое для глаза вне атмосферы; оттенок слегка усилен, чтобы диск читался.
    const tint = body.id === 'sun' ? new THREE.Vector3(1.16, 0.92, 0.56) : new THREE.Vector3(r, g, b);
    this.surface = new THREE.Mesh(cubeSphere(48), shaderMaterial({
      vertexShader: planetVert, fragmentShader: this.blackHole ? 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }' : fragment(sunFrag),
      uniforms: {
        uAxes: { value: new THREE.Vector3(...body.axes) }, uHeightMap: { value: BLACK }, uHeightScale: { value: 0 }, uHasHeight: { value: 0 }, uCraterCount: { value: 0 },
        uCraters: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uCraterInfo: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) },
        uMap: { value: BLACK }, uTint: { value: tint }, uRadiance: { value: 1 }, uGranules: { value: 0 }, uToWorld: this.rotation,
      },
    }));
    this.group.add(this.surface);
    if (this.blackHole) {
      const inner = body.spec.radius * DISK_INNER; const outer = body.spec.radius * DISK_OUTER;
      this.disk = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 192, 1), shaderMaterial({
        vertexShader: ringsVert, fragmentShader: fragment(diskFrag), side: THREE.DoubleSide, ...TRANSMISSIVE,
        uniforms: { uInnerRadius: { value: inner }, uOuterRadius: { value: outer }, uToWorld: this.rotation, uSchwarzschild: { value: body.spec.radius }, uIntensity: { value: 6 } },
      }));
      this.group.add(this.disk);
    } else {
      this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shaderMaterial({
        vertexShader: glowVert, fragmentShader: fragment(coronaFrag), ...ADDITIVE,
        uniforms: { uTint: { value: tint.clone().lerp(new THREE.Vector3(1, 1, 1), 0.5) }, uStrength: { value: 1 }, uInner: { value: 1 / CORONA_RADII }, uSeed: { value: body.spec.radius % 7 }, uSize: { value: body.spec.radius * CORONA_RADII } },
      }));
      this.group.add(this.glow);
    }
    for (const c of this.group.children) { c.frustumCulled = false; c.matrixAutoUpdate = false; }
  }

  update(body: RenderBody, frame: FrameContext, order: number): void {
    this.group.visible = body.pixels > 0.3 || this.glow !== null;
    const m = bodyMatrix(body.id, frame.time, body.spec.spin); const p = body.relative;
    toMatrix3(m, this.rotation.value);
    const matrix = this.surface.matrix.set(m[0], m[1], m[2], p.x, m[3], m[4], m[5], p.y, m[6], m[7], m[8], p.z, 0, 0, 0, 1);
    this.surface.matrixWorldNeedsUpdate = true;
    this.surface.renderOrder = order;
    const share = body.pixels / frame.height;
    const near = Math.min(1, Math.max(0, (Math.log10(Math.max(share, 1e-6)) + 2.1) / 1.4));
    this.radiance = FAR_RADIANCE * (NEAR_RADIANCE / FAR_RADIANCE) ** (near * near * (3 - 2 * near));
    if (!this.blackHole) {
      const u = this.surface.material.uniforms;
      u.uMap.value = (body.pixels > 80 ? this.textures.request('sun')?.texture : null) ?? this.textures.preview('sun') ?? BLACK;
      u.uRadiance.value = this.radiance;
      u.uGranules.value = body.pixels > 250 ? 1 : 0;
    }
    if (this.glow) {
      this.glow.matrix.makeTranslation(p.x, p.y, p.z);
      this.glow.matrixWorldNeedsUpdate = true;
      this.glow.renderOrder = order + 0.4;
      // Корона в миллион раз слабее фотосферы: на общем плане она тонет в засветке.
      this.glow.material.uniforms.uStrength.value = 0.16 * Math.min(this.radiance / NEAR_RADIANCE, 24);
    }
    if (this.disk) { this.disk.matrix.copy(matrix); this.disk.matrixWorldNeedsUpdate = true; this.disk.renderOrder = order + 0.3; }
  }

  dispose(): void {
    for (const c of this.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]) { c.geometry.dispose(); c.material.dispose(); }
    this.group.removeFromParent();
  }
}
