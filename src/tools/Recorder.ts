/** Запись сеанса: траектории всех тел, воспроизведение с перемоткой, видео WebM. */
import { bodyName, type App, type FrameSource } from '../app/App';
import type { BodySpec, Snapshot } from '../core/types';
import { L } from '../i18n';
import { clamp } from '../utils/math';
import * as U from '../utils/units';
import { button, download, el, FloatingWindow, icon, pickFile, section, select } from '../ui/dom';

interface Segment { specs: BodySpec[]; times: number[]; states: Float64Array[]; clocks: number[] }

const SAMPLE_S = 1 / 20;
const MAX_SAMPLES = 24_000;
const FORMAT = 'solar-system-session';
const VIDEO_TYPES: readonly string[] = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const VIDEO_BITRATE = 18_000_000;

/** Эрмитова интерполяция положения по двум снимкам: траектория гладкая при любой частоте записи. */
export function interpolateStates(a: Float64Array, b: Float64Array, ta: number, tb: number, t: number): Float64Array {
  const h = tb - ta;
  if (h === 0) return a;
  const s = clamp((t - ta) / h, 0, 1); const s2 = s * s; const s3 = s2 * s; const out = new Float64Array(a.length);
  const h00 = 2 * s3 - 3 * s2 + 1; const h10 = s3 - 2 * s2 + s; const h01 = -2 * s3 + 3 * s2; const h11 = s3 - s2;
  for (let i = 0; i < a.length; i += 6) for (let k = 0; k < 3; k++) {
    const p = i + k; const v = p + 3;
    out[p] = h00 * a[p] + h10 * h * a[v] + h01 * b[p] + h11 * h * b[v];
    out[v] = a[v] + (b[v] - a[v]) * s;
  }
  return out;
}

export class SessionRecording {
  readonly segments: Segment[] = [];
  samples = 0;

  add(specs: readonly BodySpec[], snapshot: Snapshot, clock: number): boolean {
    let s = this.segments[this.segments.length - 1];
    if (!s || s.specs.length !== snapshot.states.length / 6 || s.specs.some((x, i) => x.id !== specs[i]?.id)) { s = { specs: specs.map((x) => ({ ...x })), times: [], states: [], clocks: [] }; this.segments.push(s); }
    s.times.push(snapshot.time); s.states.push(snapshot.states.slice()); s.clocks.push(clock);
    return ++this.samples < MAX_SAMPLES;
  }

  get duration(): number { const last = this.segments[this.segments.length - 1]; return last ? last.clocks[last.clocks.length - 1] - this.segments[0].clocks[0] : 0; }

  /** Состояние на момент clock от начала записи (секунды реального времени). */
  at(clock: number): { segment: number; specs: BodySpec[]; snapshot: Snapshot } | null {
    if (this.samples === 0) return null;
    const t = this.segments[0].clocks[0] + clamp(clock, 0, this.duration);
    let i = this.segments.length - 1; while (i > 0 && this.segments[i].clocks[0] > t) i--;
    const s = this.segments[i]; let k = s.clocks.length - 1; while (k > 0 && s.clocks[k] > t) k--;
    const n = Math.min(k + 1, s.clocks.length - 1); const x = n === k ? 0 : clamp((t - s.clocks[k]) / Math.max(s.clocks[n] - s.clocks[k], 1e-9), 0, 1); const time = s.times[k] + (s.times[n] - s.times[k]) * x;
    return { segment: i, specs: s.specs, snapshot: { time, revision: -1, states: interpolateStates(s.states[k], s.states[n], s.times[k], s.times[n], time) } };
  }

  toJson(): string { return JSON.stringify({ format: FORMAT, version: 1, segments: this.segments.map((s) => ({ specs: s.specs, times: s.times, clocks: s.clocks, states: s.states.map((v) => Array.from(v, (x) => Number(x.toPrecision(12)))) })) }); }
  static fromJson(text: string): SessionRecording {
    const data = JSON.parse(text) as { format?: string; segments?: { specs: BodySpec[]; times: number[]; clocks: number[]; states: number[][] }[] };
    if (data.format !== FORMAT || !Array.isArray(data.segments)) throw new Error(L('это не запись сеанса', 'not a session recording'));
    const r = new SessionRecording();
    for (const s of data.segments) { r.segments.push({ specs: s.specs, times: s.times, clocks: s.clocks, states: s.states.map((v) => Float64Array.from(v)) }); r.samples += s.times.length; }
    return r;
  }
}

