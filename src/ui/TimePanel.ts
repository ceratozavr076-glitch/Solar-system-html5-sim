/** Панель времени: пауза, направление, скорость от 0,001× до 1 000 000×, переход к дате. */
import { MAX_TIME_RATE, MIN_TIME_RATE } from '../constants';
import type { App } from '../app/App';
import { RATE_STEPS } from '../core/TimeController';
import { L, locale } from '../i18n';
import * as U from '../utils/units';
import { button, el, FloatingWindow, icon } from './dom';

const DECADES = Math.log10(MAX_TIME_RATE / MIN_TIME_RATE);
/** Границы эфемериды Horizons, по которой ставятся опорные состояния. */
const EPHEMERIS_YEARS = [1801, 2199] as const;
const EVENTS: readonly (readonly [string, string, string])[] = [
  ['1986-02-09T11:00:00Z', 'Комета Галлея в перигелии', 'Halley at perihelion'], ['1997-04-01T03:00:00Z', 'Комета Хейла — Боппа в перигелии', 'Hale–Bopp at perihelion'], ['1999-08-11T11:03:00Z', 'Затмение Солнца над Европой', 'Solar eclipse over Europe'],
  ['2012-06-06T01:30:00Z', 'Прохождение Венеры по диску Солнца', 'Transit of Venus'], ['2015-07-14T11:50:00Z', '«Новые горизонты» у Плутона', 'New Horizons at Pluto'], ['2020-12-21T18:20:00Z', 'Великое соединение Юпитера и Сатурна', 'Great conjunction of Jupiter and Saturn'],
  ['2024-04-08T18:17:16Z', 'Полное затмение Солнца', 'Total solar eclipse'], ['2025-03-14T06:58:00Z', 'Полное затмение Луны', 'Total lunar eclipse'], ['2027-08-02T10:07:00Z', 'Затмение Солнца над Египтом (6 мин 39 с)', 'Eclipse over Egypt (6 min 39 s)'], ['2061-07-28T00:00:00Z', 'Возвращение кометы Галлея', 'Halley returns'],
];

const toSlider = (rate: number): number => Math.log10(rate / MIN_TIME_RATE) / DECADES;
const fromSlider = (v: number): number => MIN_TIME_RATE * 10 ** (v * DECADES);

