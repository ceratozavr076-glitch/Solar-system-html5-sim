/** Клиент потока физики в главном потоке: запросы, снимки, события. */
import type { State6 } from './BodySystem';
import type { BodyRecord, PhysicsRequest, PhysicsResponse } from './protocol';
import type { EpochName } from './SystemFactory';
import type { BodySpec, Diagnostics, EngineEvent, PhysicsConfig, Snapshot } from './types';
import { createLogger } from '../utils/logger';

const log = createLogger('Физика');

export interface PhysicsListener {
  onSnapshot(snapshot: Snapshot, diagnostics: Diagnostics, reached: boolean): void;
  onBodies(specs: BodySpec[], revision: number, pristine: boolean): void;
  onEvents(events: EngineEvent[]): void;
  onProgress(fraction: number, time: number): void;
}

export interface Prediction { tracks: Float64Array[]; impact: number | null }

export class PhysicsClient {
  private readonly worker: Worker;
  private counter = 0;
  /** Идёт расчёт кадра: новый запрос отправляется только после ответа. */
  busy = false;
  private seeking: { id: number; resolve: (completed: boolean) => void } | null = null;
  private readonly predictions = new Map<number, (p: Prediction) => void>();
  private ready: () => void = () => undefined;
  private failed: (e: Error) => void = () => undefined;

  constructor(private readonly listener: PhysicsListener) {
    this.worker = new Worker(new URL('./physics.worker.ts', import.meta.url), { type: 'module' });
    this.worker.addEventListener('message', (e: MessageEvent<PhysicsResponse>) => this.receive(e.data));
    this.worker.addEventListener('error', (e) => { log.error('Сбой потока физики', e.message); this.failed(new Error(e.message)); });
  }

  get isSeeking(): boolean { return this.seeking !== null; }

  start(checkpointsUrl: string, epoch: EpochName, config: PhysicsConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ready = resolve;
      this.failed = reject;
      this.post({ type: 'init', checkpointsUrl, epoch, config });
    });
  }

  /** Запрос состояния на момент target; пропускается, если предыдущий ещё считается. */
  requestAdvance(target: number, budgetMs: number): boolean {
    if (this.busy || this.seeking) return false;
    this.busy = true;
    this.post({ type: 'advance', id: ++this.counter, target, budgetMs });
    return true;
  }

  /** Переход к произвольному моменту с отчётом о ходе расчёта. */
  seek(target: number): Promise<boolean> {
    this.cancelSeek();
    const id = ++this.counter;
    return new Promise((resolve) => {
      this.seeking = { id, resolve };
      this.post({ type: 'seek', id, target });
    });
  }

  cancelSeek(): void { if (this.seeking) this.post({ type: 'cancel' }); }

  reset(epoch: EpochName): void { this.post({ type: 'reset', epoch }); }
  load(bodies: BodyRecord[], time: number): void { this.post({ type: 'load', bodies, time }); }
  add(spec: BodySpec, state: State6): void { this.post({ type: 'add', body: { spec, state } }); }
  remove(bodyId: string): void { this.post({ type: 'remove', bodyId }); }
  update(bodyId: string, patch: Partial<BodySpec>, state?: State6): void { this.post({ type: 'update', bodyId, patch, state }); }
  configure(patch: Partial<PhysicsConfig>): void { this.post({ type: 'config', patch }); }

  predict(bodies: string[], reference: string | null, duration: number, samples: number): Promise<Prediction> {
    const id = ++this.counter;
    return new Promise((resolve) => {
      this.predictions.set(id, resolve);
      this.post({ type: 'predict', id, bodies, reference, duration, samples });
    });
  }

  dispose(): void { this.worker.terminate(); }

  private post(message: PhysicsRequest): void { this.worker.postMessage(message); }

  private receive(m: PhysicsResponse): void {
    switch (m.type) {
      case 'ready': this.ready(); break;
      case 'bodies': this.listener.onBodies(m.specs, m.revision, m.pristine); break;
      case 'events': this.listener.onEvents(m.events); break;
      case 'snapshot':
        this.busy = false;
        this.listener.onSnapshot({ time: m.time, revision: m.revision, states: m.states }, m.diagnostics, m.reached);
        break;
      case 'progress': if (this.seeking?.id === m.id) this.listener.onProgress(m.fraction, m.time); break;
      case 'seeked':
        if (this.seeking?.id === m.id) { const { resolve } = this.seeking; this.seeking = null; resolve(m.completed); }
        break;
      case 'prediction': this.predictions.get(m.id)?.({ tracks: m.tracks, impact: m.impact }); this.predictions.delete(m.id); break;
      case 'error': this.busy = false; log.error('Ошибка расчёта', m.message); break;
    }
  }
}