export class Recorder {
  private recording: SessionRecording | null = null;
  private active = false;
  private clock = 0;
  private sinceSample = 0;
  private video: MediaRecorder | null = null;
  private window: FloatingWindow | null = null;
  private player: { position: number; speed: number; paused: boolean; segment: number } | null = null;
  private readonly status = el('p', { class: 'muted' });
  private readonly scrub = el('input', { type: 'range', min: '0', max: '1', step: '0.001', value: '0', aria: { label: L('Положение в записи', 'Position in recording') } });
  private readonly capture = (dt: number, snapshot: Snapshot): void => this.sample(dt, snapshot);
  onChange: () => void = () => undefined;

  constructor(private readonly app: App) {
    app.onFrame.add(this.capture);
    this.scrub.addEventListener('input', () => { if (this.player && this.recording) this.player.position = Number(this.scrub.value) * this.recording.duration; });
  }

  get isRecording(): boolean { return this.active; }

  toggle(): void { if (this.active) this.stop(); else this.start(); }

  private start(): void {
    if (this.app.replaying) this.stopPlayback();
    this.recording = new SessionRecording(); this.active = true; this.clock = 0; this.sinceSample = SAMPLE_S;
    this.app.notify(L('Запись сеанса началась', 'Session recording started'), 'info'); this.onChange(); this.render();
  }

  private stop(): void {
    this.active = false;
    this.app.notify(`${L('Запись остановлена', 'Recording stopped')}: ${U.duration(this.recording?.duration ?? 0)}`, 'success'); this.onChange(); this.render();
  }

  private sample(dt: number, snapshot: Snapshot): void {
    if (this.player && this.recording) {
      this.scrub.value = String(this.player.position / Math.max(this.recording.duration, 1e-9));
      this.status.textContent = `${U.duration(this.player.position)} / ${U.duration(this.recording.duration)}`;
    }
    if (!this.active || !this.recording || this.app.replaying) return;
    this.clock += dt; this.sinceSample += dt;
    if (this.sinceSample < SAMPLE_S) return;
    this.sinceSample = 0;
    if (!this.recording.add(this.app.specs, snapshot, this.clock)) { this.stop(); this.app.notify(L('Достигнут предел длины записи', 'Recording length limit reached'), 'warning'); }
    this.status.textContent = `${L('Записано', 'Recorded')}: ${U.duration(this.clock)}, ${this.recording.samples} ${L('снимков', 'samples')}`;
  }

  // ─── Воспроизведение ──────────────────────────────────────────────────────
  play(): void {
    const r = this.recording;
    if (!r || r.samples < 2) { this.app.notify(L('Сначала запишите сеанс', 'Record a session first'), 'warning'); return; }
    if (this.active) this.stop();
    const player = { position: 0, speed: 1, paused: false, segment: 0 }; this.player = player;
    const source: FrameSource = { next: (dt) => {
      if (!player.paused) player.position += dt * player.speed;
      if (player.position >= r.duration) player.position = 0;
      const s = r.at(player.position);
      if (!s) return null;
      if (s.segment !== player.segment) { player.segment = s.segment; this.app.scene.setBodies(s.specs); }
      return s.snapshot;
    } };
    this.app.setSource(source, r.segments[0].specs);
    this.app.camera.setMode('replay'); this.render();
  }

  stopPlayback(): void { if (!this.player) return; this.player = null; this.app.setSource(null); this.app.camera.setMode('orbit'); this.render(); }

