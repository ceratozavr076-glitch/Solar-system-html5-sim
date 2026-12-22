/** Протокол обмена между главным потоком и потоком физики. */
import type { State6 } from './BodySystem';
import type { EpochName } from './SystemFactory';
import type { BodySpec, Diagnostics, EngineEvent, PhysicsConfig } from './types';

export interface BodyRecord { spec: BodySpec; state: State6 }

export type PhysicsRequest =
  | { type: 'init'; checkpointsUrl: string; epoch: EpochName; config: PhysicsConfig }
  | { type: 'advance'; id: number; target: number; budgetMs: number }
  | { type: 'seek'; id: number; target: number }
  | { type: 'cancel' }
  | { type: 'reset'; epoch: EpochName }
  | { type: 'load'; bodies: BodyRecord[]; time: number }
  | { type: 'add'; body: BodyRecord }
  | { type: 'remove'; bodyId: string }
  | { type: 'update'; bodyId: string; patch: Partial<BodySpec>; state?: State6 }
  | { type: 'config'; patch: Partial<PhysicsConfig> }
  | { type: 'predict'; id: number; bodies: string[]; reference: string | null; duration: number; samples: number };

export type PhysicsResponse =
  | { type: 'ready' }
  | { type: 'snapshot'; id: number; time: number; revision: number; states: Float64Array; reached: boolean; diagnostics: Diagnostics }
  | { type: 'bodies'; revision: number; specs: BodySpec[]; pristine: boolean }
  | { type: 'events'; events: EngineEvent[] }
  | { type: 'progress'; id: number; fraction: number; time: number }
  | { type: 'seeked'; id: number; completed: boolean }
  | { type: 'prediction'; id: number; tracks: Float64Array[]; impact: number | null }
  | { type: 'error'; message: string };
