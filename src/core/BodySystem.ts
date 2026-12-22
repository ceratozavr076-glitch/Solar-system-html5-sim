/** Хранилище состояния N тел в плоских массивах двойной точности. */
import { MAX_BODIES } from '../constants';
import type { BodySpec } from './types';
import type { StateArrays } from './Relativity';

/** Вектор состояния [x, y, z, vx, vy, vz], км и км/с. */
export type State6 = readonly [number, number, number, number, number, number];

export class BodySystem implements StateArrays {
  readonly x = new Float64Array(MAX_BODIES);
  readonly y = new Float64Array(MAX_BODIES);
  readonly z = new Float64Array(MAX_BODIES);
  readonly vx = new Float64Array(MAX_BODIES);
  readonly vy = new Float64Array(MAX_BODIES);
  readonly vz = new Float64Array(MAX_BODIES);
  readonly mu = new Float64Array(MAX_BODIES);
  readonly radius = new Float64Array(MAX_BODIES);
  readonly specs: BodySpec[] = [];
  /** Увеличивается при каждом изменении состава или параметров тел. */
  revision = 0;
  private readonly lookup = new Map<string, number>();

  get count(): number { return this.specs.length; }
  indexOf(id: string): number { return this.lookup.get(id) ?? -1; }
  has(id: string): boolean { return this.lookup.has(id); }

  add(spec: BodySpec, state: State6): number {
    if (this.lookup.has(spec.id)) throw new Error(`Тело с идентификатором «${spec.id}» уже существует`);
    if (this.count >= MAX_BODIES) throw new Error(`Достигнут предел числа тел: ${MAX_BODIES}`);
    const i = this.count;
    this.specs.push(spec);
    this.lookup.set(spec.id, i);
    this.mu[i] = spec.mu;
    this.radius[i] = spec.radius;
    this.setState(i, state);
    this.revision++;
    return i;
  }

  remove(id: string): boolean {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.specs.splice(i, 1);
    for (const a of [this.x, this.y, this.z, this.vx, this.vy, this.vz, this.mu, this.radius]) a.copyWithin(i, i + 1, this.count + 1);
    this.reindex();
    return true;
  }

  /** Удаление нескольких тел за один проход (осколки). */
  removeMany(ids: ReadonlySet<string>): void {
    if (ids.size === 0) return;
    let w = 0;
    for (let i = 0; i < this.specs.length; i++) {
      if (ids.has(this.specs[i].id)) continue;
      if (w !== i) {
        this.specs[w] = this.specs[i];
        this.x[w] = this.x[i]; this.y[w] = this.y[i]; this.z[w] = this.z[i];
        this.vx[w] = this.vx[i]; this.vy[w] = this.vy[i]; this.vz[w] = this.vz[i];
        this.mu[w] = this.mu[i]; this.radius[w] = this.radius[i];
      }
      w++;
    }
    this.specs.length = w;
    this.reindex();
  }

  update(id: string, patch: Partial<BodySpec>): void {
    const i = this.indexOf(id);
    if (i < 0) throw new Error(`Тело «${id}» не найдено`);
    const spec = { ...this.specs[i], ...patch, id };
    this.specs[i] = spec;
    this.mu[i] = spec.mu;
    this.radius[i] = spec.radius;
    this.revision++;
  }

  clear(): void {
    this.specs.length = 0;
    this.lookup.clear();
    this.revision++;
  }

  setState(i: number, s: State6 | Float64Array): void {
    this.x[i] = s[0]; this.y[i] = s[1]; this.z[i] = s[2];
    this.vx[i] = s[3]; this.vy[i] = s[4]; this.vz[i] = s[5];
  }

  getState(i: number): [number, number, number, number, number, number] {
    return [this.x[i], this.y[i], this.z[i], this.vx[i], this.vy[i], this.vz[i]];
  }

  /** Копирование динамического состояния в буфер (6 чисел на тело). */
  save(out: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> {
    const n = this.count;
    const buffer = out.length >= n * 6 ? out : new Float64Array(Math.max(n * 6, out.length * 2));
    for (let i = 0, o = 0; i < n; i++, o += 6) {
      buffer[o] = this.x[i]; buffer[o + 1] = this.y[i]; buffer[o + 2] = this.z[i];
      buffer[o + 3] = this.vx[i]; buffer[o + 4] = this.vy[i]; buffer[o + 5] = this.vz[i];
    }
    return buffer;
  }

  restore(buffer: Float64Array): void {
    for (let i = 0, o = 0; i < this.count; i++, o += 6) {
      this.x[i] = buffer[o]; this.y[i] = buffer[o + 1]; this.z[i] = buffer[o + 2];
      this.vx[i] = buffer[o + 3]; this.vy[i] = buffer[o + 4]; this.vz[i] = buffer[o + 5];
    }
  }

  private reindex(): void {
    this.lookup.clear();
    this.specs.forEach((s, i) => this.lookup.set(s.id, i));
    this.revision++;
  }
}
