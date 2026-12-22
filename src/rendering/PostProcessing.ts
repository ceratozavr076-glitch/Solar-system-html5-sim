/** Конвейер изображения: HDR-буфер, линзирование, SSAO, глубина резкости, размытие, сглаживание, bloom, ACES. */
import * as THREE from 'three';
import { SCENE_FAR_KM, SCENE_NEAR_KM } from '../constants';
import type { GraphicsSettings } from '../app/Settings';
import { conjugate, mat3FromQuat, mulQuat, rotateByQuat, sub, type Quat, type Vec3 } from '../utils/math';
import post from './Shaders/post.glsl?raw';
import { BLACK, fragment, shaderMaterial, toMatrix3, type Uniforms } from './shared';

export interface Lens { x: number; y: number; /** Радиус Эйнштейна и тень в долях высоты кадра. */ einstein: number; shadow: number; distance: number }
export interface Flare { x: number; y: number; strength: number; color: THREE.Color }
export interface PostInput {
  settings: GraphicsSettings; camera: THREE.PerspectiveCamera | THREE.OrthographicCamera; cameraPosition: Vec3; orientation: Quat;
  lenses: readonly Lens[]; flare: Flare | null; focusDistance: number;
}

const BLOOM_LEVELS = 6;
const MSAA_SAMPLES = 4;
/** Последовательность Холтона (2, 3) для сдвига кадра при TAA. */
const JITTER: readonly (readonly [number, number])[] = [[0.5, 0.333], [0.25, 0.667], [0.75, 0.111], [0.125, 0.444], [0.625, 0.778], [0.375, 0.222], [0.875, 0.556], [0.0625, 0.889]];
const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

type PassName = 'BLOOM_DOWN' | 'BLOOM_UP' | 'LENS' | 'SSAO' | 'DOF' | 'MOTION' | 'TAA' | 'COMPOSITE' | 'FXAA';

