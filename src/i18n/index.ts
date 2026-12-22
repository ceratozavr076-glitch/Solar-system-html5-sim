/** Язык интерфейса: пары «русский — английский» хранятся рядом с местом использования. */
import type { Language } from '../app/Settings';
import type { LocalizedText } from '../data/bodies';

let current: Language = 'ru';

export function setLanguage(language: Language): void {
  current = language;
  if (typeof document !== 'undefined') document.documentElement.lang = language;
}
export const language = (): Language => current;
/** Локаль для чисел и дат. */
export const locale = (): string => (current === 'ru' ? 'ru-RU' : 'en-GB');

/** Строка на текущем языке. */
export const L = (ru: string, en: string): string => (current === 'ru' ? ru : en);
export const localized = (text: LocalizedText): string => text[current];

/** Форма слова по числу: 1 тело, 2 тела, 5 тел. */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(Math.trunc(n)); const d = a % 10; const h = a % 100;
  if (d === 1 && h !== 11) return one;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}
