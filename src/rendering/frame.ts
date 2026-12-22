/** Данные кадра, общие для всех частей рендера. */
import type * as THREE from 'three';
import type { BodySpec } from '../core/types';
import type { BodyVisual } from '../data/visuals';
import type { Mat3, Vec3 } from '../utils/math';
import type { GraphicsSettings } from '../app/Settings';

export interface RenderBody {
  id: string;
  spec: BodySpec;
  visual: BodyVisual;
  /** Полуоси эллипсоида, км. */
  axes: readonly [number, number, number];
  /** Барицентрические положение и скорость, км и км/с. */
  position: Vec3;
  velocity: Vec3;
  /** Матрица «оси тела → эклиптика». */
  matrix: Mat3;
  /** Положение относительно камеры, км. */
  relative: Vec3;
  distance: number;
  /** Видимый радиус в пикселях. */
  pixels: number;
  /** Тело в кадре и не закрыто другим телом. */
  visible: boolean;
  lighting: BodyLighting;
}

export interface Occluder { offset: Vec3; radius: number; tint: readonly [number, number, number] }

export interface BodyLighting {
  /** Направление на главный источник света, его угловой радиус и цвет с учётом расстояния (1 — на 1 а.е.). */
  sunDir: Vec3;
  sunAngle: number;
  sunColor: readonly [number, number, number];
  sunDistance: number;
  occluders: Occluder[];
  /** Отражённый свет соседнего тела или второй звезды. */
  shineDir: Vec3;
  shineColor: readonly [number, number, number];
}

export interface FrameContext {
  /** Момент симуляции, секунды TDB, и длительность кадра, с. */
  time: number;
  dt: number;
  /** Приращение времени симуляции за кадр, с. */
  simDt: number;
  bodies: RenderBody[];
  byId: ReadonlyMap<string, RenderBody>;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  cameraPosition: Vec3;
  /** Угловой размер пикселя, рад (для ортографической камеры — км на пиксель). */
  pixelAngle: number;
  orthographic: boolean;
  width: number;
  height: number;
  exposure: number;
  settings: GraphicsSettings;
  selectedId: string | null;
}
