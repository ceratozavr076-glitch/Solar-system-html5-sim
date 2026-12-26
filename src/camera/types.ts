/** Режимы камеры и общие типы. */
import type { RenderBody } from '../rendering/frame';
import type { CameraPose } from '../rendering/Scene';
import type { Vec3 } from '../utils/math';

export type CameraMode =
  | 'free' | 'orbit' | 'follow' | 'chase' | 'cockpit' | 'top' | 'polar' | 'cinematic' | 'lock' | 'orbital' | 'surface' | 'look' | 'replay' | 'overview';

export const CAMERA_MODES: readonly CameraMode[] = ['free', 'orbit', 'follow', 'chase', 'cockpit', 'top', 'polar', 'cinematic', 'lock', 'orbital', 'surface', 'look', 'replay', 'overview'];

/** Ввод за кадр: перетаскивание (рад при единичной чувствительности), колесо, движение, крен. */
export interface CameraInput {
  dragX: number; dragY: number; wheel: number;
  /** Вправо, вверх, вперёд: −1…1. */
  moveX: number; moveY: number; moveZ: number;
  roll: number;
  boost: number;
}
export const IDLE_INPUT: CameraInput = { dragX: 0, dragY: 0, wheel: 0, moveX: 0, moveY: 0, moveZ: 0, roll: 0, boost: 1 };

export interface CameraContext {
  bodies: readonly RenderBody[];
  body(id: string | null): RenderBody | undefined;
  target: RenderBody;
  /** Момент, длительность кадра и приращение времени симуляции, с. */
  time: number; dt: number; simDt: number; aspect?: number;
  input: CameraInput;
  /** Высота рельефа в км по направлению в осях тела. */
  terrain(body: RenderBody, direction: Vec3): number;
}

export interface CameraController {
  /** Начало режима: состояние строится по текущей позе, чтобы положение не терялось. */
  enter(ctx: CameraContext, pose: CameraPose): void;
  update(ctx: CameraContext): CameraPose;
  /** Смена выбранного тела без выхода из режима. */
  retarget?(ctx: CameraContext, pose: CameraPose): void;
  reset?(ctx: CameraContext): void;
}
