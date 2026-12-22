/** Графики живых величин: расстояние, скорость, ускорение. */
import { el } from './dom';

export interface ChartSpec { title: string; color: string; format: (v: number) => string }
const CAPACITY = 240;
const WIDTH = 300;
const HEIGHT = 74;

export class Chart {
  readonly root: HTMLElement;
  private readonly canvas = el('canvas', { width: WIDTH * 2, height: HEIGHT * 2 });
  private readonly value = el('output');
  private readonly range = el('small');
  private values: number[] = [];

  constructor(private readonly spec: ChartSpec) {
    this.root = el('figure', { class: 'chart' }, el('figcaption', {}, el('span', {}, spec.title), this.value), this.canvas, this.range);
  }
  clear(): void { this.values = []; }

  push(v: number): void {
    if (!Number.isFinite(v)) return;
    this.values.push(v);
    if (this.values.length > CAPACITY) this.values.shift();
    this.value.textContent = this.spec.format(v);
    this.draw();
  }

  private draw(): void {
    const c = this.canvas.getContext('2d');
    if (!c || this.values.length < 2) return;
    let lo = Math.min(...this.values); let hi = Math.max(...this.values);
    this.range.textContent = `${this.spec.format(lo)} … ${this.spec.format(hi)}`;
    // Почти постоянная величина рисуется ровной линией, а не шумом округления.
    const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 1e-7, 1e-12); lo -= pad; hi += pad;
    const w = this.canvas.width; const h = this.canvas.height; const x = (i: number): number => (i / (CAPACITY - 1)) * w; const y = (v: number): number => h - ((v - lo) / (hi - lo)) * h;
    c.clearRect(0, 0, w, h);
    c.strokeStyle = 'rgba(160,180,205,.12)'; c.lineWidth = 1; for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(0, (h * k) / 4); c.lineTo(w, (h * k) / 4); c.stroke(); }
    c.beginPath(); this.values.forEach((v, i) => (i ? c.lineTo(x(i), y(v)) : c.moveTo(x(0), y(v)))); c.strokeStyle = this.spec.color; c.lineWidth = 3; c.stroke();
    c.lineTo(x(this.values.length - 1), h); c.lineTo(0, h); c.closePath(); c.globalAlpha = 0.14; c.fillStyle = this.spec.color; c.fill(); c.globalAlpha = 1;
  }
}
