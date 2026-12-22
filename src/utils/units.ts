/** Форматирование физических величин на языке интерфейса. */
import { AU_KM, C_LIGHT, DAY_S, EARTH_MASS_KG, HOUR_S, JOULES_PER_MEGATON, JULIAN_YEAR_S, RAD_TO_DEG } from '../constants';
import { L, locale } from '../i18n';

const SUPERSCRIPT: Readonly<Record<string, string>> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const DASH = '—';

/** Число с заданной точностью и разделителями разрядов. */
export function number(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return DASH;
  if (value === 0) return '0';
  const exponent = Math.floor(Math.log10(Math.abs(value)));
  if (exponent >= 9 || exponent < -4) return scientific(value, digits);
  const fraction = Math.max(0, Math.min(10, digits - 1 - exponent));
  return value.toLocaleString(locale(), { maximumFractionDigits: fraction, minimumFractionDigits: 0 });
}
/** Число с фиксированным количеством знаков: показания не «прыгают» по ширине. */
export const fixed = (value: number, digits: number): string =>
  Number.isFinite(value) ? value.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }) : DASH;

export function scientific(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return DASH;
  if (value === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(value))); const m = value / 10 ** e;
  const power = String(e).split('').map((c) => SUPERSCRIPT[c]).join('');
  return `${m.toLocaleString(locale(), { maximumFractionDigits: digits - 1 })}·10${power}`;
}

export function distance(km: number, digits = 4): string {
  const a = Math.abs(km);
  if (!Number.isFinite(km)) return DASH;
  if (a < 0.0999) return `${number(km * 1000, digits)} ${L('м', 'm')}`;
  if (a < 1e6) return `${number(km, digits)} ${L('км', 'km')}`;
  if (a < 0.1 * AU_KM) return `${number(km / 1e6, digits)} ${L('млн км', 'million km')}`;
  return `${number(km / AU_KM, digits)} ${L('а.е.', 'AU')}`;
}
export const speed = (kms: number, digits = 4): string => (Math.abs(kms) < 0.01 ? `${number(kms * 1000, digits)} ${L('м/с', 'm/s')}` : `${number(kms, digits)} ${L('км/с', 'km/s')}`);
export const acceleration = (kms2: number, digits = 3): string => `${number(kms2 * 1000, digits)} ${L('м/с²', 'm/s²')}`;
export const angle = (rad: number, digits = 2): string => `${fixed(rad * RAD_TO_DEG, digits)}°`;
export const percent = (value: number, digits = 1): string => `${number(value * 100, digits + 1)} %`;

export function mass(kg: number): string {
  if (!(kg > 0)) return DASH;
  const earths = kg / EARTH_MASS_KG;
  const text = `${scientific(kg, 4)} ${L('кг', 'kg')}`;
  return earths > 1e-3 ? `${text} (${number(earths, 4)} ${L('массы Земли', 'Earth masses')})` : text;
}

export function duration(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(seconds)) return DASH;
  if (s < 1) return `${number(seconds * 1000, 3)} ${L('мс', 'ms')}`;
  if (s < 120) return `${number(seconds, 3)} ${L('с', 's')}`;
  if (s < 2 * HOUR_S) return `${number(seconds / 60, 3)} ${L('мин', 'min')}`;
  if (s < 2 * DAY_S) return `${number(seconds / HOUR_S, 4)} ${L('ч', 'h')}`;
  if (s < 2 * JULIAN_YEAR_S) return `${number(seconds / DAY_S, 5)} ${L('сут', 'd')}`;
  const years = seconds / JULIAN_YEAR_S;
  if (Math.abs(years) >= 1e9) return `${number(years / 1e9, 3)} ${L('млрд лет', 'Gyr')}`;
  if (Math.abs(years) >= 1e6) return `${number(years / 1e6, 3)} ${L('млн лет', 'Myr')}`;
  return `${number(years, 5)} ${L('лет', 'yr')}`;
}

export const lightTime = (km: number): string => duration(km / C_LIGHT);

export function temperature(kelvin: number): string {
  return Number.isFinite(kelvin) ? `${number(Math.round(kelvin), 5)} К (${number(Math.round(kelvin - 273.15), 5)} °C)` : DASH;
}

export function pressure(pa: number | null): string {
  if (pa === null) return L('нет твёрдой поверхности', 'no solid surface');
  if (pa >= 1e4) return `${number(pa / 101325, 3)} ${L('атм', 'atm')}`;
  return `${number(pa, 3)} ${L('Па', 'Pa')}`;
}

/** Энергия с тротиловым эквивалентом. */
export function energy(joules: number): string {
  if (!(joules > 0)) return DASH;
  const mt = joules / JOULES_PER_MEGATON;
  const tnt = mt >= 1e9 ? `${scientific(mt, 3)} ${L('Мт', 'Mt')}` : mt >= 1 ? `${number(mt, 3)} ${L('Мт', 'Mt')}` : mt >= 1e-3 ? `${number(mt * 1e3, 3)} ${L('кт', 'kt')}` : `${number(mt * 1e6, 3)} ${L('т', 't')}`;
  return `${scientific(joules, 3)} ${L('Дж', 'J')} (${tnt} ${L('в тротиловом эквиваленте', 'of TNT')})`;
}
export const power = (watts: number): string => (watts > 0 ? `${scientific(watts, 3)} ${L('Вт', 'W')}` : DASH);

/** Скорость времени: «1×», «1 ч/с», «10 сут/с». */
export function rate(value: number): string {
  const v = Math.abs(value); const sign = value < 0 ? '−' : '';
  if (v === 0) return L('пауза', 'paused');
  if (v < 60) return `${sign}${number(v, 3)}×`;
  if (v < HOUR_S) return `${sign}${number(v / 60, 3)} ${L('мин/с', 'min/s')}`;
  if (v < DAY_S) return `${sign}${number(v / HOUR_S, 3)} ${L('ч/с', 'h/s')}`;
  return `${sign}${number(v / DAY_S, 3)} ${L('сут/с', 'd/s')}`;
}

/** Дата и время UTC; даты вне диапазона календаря показываются годом. */
export function dateTime(utcMs: number, seconds = true): string {
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleString(locale(), { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' as const } : {}), ...(d.getUTCFullYear() <= 0 ? { era: 'short' as const } : {}) });
}
export const dateOnly = (utcMs: number): string => { const d = new Date(utcMs); return Number.isNaN(d.getTime()) ? DASH : d.toLocaleDateString(locale(), { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }); };

export const latitude = (rad: number): string => `${fixed(Math.abs(rad * RAD_TO_DEG), 2)}° ${rad >= 0 ? L('с. ш.', 'N') : L('ю. ш.', 'S')}`;
export const longitude = (rad: number): string => `${fixed(Math.abs(rad * RAD_TO_DEG), 2)}° ${rad >= 0 ? L('в. д.', 'E') : L('з. д.', 'W')}`;
