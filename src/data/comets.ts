/** Кометы: физические параметры ядер, газопроизводительность и облик хвостов. */
import type { LocalizedText } from './bodies';

export interface CometInfo {
  id: string;
  name: LocalizedText;
  /** Радиус ядра, км. */
  radius: number;
  /** Абсолютная звёздная величина комы и показатель роста блеска. */
  absoluteMagnitude: number;
  activity: number;
  color: string;
  dustColor: string;
  ionColor: string;
  description: LocalizedText;
}

const t = (ru: string, en: string): LocalizedText => ({ ru, en });

export const COMETS: readonly CometInfo[] = [
  { id: 'halley', name: t('Комета Галлея (1P)', 'Halley (1P)'), radius: 5.5, absoluteMagnitude: 5.5, activity: 8, color: '#cfe0ea', dustColor: '#ffe7c4', ionColor: '#7db4ff',
    description: t('Возвращается каждые 75–76 лет; ближайший перигелий — июль 2061 года.', 'Returns every 75–76 years; next perihelion in July 2061.') },
  { id: 'encke', name: t('Комета Энке (2P)', 'Encke (2P)'), radius: 2.4, absoluteMagnitude: 11.5, activity: 15, color: '#c7d4d6', dustColor: '#f2e2c8', ionColor: '#8fd0ff',
    description: t('Самый короткий период среди ярких комет — 3,3 года. Источник потока Таурид.', 'The shortest period of any bright comet, 3.3 years. Parent of the Taurids.') },
  { id: 'churyumov', name: t('Чурюмова — Герасименко (67P)', 'Churyumov–Gerasimenko (67P)'), radius: 1.7, absoluteMagnitude: 11.0, activity: 10, color: '#c4c0b8', dustColor: '#f6e2c0', ionColor: '#86baff',
    description: t('Двойное ядро; в 2014 году на него сел аппарат «Филы».', 'A two-lobed nucleus; the Philae lander touched down in 2014.') },
  { id: 'wirtanen', name: t('Комета Виртанена (46P)', 'Wirtanen (46P)'), radius: 0.6, absoluteMagnitude: 10.3, activity: 10, color: '#c6e6d3', dustColor: '#efe8cf', ionColor: '#8ccfff',
    description: t('В 2018 году прошла в 11,6 млн км от Земли.', 'Passed 11.6 million km from Earth in 2018.') },
  { id: 'ponsbrooks', name: t('Понса — Брукса (12P)', 'Pons–Brooks (12P)'), radius: 15, absoluteMagnitude: 5.0, activity: 12, color: '#cfe6dc', dustColor: '#ffe9ca', ionColor: '#84c4ff',
    description: t('Период 71 год; перигелий в апреле 2024 года сопровождался вспышками.', 'A 71-year orbit; its April 2024 perihelion came with outbursts.') },
  { id: 'halebopp', name: t('Хейла — Боппа (C/1995 O1)', 'Hale–Bopp (C/1995 O1)'), radius: 30, absoluteMagnitude: -0.8, activity: 7.5, color: '#e6ecf0', dustColor: '#fff0d2', ionColor: '#6fa8ff',
    description: t('Большая комета 1997 года, видимая невооружённым глазом 18 месяцев.', 'The Great Comet of 1997, visible to the naked eye for 18 months.') },
  { id: 'neowise', name: t('NEOWISE (C/2020 F3)', 'NEOWISE (C/2020 F3)'), radius: 2.5, absoluteMagnitude: 7.5, activity: 11, color: '#e8e2d6', dustColor: '#ffe2b4', ionColor: '#7fb2ff',
    description: t('Яркая комета июля 2020 года, перигелий на расстоянии 0,29 а.е.', 'The bright comet of July 2020, with perihelion at 0.29 AU.') },
  { id: 'tsuchinshan', name: t('Цзыцзиньшань — ATLAS (C/2023 A3)', 'Tsuchinshan–ATLAS (C/2023 A3)'), radius: 5.9, absoluteMagnitude: 5.2, activity: 9, color: '#eee4d2', dustColor: '#ffe6bd', ionColor: '#86baff',
    description: t('Перигелий 27 сентября 2024 года; хвост протянулся на 20° неба.', 'Perihelion on 27 September 2024; its tail stretched 20° across the sky.') },
  { id: 'borisov', name: t('Борисова (2I)', 'Borisov (2I)'), radius: 0.5, absoluteMagnitude: 12.0, activity: 9, color: '#d6dfe0', dustColor: '#f6e6cd', ionColor: '#8ec7ff',
    description: t('Первая межзвёздная комета, открыта Г. Борисовым в 2019 году; эксцентриситет 3,36.', 'The first interstellar comet, found by G. Borisov in 2019; eccentricity 3.36.') },
  { id: 'atlas3i', name: t('3I/ATLAS', '3I/ATLAS'), radius: 1.4, absoluteMagnitude: 10.5, activity: 10, color: '#cfe8dd', dustColor: '#f8e6ca', ionColor: '#86c6ff',
    description: t('Третий известный межзвёздный объект; перигелий в октябре 2025 года.', 'The third known interstellar object; perihelion in October 2025.') },
];
