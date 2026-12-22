/** Управление временем симуляции: пауза, скорость, обратный ход, синхронизация с реальным временем. */
import { MAX_TIME_RATE, MIN_TIME_RATE } from '../constants';
import { clamp } from '../utils/math';
import { tdbToUtcMs, utcMsToTdb } from './TimeScales';

/** Ступени скорости для клавиш «+» и «−». */
export const RATE_STEPS: readonly number[] = [0.001, 0.01, 0.1, 1, 10, 60, 600, 3600, 21600, 86400, 432000, 1e6];
/** Наибольшая длительность кадра, учитываемая при продвижении времени, с. */
const MAX_FRAME_S = 0.1;
/** На сколько секунд реального времени цель может опережать расчёт. */
const MAX_LEAD_S = 0.25;

export class TimeController {
  /** Текущий показанный момент, секунды TDB от J2000. */
  time: number;
  /** Модуль скорости: секунд симуляции за секунду реального времени. */
  rate = 1;
  direction: 1 | -1 = 1;
  paused = false;
  /** Время привязано к системным часам. */
  realtime = false;
  /** Фактически достигнутая скорость. */
  effectiveRate = 0;
  private listeners = new Set<() => void>();
  /** Момент, до которого время уже должно было дойти: компенсирует задержку ответа физики на кадр. */
  private goal: number;

  constructor(initial: number) { this.time = initial; this.goal = initial; }

  get signedRate(): number { return this.paused ? 0 : this.rate * this.direction; }
  get utcMs(): number { return tdbToUtcMs(this.time); }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Момент, к которому физика должна продвинуться за кадр длительностью dt секунд. */
  target(dt: number): number {
    if (this.realtime) return utcMsToTdb(Date.now());
    if (this.paused) { this.goal = this.time; return this.time; }
    const lead = this.signedRate * MAX_LEAD_S;
    const wanted = this.goal + this.signedRate * Math.min(dt, MAX_FRAME_S);
    this.goal = lead > 0 ? Math.min(wanted, this.time + lead) : Math.max(wanted, this.time + lead);
    // После смены направления цель не должна оставаться по другую сторону от текущего момента.
    if ((this.goal - this.time) * this.direction < 0) this.goal = this.time;
    return this.goal;
  }

  /** Подтверждение нового момента от физики. */
  commit(time: number, dt: number): void {
    if (dt > 0) {
      const now = (time - this.time) / dt;
      this.effectiveRate += (now - this.effectiveRate) * Math.min(1, dt * 4);
    }
    this.time = time;
  }

  /** Перенос текущего момента (после перемотки или сброса). */
  jump(time: number): void { this.time = time; this.goal = time; this.effectiveRate = 0; this.emit(); }

  setPaused(paused: boolean): void { this.paused = paused; if (paused) this.realtime = false; this.emit(); }
  togglePause(): void { this.setPaused(!this.paused); }

  setRate(rate: number): void {
    this.rate = clamp(Math.abs(rate), MIN_TIME_RATE, MAX_TIME_RATE);
    this.realtime = false;
    this.emit();
  }

  /** Переход к соседней ступени скорости. */
  stepRate(delta: 1 | -1): void {
    const steps = RATE_STEPS;
    const next = delta > 0 ? steps.find((s) => s > this.rate * 1.0001) : [...steps].reverse().find((s) => s < this.rate * 0.9999);
    this.setRate(next ?? this.rate);
  }

  setDirection(direction: 1 | -1): void { this.direction = direction; this.realtime = false; this.emit(); }

  setRealtime(on: boolean): void {
    this.realtime = on;
    if (on) { this.paused = false; this.rate = 1; this.direction = 1; }
    this.emit();
  }

  private emit(): void { for (const l of this.listeners) l(); }
}
