/**
 * Карты поверхностей для тел, которые не снимались вблизи (Паллада, Эрида, Макемаке, Хаумеа, ядра комет)
 * и для тел, созданных пользователем. Рисуются на GPU один раз: цвет, уклоны и высоты.
 */
import * as THREE from 'three';
import type { SurfaceStyle } from '../data/visuals';
import { fragment, shaderMaterial } from './shared';
import source from './Shaders/procedural.frag.glsl?raw';

export interface ProceduralSurface { albedo: THREE.Texture; normal: THREE.Texture; height: THREE.Texture; gain: number; dispose(): void }

const STYLE_INDEX: Readonly<Record<SurfaceStyle, number>> = { rocky: 0, cratered: 1, icy: 2, gas: 3, lava: 4, ocean: 5, nucleus: 6 };
/** Наибольшая высота рельефа в долях радиуса. */
const RELIEF: Readonly<Record<SurfaceStyle, number>> = { rocky: 0.012, cratered: 0.03, icy: 0.006, gas: 0, lava: 0.01, ocean: 0.006, nucleus: 0.34 };
const SLOPE_GAIN = 1.2;
const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class ProceduralMaps {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly material = shaderMaterial({
    vertexShader: VERTEX, fragmentShader: fragment(source), depthTest: false, depthWrite: false,
    uniforms: { uSeed: { value: 0 }, uStyle: { value: 0 }, uColor: { value: new THREE.Color() }, uOutput: { value: 0 }, uSlopeGain: { value: SLOPE_GAIN }, uRelief: { value: 0 }, uSize: { value: new THREE.Vector2() } },
  });

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.quad.material = this.material;
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  create(style: SurfaceStyle, seed: number, color: string, width = 2048): ProceduralSurface {
    const u = this.material.uniforms;
    u.uSeed.value = (seed % 997) + 0.5;
    u.uStyle.value = STYLE_INDEX[style];
    (u.uColor.value as THREE.Color).set(color);
    u.uRelief.value = RELIEF[style];
    const height = this.pass(2, width / 2, THREE.HalfFloatType, false);
    const albedo = this.pass(0, width, THREE.UnsignedByteType, true);
    const normal = this.pass(1, width, THREE.UnsignedByteType, true);
    return {
      albedo: albedo.texture, normal: normal.texture, height: height.texture, gain: SLOPE_GAIN,
      dispose: () => { albedo.dispose(); normal.dispose(); height.dispose(); },
    };
  }

  dispose(): void { this.material.dispose(); this.quad.geometry.dispose(); }

  private pass(output: number, width: number, type: THREE.TextureDataType, mipmaps: boolean): THREE.WebGLRenderTarget {
    const target = new THREE.WebGLRenderTarget(width, width / 2, {
      type, depthBuffer: false, generateMipmaps: mipmaps, minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, anisotropy: 8,
    });
    this.material.uniforms.uOutput.value = output;
    (this.material.uniforms.uSize.value as THREE.Vector2).set(width, width / 2);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(previous);
    return target;
  }
}
