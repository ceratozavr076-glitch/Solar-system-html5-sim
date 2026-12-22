/** Журнал событий приложения: консоль + кольцевой буфер для панели диагностики. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry { time: number; level: LogLevel; scope: string; message: string }

const CAPACITY = 300;
const entries: LogEntry[] = [];
const listeners = new Set<(entry: LogEntry) => void>();
let threshold: LogLevel = 'info';
const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export function setLogLevel(level: LogLevel): void { threshold = level; }
export function getLog(): readonly LogEntry[] { return entries; }
export function onLog(listener: (entry: LogEntry) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Текст ошибки любого происхождения. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : JSON.stringify(error);
}

function write(level: LogLevel, scope: string, message: string, detail?: unknown): void {
  const text = detail === undefined ? message : `${message}: ${describeError(detail)}`;
  const entry: LogEntry = { time: Date.now(), level, scope, message: text };
  entries.push(entry);
  if (entries.length > CAPACITY) entries.shift();
  for (const l of listeners) l(entry);
  if (ORDER[level] < ORDER[threshold]) return;
  const line = `[${scope}] ${text}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else if (level === 'debug') console.debug(line);
  else console.info(line);
}

/** Создаёт журнал с именем подсистемы. */
export function createLogger(scope: string) {
  return {
    debug: (message: string, detail?: unknown) => write('debug', scope, message, detail),
    info: (message: string, detail?: unknown) => write('info', scope, message, detail),
    warn: (message: string, detail?: unknown) => write('warn', scope, message, detail),
    error: (message: string, detail?: unknown) => write('error', scope, message, detail),
  };
}
