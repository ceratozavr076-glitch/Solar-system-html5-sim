#!/usr/bin/env node
/**
 * Преобразует ядро NAIF pck00011.tpc (отчёт IAU WGCCRE 2015) в типизированную таблицу
 * элементов вращения для тел симулятора: src/data/rotation.generated.ts.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const URL_PCK = 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc';
const IDS = {
  sun: 10, mercury: 199, venus: 299, earth: 399, moon: 301, mars: 499, phobos: 401, deimos: 402,
  jupiter: 599, io: 501, europa: 502, ganymede: 503, callisto: 504,
  saturn: 699, mimas: 601, enceladus: 602, tethys: 603, dione: 604, rhea: 605, titan: 606, iapetus: 608,
  uranus: 799, ariel: 701, umbriel: 702, titania: 703, oberon: 704, miranda: 705,
  neptune: 899, triton: 801, pluto: 999, charon: 901, ceres: 2000001, pallas: 2000002, vesta: 2000004,
};

const text = await (await fetch(URL_PCK)).text();
const vars = {};
for (const block of text.matchAll(/\\begindata([\s\S]*?)(?=\\begintext|$)/g)) {
  for (const m of block[1].matchAll(/(BODY\d+_\w+)\s*=\s*\(([^)]*)\)/g)) {
    vars[m[1]] = m[2].trim().split(/\s+/).map((v) => Number(v.replace(/D/i, 'E')));
  }
  // Скалярные переменные ядра записаны без скобок (например, BODY4_MAX_PHASE_DEGREE = 2).
  for (const m of block[1].matchAll(/(BODY\d+_\w+)\s*=\s*(\d+)\s*$/gm)) vars[m[1]] = [Number(m[2])];
}
const trim = (a) => { const b = [...a]; while (b.length && b[b.length - 1] === 0) b.pop(); return b; };
const out = {};
for (const [name, id] of Object.entries(IDS)) {
  const g = (k) => vars[`BODY${id}_${k}`];
  const system = id > 2000000 || id === 10 ? 0 : Math.floor(id / 100);
  const angles = vars[`BODY${system}_NUT_PREC_ANGLES`] ?? [];
  const degree = (vars[`BODY${system}_MAX_PHASE_DEGREE`]?.[0] ?? 1) + 1;
  const ra = g('NUT_PREC_RA') ?? []; const dec = g('NUT_PREC_DEC') ?? []; const pm = g('NUT_PREC_PM') ?? [];
  const terms = [];
  for (let i = 0; i < Math.max(ra.length, dec.length, pm.length); i++) {
    const c = [ra[i] ?? 0, dec[i] ?? 0, pm[i] ?? 0];
    if (c.some((v) => v !== 0)) terms.push([trim(angles.slice(i * degree, (i + 1) * degree)), ...c]);
  }
  out[name] = { ra: trim(g('POLE_RA')), dec: trim(g('POLE_DEC')), w: trim(g('PM')), terms };
}
await writeFile(resolve(ROOT, 'src/data/rotation.generated.ts'), `/**
 * Файл создан автоматически: scripts/build-rotation.mjs.
 * Источник: NAIF pck00011.tpc (IAU WGCCRE 2015, Archinal et al. 2018).
 * ra, dec — градусы, многочлены по юлианским столетиям TDB; w — градусы, многочлен по суткам TDB.
 * terms: [аргумент (град., по столетиям), амплитуда ra (sin), dec (cos), w (sin)].
 */
export type RotationTerm = readonly [readonly number[], number, number, number];

export interface RotationModel {
  readonly ra: readonly number[];
  readonly dec: readonly number[];
  readonly w: readonly number[];
  readonly terms: readonly RotationTerm[];
}

export const IAU_ROTATION: Readonly<Record<string, RotationModel>> = {
${Object.entries(out).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join('\n')}
};
`);
console.log(`Готово: ${Object.keys(out).length} тел`);
