/** Общие uniform-переменные и сборка шейдеров. */
import * as THREE from 'three';
import { MAX_SHADER_CRATERS } from '../constants';
import common from './Shaders/common.glsl?raw';
import ocean from './Shaders/ocean.glsl?raw';

/** Значения, одинаковые для всех материалов кадра. */
export const shared = {
  uExposure: { value: 1 },
  uDirectOutput: { value: 0 },
  uTime: { value: 0 },
};

export type Uniforms = Record<string, THREE.IUniform>;

const PRECISION = 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';

/** Фрагментный шейдер с общей библиотекой; библиотека океана добавляется по требованию. */
export function fragment(source: string, options: { ocean?: boolean } = {}): string {
  const body = options.ocean ? `${ocean}\n${source}` : source;
  return `${PRECISION}${common}\n${body}`;
}

export interface MaterialOptions extends Omit<THREE.ShaderMaterialParameters, 'uniforms'> {
  vertexShader: string;
  fragmentShader: string;
  uniforms?: Uniforms;
}

/** ShaderMaterial с подключёнными общими переменными. */
export function shaderMaterial({ uniforms, defines, ...options }: MaterialOptions): THREE.ShaderMaterial {
  const all: Uniforms = { ...shared, ...uniforms };
  return new THREE.ShaderMaterial({ ...options, uniforms: all, defines: { MAX_CRATERS: MAX_SHADER_CRATERS, ...defines } });
}

/** Добавление света к уже нарисованному. */
export const ADDITIVE = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
} as const;

/** Свет плюс ослабление фона: в альфа-канале — пропускание среды. */
export const TRANSMISSIVE = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
} as const;

/** Однопиксельная текстура-заглушка для незанятых сэмплеров. */
export function solidTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true;
  return t;
}
export const BLACK = solidTexture(0, 0, 0);
export const WHITE = solidTexture(255, 255, 255);
export const GREY = solidTexture(128, 128, 128);

/** Сферическая сетка из граней куба: равномерные ячейки без сгущения у полюсов. */
export function cubeSphere(segments: number): THREE.BufferGeometry {
  const n = segments + 1;
  const positions = new Float32Array(6 * n * n * 3);
  const indices = new Uint32Array(6 * segments * segments * 6);
  const faces: readonly (readonly [number[], number[], number[]])[] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  let p = 0; let q = 0;
  faces.forEach(([w, u, v], f) => {
    const base = f * n * n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      // Тангенциальная развёртка выравнивает площади ячеек.
      const a = Math.tan((i / segments - 0.5) * (Math.PI / 2)); const b = Math.tan((j / segments - 0.5) * (Math.PI / 2));
      const x = w[0] + u[0] * a + v[0] * b; const y = w[1] + u[1] * a + v[1] * b; const z = w[2] + u[2] * a + v[2] * b;
      const l = Math.hypot(x, y, z);
      positions[p++] = x / l; positions[p++] = y / l; positions[p++] = z / l;
      if (i < segments && j < segments) {
        const k = base + j * n + i;
        indices[q++] = k; indices[q++] = k + 1; indices[q++] = k + n + 1;
        indices[q++] = k; indices[q++] = k + n + 1; indices[q++] = k + n;
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  return g;
}

/** Матрица 3×3 по строкам → THREE.Matrix3. */
export const toMatrix3 = (m: readonly number[], out: THREE.Matrix3): THREE.Matrix3 =>
  out.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);

export const linearColor = (hex: string): THREE.Color => new THREE.Color(hex);
