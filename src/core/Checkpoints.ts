/** Опорные состояния JPL Horizons на 1 января каждого года (1801–2199) для быстрого перехода к дате. */
import { CHECKPOINT_BODY_ORDER } from '../data/ephemeris.generated';
import type { State6 } from './BodySystem';
import { jdToTdb } from './TimeScales';

const MAGIC = 0x50435353; // «SSCP», порядок байтов little-endian
const HEADER_BYTES = 16;
const STATE_SIZE = 6;

export class CheckpointTable {
  readonly times: Float64Array;
  private readonly states: Float64Array;
  private readonly bodies: number;

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    if (buffer.byteLength < HEADER_BYTES || view.getUint32(0, true) !== MAGIC) throw new Error('Файл опорных состояний повреждён');
    const epochs = view.getUint32(8, true);
    this.bodies = view.getUint32(12, true);
    if (this.bodies !== CHECKPOINT_BODY_ORDER.length) throw new Error('Файл опорных состояний не соответствует каталогу тел');
    this.times = new Float64Array(buffer, HEADER_BYTES, epochs).map(jdToTdb);
    this.states = new Float64Array(buffer, HEADER_BYTES + epochs * 8);
  }

  get first(): number { return this.times[0]; }
  get last(): number { return this.times[this.times.length - 1]; }

  /** Индекс ближайшей к моменту t эпохи. */
  nearest(t: number): number {
    const { times } = this;
    let lo = 0; let hi = times.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] > t) hi = m; else lo = m; }
    return Math.abs(times[lo] - t) <= Math.abs(times[hi] - t) ? lo : hi;
  }

  state(index: number, id: string): State6 | null {
    const b = CHECKPOINT_BODY_ORDER.indexOf(id);
    if (b < 0) return null;
    const o = (index * this.bodies + b) * STATE_SIZE;
    const s = this.states;
    return [s[o], s[o + 1], s[o + 2], s[o + 3], s[o + 4], s[o + 5]];
  }
}