export class PostProcessing {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly passes = new Map<PassName, THREE.ShaderMaterial>();
  private main: THREE.WebGLRenderTarget | null = null;
  private ping: THREE.WebGLRenderTarget | null = null;
  private pong: THREE.WebGLRenderTarget | null = null;
  private history: THREE.WebGLRenderTarget | null = null;
  private occlusion: THREE.WebGLRenderTarget | null = null;
  private ldr: THREE.WebGLRenderTarget | null = null;
  private bloom: THREE.WebGLRenderTarget[] = [];
  private bloomUp: THREE.WebGLRenderTarget[] = [];
  private samples = -1;
  private width = 0;
  private height = 0;
  private frame = 0;
  private previous: { orientation: Quat; position: Vec3 } | null = null;
  private readonly depthMode: number;
  /** Последний кадр истории TAA недействителен (скачок камеры). */
  reset = true;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.depthMode = renderer.capabilities.reversedDepthBuffer ? 1 : 0;
  }

  resize(width: number, height: number, antialias: GraphicsSettings['antialias']): void {
    const samples = antialias === 'msaa' ? MSAA_SAMPLES : 0;
    if (this.width === width && this.height === height && this.samples === samples && this.main) return;
    this.release();
    this.width = width; this.height = height; this.samples = samples;
    const hdr = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false } as const;
    const depthTexture = new THREE.DepthTexture(width, height, THREE.FloatType);
    this.main = new THREE.WebGLRenderTarget(width, height, { ...hdr, depthBuffer: true, depthTexture, samples });
    this.ping = new THREE.WebGLRenderTarget(width, height, hdr); this.pong = new THREE.WebGLRenderTarget(width, height, hdr); this.history = new THREE.WebGLRenderTarget(width, height, hdr);
    this.ldr = new THREE.WebGLRenderTarget(width, height, { ...hdr, type: THREE.UnsignedByteType });
    this.occlusion = new THREE.WebGLRenderTarget(Math.ceil(width / 2), Math.ceil(height / 2), { ...hdr, type: THREE.UnsignedByteType });
    for (let k = 0; k < BLOOM_LEVELS; k++) {
      const w = Math.max(2, width >> (k + 1)); const h = Math.max(2, height >> (k + 1));
      this.bloom.push(new THREE.WebGLRenderTarget(w, h, hdr)); this.bloomUp.push(new THREE.WebGLRenderTarget(w, h, hdr));
    }
    this.reset = true;
  }

  render(scene: THREE.Scene, input: PostInput, output: THREE.WebGLRenderTarget | null): void {
    const { renderer, main } = this;
    if (!main || !this.ping || !this.pong || !this.history || !this.ldr || !this.occlusion) return;
    const g = input.settings; const perspective = input.camera as THREE.PerspectiveCamera;
    const flat = (input.camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    this.frame++;
    const taa = g.antialias === 'taa' && !flat;
    if (taa) { const [jx, jy] = JITTER[this.frame % JITTER.length]; perspective.setViewOffset(this.width, this.height, jx - 0.5, jy - 0.5, this.width, this.height); }
    renderer.setRenderTarget(main);
    renderer.clear();
    renderer.render(scene, input.camera);
    if (taa) perspective.clearViewOffset();

    const tan = flat ? 1 : Math.tan((perspective.fov * Math.PI) / 360);
    const base: Uniforms = {
      tDepth: { value: main.depthTexture }, uNear: { value: SCENE_NEAR_KM }, uFar: { value: SCENE_FAR_KM }, uDepthMode: { value: this.depthMode },
      uTanHalf: { value: new THREE.Vector2(tan * (this.width / this.height), tan) },
    };
    let current: THREE.WebGLRenderTarget = main;
    let free: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] = [this.ping, this.pong];
    const step = (name: PassName, uniforms: Uniforms): void => {
      const [target, next] = free;
      this.pass(name, { ...base, ...uniforms, tColor: { value: current.texture } }, target);
      current = target; free = [next, target];
    };
    const aspect = this.width / this.height;
    if (input.lenses.length > 0 && !flat) {
      const list = input.lenses.slice(0, 4);
      const pad = Array.from({ length: 4 }, (_, k) => list[k] ?? { x: 0, y: 0, einstein: 0, shadow: 0, distance: 0 });
      step('LENS', { uLens: { value: pad.map((l) => new THREE.Vector4(l.x, l.y, l.einstein, l.distance)) }, uShadow: { value: pad.map((l) => l.shadow) }, uLensCount: { value: list.length }, uAspect: { value: aspect } });
    }
    const motion = this.motion(input);
    if (taa) {
      step('TAA', { ...motion, tHistory: { value: this.history.texture }, uReset: { value: this.reset ? 1 : 0 } });
      // Результат становится историей следующего кадра, а прежняя история — свободным буфером.
      free = [free[0], this.history];
      this.history = current; [this.ping, this.pong] = free;
    }
    if (g.depthOfField && !flat) step('DOF', { uFocus: { value: input.focusDistance }, uAperture: { value: g.aperture } });
    if (g.motionBlur && !flat && !this.reset) step('MOTION', { ...motion, uAmount: { value: 0.5 } });
    if (g.ssao && !flat) this.pass('SSAO', { ...base, tColor: { value: BLACK } }, this.occlusion);
    this.renderBloom(current, g.bloom);
    const fxaa = g.antialias === 'fxaa' || g.antialias === 'taa';
    const flare = input.flare && g.lensFlare ? input.flare : null;
    this.pass('COMPOSITE', {
      ...base, tColor: { value: current.texture }, tBloom: { value: this.bloomUp[0].texture }, tOcclusion: { value: this.occlusion.texture }, uHasOcclusion: { value: g.ssao && !flat ? 1 : 0 }, uBloom: { value: g.bloom * 0.16 },
      uAberration: { value: g.chromaticAberration }, uVignette: { value: g.vignette }, uFlare: { value: new THREE.Vector4(flare?.x ?? 0, flare?.y ?? 0, flare?.strength ?? 0, 0) }, uFlareColor: { value: flare?.color ?? new THREE.Color(1, 1, 1) }, uAspect: { value: aspect },
    }, fxaa ? this.ldr : output);
    if (fxaa) this.pass('FXAA', { ...base, tColor: { value: this.ldr.texture } }, output);
    this.previous = { orientation: { ...input.orientation }, position: { ...input.cameraPosition } };
    this.reset = false;
  }

  /** Поворот и сдвиг камеры относительно прошлого кадра в осях камеры. */
  private motion(input: PostInput): Uniforms {
    const p = this.previous;
    const relative = p ? mulQuat(conjugate(p.orientation), input.orientation) : { x: 0, y: 0, z: 0, w: 1 };
    const shift = p ? rotateByQuat(conjugate(p.orientation), sub(input.cameraPosition, p.position)) : { x: 0, y: 0, z: 0 };
    // Полёт вместе с планетой не должен смазывать кадр: учитывается только вращение, если сдвиг орбитальный.
    const travelled = Math.hypot(shift.x, shift.y, shift.z) > input.focusDistance * 0.05;
    return { uPreviousRotation: { value: toMatrix3(mat3FromQuat(relative), new THREE.Matrix3()) }, uCameraShift: { value: travelled ? new THREE.Vector3() : new THREE.Vector3(shift.x, shift.y, shift.z) } };
  }

  private renderBloom(source: THREE.WebGLRenderTarget, amount: number): void {
    if (amount <= 0) { this.renderer.setRenderTarget(this.bloomUp[0]); this.renderer.clear(); return; }
    let input = source;
    for (let k = 0; k < BLOOM_LEVELS; k++) {
      this.pass('BLOOM_DOWN', { tColor: { value: input.texture }, uFirst: { value: k === 0 ? 1 : 0 } }, this.bloom[k], input);
      input = this.bloom[k];
    }
    let upper = this.bloom[BLOOM_LEVELS - 1];
    for (let k = BLOOM_LEVELS - 2; k >= 0; k--) {
      this.pass('BLOOM_UP', { tColor: { value: upper.texture }, tPrevious: { value: this.bloom[k].texture }, uRadius: { value: 1 } }, this.bloomUp[k], upper);
      upper = this.bloomUp[k];
    }
  }

  private pass(name: PassName, uniforms: Uniforms, target: THREE.WebGLRenderTarget | null, texelSource?: { width: number; height: number }): void {
    let material = this.passes.get(name);
    if (!material) {
      material = shaderMaterial({ vertexShader: VERTEX, fragmentShader: fragment(post), depthTest: false, depthWrite: false, blending: THREE.NoBlending, defines: { [`PASS_${name}`]: 1 }, uniforms: { ...uniforms, uTexel: { value: new THREE.Vector2() } } });
      this.passes.set(name, material);
    }
    for (const [key, { value }] of Object.entries(uniforms)) { if (material.uniforms[key]) material.uniforms[key].value = value; else material.uniforms[key] = { value }; }
    const size = texelSource ?? { width: this.width, height: this.height };
    (material.uniforms.uTexel.value as THREE.Vector2).set(1 / size.width, 1 / size.height);
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  private release(): void {
    for (const t of [this.main, this.ping, this.pong, this.history, this.occlusion, this.ldr, ...this.bloom, ...this.bloomUp]) { t?.depthTexture?.dispose(); t?.dispose(); }
    this.bloom = []; this.bloomUp = [];
  }

  dispose(): void { this.release(); for (const m of this.passes.values()) m.dispose(); this.quad.geometry.dispose(); }
}
