/** Поток физики: владеет движком, отвечает на запросы главного потока снимками состояния. */
import { DAY_S } from '../constants';
import { describeError } from '../utils/logger';
import { CheckpointTable } from './Checkpoints';
import { PhysicsEngine } from './PhysicsEngine';
import type { PhysicsRequest, PhysicsResponse } from './protocol';
import { buildSystem, catalogSpecs, type EpochName } from './SystemFactory';
import type { EngineEvent } from './types';

const SEEK_SLICE_MS = 40;
/** Прогноз и перемотка не должны блокировать очередь сообщений. */
const yieldToMessages = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const engine = new PhysicsEngine();
let checkpoints: CheckpointTable | null = null;
/** Состав системы не менялся пользователем и столкновениями: можно использовать опорные состояния JPL. */
let pristine = true;
let cancelled = false;
let sentRevision = -1;

const send = (message: PhysicsResponse, transfer: Transferable[] = []): void => postMessage(message, { transfer });

function sendBodies(): void {
  if (sentRevision === engine.system.revision) return;
  sentRevision = engine.system.revision;
  send({ type: 'bodies', revision: sentRevision, specs: engine.system.specs.map((s) => ({ ...s })), pristine });
}

function publishEvents(events: EngineEvent[]): void {
  if (events.length === 0) return;
  if (events.some((e) => e.type === 'collision')) pristine = false;
  send({ type: 'events', events: events.filter((e) => e.type !== 'bodies') });
}

function publish(id: number, target: number, budgetMs: number): void {
  const { snapshot, events, reached } = engine.advanceTo(target, budgetMs);
  sendBodies();
  publishEvents(events);
  send({
    type: 'snapshot', id, time: snapshot.time, revision: snapshot.revision, states: snapshot.states, reached,
    diagnostics: engine.diagnostics(),
  }, [snapshot.states.buffer as ArrayBuffer]);
}

function reset(epoch: EpochName): void {
  const { bodies, time } = buildSystem(epoch);
  engine.load(bodies, time);
  pristine = true;
}

/** Загружает ближайшие опорные состояния, если это сокращает расчёт. */
function useCheckpoint(target: number): void {
  if (!pristine || !checkpoints) return;
  const index = checkpoints.nearest(target);
  const time = checkpoints.times[index];
  if (Math.abs(target - engine.time) <= Math.abs(target - time) + 60 * DAY_S) return;
  const table = checkpoints;
  const bodies = catalogSpecs().flatMap((spec) => { const state = table.state(index, spec.id); return state ? [{ spec, state }] : []; });
  engine.load(bodies, time);
}

async function seek(id: number, target: number): Promise<void> {
  cancelled = false;
  useCheckpoint(target);
  const from = engine.time;
  const events: EngineEvent[] = [];
  for (;;) {
    const result = engine.advanceTo(target, SEEK_SLICE_MS);
    events.push(...result.events);
    if (result.reached) break;
    const span = target - from;
    send({ type: 'progress', id, fraction: span === 0 ? 1 : (engine.time - from) / span, time: engine.time });
    await yieldToMessages();
    if (cancelled) break;
  }
  sendBodies();
  publishEvents(events);
  send({ type: 'seeked', id, completed: !cancelled });
}

async function loadCheckpoints(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  checkpoints = new CheckpointTable(await response.arrayBuffer());
}

async function handle(message: PhysicsRequest): Promise<void> {
  switch (message.type) {
    case 'init':
      engine.setConfig(message.config);
      reset(message.epoch);
      sendBodies();
      send({ type: 'ready' });
      await loadCheckpoints(message.checkpointsUrl).catch((error: unknown) => {
        send({ type: 'events', events: [{ type: 'warning', message: `Опорные состояния не загружены: ${describeError(error)}. Переход к далёким датам займёт больше времени.` }] });
      });
      break;
    case 'advance': publish(message.id, message.target, message.budgetMs); break;
    case 'seek': await seek(message.id, message.target); break;
    case 'cancel': cancelled = true; break;
    case 'reset': reset(message.epoch); sendBodies(); break;
    case 'load':
      engine.load(message.bodies, message.time);
      pristine = false;
      sendBodies();
      break;
    case 'add': engine.addBody(message.body.spec, message.body.state); pristine = false; sendBodies(); break;
    case 'remove': engine.removeBody(message.bodyId); pristine = false; sendBodies(); break;
    case 'update': {
      engine.updateBody(message.bodyId, message.patch, message.state);
      pristine = false;
      sendBodies();
      break;
    }
    case 'config': engine.setConfig(message.patch); sendBodies(); break;
    case 'predict': {
      const { tracks, impact } = engine.predict(message.bodies, message.reference, message.duration, message.samples);
      send({ type: 'prediction', id: message.id, tracks, impact }, tracks.map((t) => t.buffer as ArrayBuffer));
      break;
    }
  }
}

addEventListener('message', (event: MessageEvent<PhysicsRequest>) => {
  handle(event.data).catch((error: unknown) => send({ type: 'error', message: describeError(error) }));
});