  // ─── Видео ────────────────────────────────────────────────────────────────
  toggleVideo(): void {
    if (this.video) { this.video.stop(); return; }
    const type = VIDEO_TYPES.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
    if (!type) { this.app.notify(L('Браузер не поддерживает запись WebM', 'This browser cannot record WebM'), 'error'); return; }
    const stream = this.app.scene.canvas.captureStream(60); const chunks: Blob[] = []; const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITRATE });
    recorder.addEventListener('dataavailable', (e) => { if (e.data.size > 0) chunks.push(e.data); });
    recorder.addEventListener('stop', () => {
      for (const t of stream.getTracks()) t.stop();
      this.video = null; download(new Blob(chunks, { type: 'video/webm' }), `solar-system_${Date.now()}.webm`); this.app.notify(L('Видео сохранено', 'Video saved'), 'success'); this.onChange(); this.render();
    });
    recorder.start(1000); this.video = recorder; this.app.notify(L('Идёт запись видео', 'Recording video'), 'info'); this.onChange(); this.render();
  }

  // ─── Окно ─────────────────────────────────────────────────────────────────
  open(host: HTMLElement, onClose: () => void): void {
    if (this.window) return;
    this.window = new FloatingWindow(host, L('Запись и воспроизведение', 'Record and replay'), { width: 400 });
    this.window.onClose = () => { this.window = null; onClose(); };
    this.render();
  }
  close(): void { this.window?.close(); }

  private render(): void {
    const w = this.window;
    if (!w) return;
    const has = (this.recording?.samples ?? 0) > 1; const p = this.player;
    w.body.replaceChildren(
      section(L('Сеанс', 'Session'), this.status, el('div', { class: 'row' }, button(this.active ? L('Остановить запись', 'Stop recording') : L('Начать запись', 'Start recording'), () => this.toggle(), { icon: this.active ? 'stop' : 'record', class: this.active ? 'danger' : 'primary' }), button(L('Сохранить', 'Save'), () => { if (this.recording) download(this.recording.toJson(), `session_${Date.now()}.json`); }, { icon: 'download' }), button(L('Открыть', 'Open'), () => void this.load(), { icon: 'upload' }))),
      section(L('Воспроизведение', 'Replay'), this.scrub, el('div', { class: 'row' },
        p ? button(p.paused ? L('Продолжить', 'Resume') : L('Пауза', 'Pause'), () => { p.paused = !p.paused; this.render(); }, { icon: p.paused ? 'play' : 'pause' }) : button(L('Воспроизвести', 'Play'), () => this.play(), { icon: 'play', class: has ? 'primary' : '' }), p ? button(L('Вернуться к симуляции', 'Back to simulation'), () => this.stopPlayback(), { icon: 'stop' }) : null),
        p ? select(L('Скорость', 'Speed'), [['0.25', '0,25×'], ['0.5', '0,5×'], ['1', '1×'], ['2', '2×'], ['4', '4×'], ['-1', L('назад', 'backwards')]] as const, String(p.speed) as '1', (v) => { p.speed = Number(v); }) : null,
        p ? el('p', { class: 'muted' }, L('Камера ведёт показ сама. Режим меняется клавишами 1–9, тело — клавишей Tab.', 'The camera directs itself. Change the mode with keys 1–9 and the body with Tab.')) : null),
      section(L('Видео', 'Video'), el('p', { class: 'muted' }, L('Записывает изображение сцены в файл WebM.', 'Records the scene into a WebM file.')), el('div', { class: 'row' }, button(this.video ? L('Остановить и сохранить', 'Stop and save') : L('Записать WebM', 'Record WebM'), () => this.toggleVideo(), { icon: this.video ? 'stop' : 'record', class: this.video ? 'danger' : '' }))),
    );
    if (this.video) w.body.querySelector('.danger')?.prepend(icon('record'));
  }

  private async load(): Promise<void> {
    const file = await pickFile('application/json,.json');
    if (!file) return;
    try { this.recording = SessionRecording.fromJson(await file.text()); this.app.notify(`${L('Запись открыта', 'Recording opened')}: ${this.recording.segments[0]?.specs.slice(0, 3).map((s) => bodyName(s)).join(', ')}…`, 'success'); this.render(); } catch (error) { this.app.notify(`${L('Файл не прочитан', 'Could not read the file')}: ${String(error)}`, 'error'); }
  }

  dispose(): void { this.app.onFrame.delete(this.capture); this.video?.stop(); this.close(); }
}
