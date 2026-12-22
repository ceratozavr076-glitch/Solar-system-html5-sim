#!/usr/bin/env node
/**
 * Загрузка векторов состояния из NASA/JPL Horizons.
 *
 * Результат:
 *   src/data/ephemeris.generated.ts   — состояния на J2000.0 и 15.07.2019 00:00 UTC
 *   src/data/catalogs/checkpoints.bin  — годовая сетка опорных состояний 1801…2199
 *   src/tests/fixtures/horizons.json  — независимые контрольные точки для unit-тестов
 *
 * Запуск: npm run ephemeris:update
 * Система координат: барицентр Солнечной системы, эклиптика J2000 (ICRF), км и км/с, геометрические состояния.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const REQUEST_PAUSE_MS = 120;
const FIRST_YEAR = 1801;
const LAST_YEAR = 2199;

/** id симулятора → команда Horizons */
const BODIES = [
  ['sun', '10'], ['mercury', '199'], ['venus', '299'], ['earth', '399'], ['moon', '301'],
  ['mars', '499'], ['phobos', '401'], ['deimos', '402'],
  ['jupiter', '599'], ['io', '501'], ['europa', '502'], ['ganymede', '503'], ['callisto', '504'],
  ['saturn', '699'], ['mimas', '601'], ['enceladus', '602'], ['tethys', '603'], ['dione', '604'],
  ['rhea', '605'], ['titan', '606'], ['iapetus', '608'],
  ['uranus', '799'], ['miranda', '705'], ['ariel', '701'], ['umbriel', '702'], ['titania', '703'], ['oberon', '704'],
  ['neptune', '899'], ['triton', '801'], ['pluto', '999'], ['charon', '901'],
  ['ceres', 'DES=2000001;'], ['pallas', 'DES=2000002;'], ['vesta', 'DES=2000004;'],
  ['eris', 'DES=2136199;'], ['makemake', 'DES=2136472;'], ['haumea', 'DES=2136108;'],
  ['halley', 'DES=1P;CAP;NOFRAG;'], ['encke', 'DES=2P;CAP;NOFRAG;'], ['churyumov', 'DES=67P;CAP;NOFRAG;'],
  ['wirtanen', 'DES=46P;CAP;NOFRAG;'], ['ponsbrooks', 'DES=12P;CAP;NOFRAG;'],
  ['halebopp', 'DES=C/1995 O1;NOFRAG;'], ['neowise', 'DES=C/2020 F3;NOFRAG;'],
  ['tsuchinshan', 'DES=C/2023 A3;NOFRAG;'], ['borisov', 'DES=C/2019 Q4;NOFRAG;'], ['atlas3i', 'DES=C/2025 N1;NOFRAG;'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Запрос таблицы векторов; возвращает строки [jd, x, y, z, vx, vy, vz] и имя источника. */
async function vectors(command, extra) {
  const params = {
    format: 'text', COMMAND: `'${command}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'VECTORS'",
    CENTER: "'500@0'", VEC_TABLE: "'2'", REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'ICRF'",
    OUT_UNITS: "'KM-S'", CSV_FORMAT: "'YES'", VEC_CORR: "'NONE'", ...extra,
  };
  const url = `${API}?${new URLSearchParams(params)}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      const text = await res.text();
      const table = text.match(/\$\$SOE\s*([\s\S]*?)\$\$EOE/);
      if (!table) throw new Error(text.slice(-600));
      const rows = table[1].trim().split('\n').map((line) => {
        const c = line.split(',').map((s) => s.trim());
        return [Number(c[0]), ...c.slice(2, 8).map(Number)];
      });
      const source = text.match(/Target body name:\s*(.+?)\s*\{source:\s*(.+?)\}/);
      await sleep(REQUEST_PAUSE_MS);
      return { rows, target: source?.[1]?.trim() ?? command, source: source?.[2]?.trim() ?? '' };
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(1500 * attempt);
    }
  }
}

/** Наблюдательная таблица: астрометрические прямое восхождение и склонение из центра Земли. */
async function observer(command) {
  const params = {
    format: 'text', COMMAND: `'${command}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'500@399'", TLIST: "'2458679.5'", TIME_TYPE: "'UT'", QUANTITIES: "'1,20'", ANG_FORMAT: "'DEG'",
    EXTRA_PREC: "'YES'", CSV_FORMAT: "'YES'",
  };
  const text = await (await fetch(`${API}?${new URLSearchParams(params)}`)).text();
  await sleep(REQUEST_PAUSE_MS);
  const table = text.match(/\$\$SOE\s*([\s\S]*?)\$\$EOE/);
  if (!table) return null;
  const c = table[1].trim().split(',').map((s) => s.trim());
  const nums = c.filter((s) => /^-?\d+\.\d+$/.test(s)).map(Number);
  return { ra: nums[0], dec: nums[1], distanceAu: nums[2] };
}

const TEST_UTC_JD = {
  '2010-01-01T00:00Z': 2455197.5,
  '2015-07-14T11:50Z': 2457217.993055556,
  '2019-07-16T21:30:43Z': 2458681.396331019,
  '2019-07-25T00:00Z': 2458689.5,
  '2019-10-23T00:00Z': 2458779.5,
  '2020-07-15T00:00Z': 2459045.5,
  '2024-04-08T18:17:16Z': 2460409.261990741,
  '2026-12-22T00:00Z': 2461396.5,
};

async function main() {
  await mkdir(resolve(ROOT, 'src/data/catalogs'), { recursive: true });
  await mkdir(resolve(ROOT, 'src/tests/fixtures'), { recursive: true });
  const j2000 = {}; const start = {}; const sources = {}; const grid = {}; const fixtures = {}; const sky = {};
  let gridJd = null;

  for (const [id, cmd] of BODIES) {
    const yearly = await vectors(cmd, {
      START_TIME: `'${FIRST_YEAR}-01-01'`, STOP_TIME: `'${LAST_YEAR}-01-02'`, STEP_SIZE: "'1 year'", TIME_TYPE: "'TDB'",
    });
    const e0 = await vectors(cmd, { TLIST: "'2451545.0'", TLIST_TYPE: "'JD'", TIME_TYPE: "'TDB'" });
    const e1 = await vectors(cmd, { TLIST: "'2458679.5'", TLIST_TYPE: "'JD'", TIME_TYPE: "'UT'" });
    const chk = await vectors(cmd, {
      TLIST: Object.values(TEST_UTC_JD).map((v) => `'${v}'`).join(' '), TLIST_TYPE: "'JD'", TIME_TYPE: "'UT'",
    });
    grid[id] = yearly.rows; gridJd ??= yearly.rows.map((r) => r[0]);
    j2000[id] = e0.rows[0].slice(1); start[id] = e1.rows[0].slice(1);
    sources[id] = `${e1.target} — ${e1.source}`;
    fixtures[id] = Object.fromEntries(Object.keys(TEST_UTC_JD).map((k, i) => [k, chk.rows[i].slice(1)]));
    if (id !== 'earth') sky[id] = await observer(cmd);
    console.log(id.padEnd(12), String(yearly.rows.length).padStart(4), sources[id]);
  }

  const ids = BODIES.map(([id]) => id);
  const n = gridJd.length; const m = ids.length;
  for (const id of ids) if (grid[id].length !== n) throw new Error(`Неполная сетка для ${id}: ${grid[id].length} из ${n}`);

  // Бинарный формат: 'SSCP' | u32 версия | u32 эпох | u32 тел | f64[эпох] JD(TDB) | f64[эпох][тел][6]
  const header = 16; const buf = new ArrayBuffer(header + 8 * n + 8 * n * m * 6);
  const view = new DataView(buf);
  [...'SSCP'].forEach((ch, i) => view.setUint8(i, ch.charCodeAt(0)));
  view.setUint32(4, 1, true); view.setUint32(8, n, true); view.setUint32(12, m, true);
  let o = header;
  for (const jd of gridJd) { view.setFloat64(o, jd, true); o += 8; }
  for (let i = 0; i < n; i++) for (const id of ids) for (let k = 1; k <= 6; k++) { view.setFloat64(o, grid[id][i][k], true); o += 8; }
  await writeFile(resolve(ROOT, 'src/data/catalogs/checkpoints.bin'), Buffer.from(buf));

  const fmt = (obj) => ids.map((id) => `  ${id}: [${obj[id].join(', ')}],`).join('\n');
  const stamp = new Date().toISOString().slice(0, 10);
  await writeFile(resolve(ROOT, 'src/data/ephemeris.generated.ts'), `/**
 * Файл создан автоматически: scripts/fetch-ephemeris.mjs (${stamp}).
 * Источник: NASA/JPL Horizons. Барицентр Солнечной системы, эклиптика J2000 (ICRF), км и км/с.
 */

/** Кортеж [x, y, z, vx, vy, vz] */
export type StateTuple = readonly [number, number, number, number, number, number];

/** Порядок тел в бинарном файле опорных состояний. */
export const CHECKPOINT_BODY_ORDER: readonly string[] = ${JSON.stringify(ids)};

/** Дата загрузки данных из Horizons. */
export const EPHEMERIS_RETRIEVED = '${stamp}';

/** Источник решения для каждого тела (эфемерида JPL). */
export const EPHEMERIS_SOURCES: Readonly<Record<string, string>> = ${JSON.stringify(sources, null, 2)};

/** Состояния на J2000.0 (JD 2451545.0 TDB). */
export const STATES_J2000: Readonly<Record<string, StateTuple>> = {
${fmt(j2000)}
};

/** Состояния на 15.07.2019 00:00:00 UTC. */
export const STATES_2019_07_15: Readonly<Record<string, StateTuple>> = {
${fmt(start)}
};
`);
  await writeFile(resolve(ROOT, 'src/tests/fixtures/horizons.json'),
    JSON.stringify({ retrieved: stamp, epochsUtcJd: TEST_UTC_JD, states: fixtures, astrometric20190715: sky }, null, 1));
  console.log(`Готово: ${m} тел, ${n} эпох, ${(buf.byteLength / 1024).toFixed(0)} КБ`);
}

main().catch((err) => { console.error('Ошибка загрузки эфемерид:', err); process.exit(1); });