export class TimePanel {
  readonly root: HTMLElement;
  private readonly date = el('button', { type: 'button', class: 'date', title: L('Перейти к дате', 'Go to date'), onclick: () => this.openCalendar() });
  private readonly rate = el('output', { class: 'rate' });
  private readonly effective = el('small', { class: 'effective' });
  private readonly slider = el('input', { type: 'range', min: '0', max: '1', step: '0.001', aria: { label: L('Скорость времени', 'Time rate') } });
  private readonly pause: HTMLButtonElement;
  private readonly back: HTMLButtonElement;
  private readonly now: HTMLButtonElement;
  private window: FloatingWindow | null = null;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly app: App, private readonly host: HTMLElement) {
    const t = app.time;
    this.pause = button(L('Пауза', 'Pause'), () => t.togglePause(), { icon: 'pause', iconOnly: true, class: 'big', title: L('Пауза — пробел', 'Pause — Space') });
    this.back = button(L('Обратный ход', 'Reverse'), () => t.setDirection(t.direction === 1 ? -1 : 1), { icon: 'reverse', iconOnly: true, title: L('Обратный ход времени — B', 'Reverse time — B') });
    this.now = button(L('Сейчас', 'Now'), () => app.syncToNow(), { icon: 'clock', title: L('Синхронизация с реальным временем — N', 'Synchronise with real time — N') });
    // Деления ползунка отмечают привычные скорости.
    const marks: [number, string][] = [[1e-3, '0,001×'], [1, '1×'], [60, L('мин/с', 'min/s')], [3600, L('ч/с', 'h/s')], [86400, L('сут/с', 'd/s')], [1e6, '10⁶×']];
    const scaleRow = el('div', { class: 'marks' }, ...marks.map(([v, text]) => el('button', { type: 'button', style: `left:${toSlider(v) * 100}%`, onclick: () => { t.setPaused(false); t.setRate(v); } }, text)));
    this.slider.addEventListener('input', () => {
      const v = fromSlider(Number(this.slider.value)); const near = RATE_STEPS.find((s) => Math.abs(Math.log10(s / v)) < 0.05);
      t.setRate(near ?? v);
    });
    this.root = el('div', { class: 'time panel' },
      el('div', { class: 'time-row' }, this.back, button(L('Медленнее', 'Slower'), () => t.stepRate(-1), { icon: 'slower', iconOnly: true, title: L('Медленнее — минус', 'Slower — minus') }), this.pause, button(L('Быстрее', 'Faster'), () => t.stepRate(1), { icon: 'faster', iconOnly: true, title: L('Быстрее — плюс', 'Faster — plus') }), this.date, el('div', { class: 'rate-box' }, this.rate, this.effective), this.now),
      el('div', { class: 'rate-slider' }, this.slider, scaleRow));
    this.cleanups.push(t.onChange(() => this.sync()), app.events.on('tick', () => this.update()));
    this.sync(); this.update();
  }

  private sync(): void {
    const t = this.app.time;
    this.pause.replaceChildren(icon(t.paused ? 'play' : 'pause')); this.pause.setAttribute('aria-label', t.paused ? L('Продолжить', 'Resume') : L('Пауза', 'Pause'));
    this.back.classList.toggle('active', t.direction === -1); this.now.classList.toggle('active', t.realtime);
    this.slider.value = String(toSlider(t.rate));
    this.rate.textContent = t.paused ? L('пауза', 'paused') : t.realtime ? L('реальное время', 'real time') : U.rate(t.rate * t.direction);
  }

  private update(): void {
    const t = this.app.time;
    const full = `${U.dateTime(t.utcMs, t.rate < 600)} UTC`;
    const narrow = window.innerWidth <= 700; const tiny = window.innerWidth <= 370;
    const d = new Date(t.utcMs);
    if (narrow && !Number.isNaN(d.getTime())) {
      const date = d.toLocaleDateString(locale(), { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: tiny ? '2-digit' : 'numeric' });
      const clock = d.toLocaleTimeString(locale(), { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      this.date.textContent = `${date} · ${clock}${tiny ? '' : ' UTC'}`;
    } else this.date.textContent = full;
    this.date.setAttribute('aria-label', `${L('Перейти к дате', 'Go to date')}: ${full}`);
    // Если компьютер не успевает, показывается достигнутая скорость.
    const lag = !t.paused && !t.realtime && t.rate > 1 && Math.abs(t.effectiveRate) < t.rate * 0.85;
    this.effective.textContent = lag ? `${L('факт', 'actual')} ${U.rate(t.effectiveRate)}` : '';
  }

  openCalendar(): void {
    if (this.window) { this.window.close(); return; }
    const w = new FloatingWindow(this.host, L('Переход к дате', 'Go to date'), { width: 380, class: 'calendar' }); this.window = w;
    w.onClose = () => { this.window = null; };
    const iso = new Date(this.app.time.utcMs).toISOString();
    const date = el('input', { type: 'date', value: iso.slice(0, 10), min: '0001-01-01', max: '9999-12-31' }); const clock = el('input', { type: 'time', step: '1', value: iso.slice(11, 19) });
    const jd = el('input', { type: 'text', inputMode: 'decimal', value: (this.app.time.utcMs / 86400000 + 2440587.5).toFixed(5) });
    const go = (ms: number): void => {
      if (!Number.isFinite(ms)) { this.app.notify(L('Не удалось разобрать дату', 'Could not read the date'), 'warning'); return; }
      const year = new Date(ms).getUTCFullYear();
      if (year < EPHEMERIS_YEARS[0] || year > EPHEMERIS_YEARS[1]) this.app.notify(L(`Дата вне эфемериды JPL (${EPHEMERIS_YEARS[0]}–${EPHEMERIS_YEARS[1]}): движение будет рассчитано от ближайшей опорной точки, это займёт время`, `Outside the JPL ephemeris (${EPHEMERIS_YEARS[0]}–${EPHEMERIS_YEARS[1]}): motion will be integrated from the nearest checkpoint, which takes time`), 'info');
      void this.app.seekUtc(ms);
    };
    w.body.append(
      el('div', { class: 'grid2' }, el('label', { class: 'field' }, el('span', {}, L('Дата', 'Date')), date), el('label', { class: 'field' }, el('span', {}, L('Время UTC', 'Time UTC')), clock)),
      el('div', { class: 'row' }, button(L('Перейти', 'Go'), () => go(Date.parse(`${date.value}T${clock.value || '00:00:00'}Z`)), { class: 'primary' })),
      el('label', { class: 'field' }, el('span', {}, L('Юлианская дата', 'Julian date')), jd), el('div', { class: 'row' }, button(L('Перейти к юлианской дате', 'Go to Julian date'), () => go((Number(jd.value.replace(',', '.')) - 2440587.5) * 86400000))),
      el('h3', {}, L('Исходные эпохи', 'Reference epochs')),
      el('div', { class: 'row' }, button(L('15 июля 2019, 00:00', '15 July 2019, 00:00'), () => this.app.resetTo('start2019'), { icon: 'reset' }), button('J2000.0', () => this.app.resetTo('j2000'), { icon: 'reset' })),
      el('h3', {}, L('Заметные события', 'Notable events')),
      el('div', { class: 'events' }, ...EVENTS.map(([when, ru, en]) => el('button', { type: 'button', onclick: () => go(Date.parse(when)) }, el('b', {}, U.dateOnly(Date.parse(when))), el('span', {}, L(ru, en))))),
    );
  }

  dispose(): void { this.window?.close(); for (const c of this.cleanups) c(); this.root.remove(); }
}
