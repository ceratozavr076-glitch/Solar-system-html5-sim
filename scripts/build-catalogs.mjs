#!/usr/bin/env node
/**
 * Подготовка каталогов: звёзды Hipparcos, реальные орбиты малых тел из JPL SBDB, профиль колец Сатурна.
 *
 * Результат:
 *   src/data/catalogs/stars.bin        — направление (эклиптика J2000), звёздная величина, цвет B−V
 *   src/data/catalogs/smallbodies.bin  — элементы орбит и абсолютная величина
 *   src/data/catalogs/rings.bin        — цвет, прозрачность и рассеяние колец Сатурна
 *
 * Запуск: node scripts/build-catalogs.mjs [каталог-с-исходниками]
 * Недостающие исходники загружаются из VizieR и JPL; профиль колец — с сайта Б. Йонссона.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src/data/catalogs');
const RAW = resolve(process.argv[2] ?? `${homedir()}/.cache/raw/misc`);
const DEG = Math.PI / 180;
const OBLIQUITY = (84381.448 / 3600) * DEG;
const JD_J2000 = 2451545;
/** Гауссова постоянная: среднее движение на 1 а.е., рад/сут. */
const GAUSS_K = 0.01720209894846;

const HIPPARCOS_URL = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=I/239/hip_main'
  + '&-out=HIP,RAICRS,DEICRS,Vmag,B-V,Plx,pmRA,pmDE,SpType&-out.max=unlimited';
const RINGS_URL = 'https://bjj.mmedia.is/data/s_rings/';
const SBDB_URL = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';
/** Группы: код в файле, фильтр SBDB, предел абсолютной величины (выборка полна до этого предела). */
const GROUPS = [
  { code: 0, selector: { 'sb-class': 'MBA' }, limit: 14.0 },
  { code: 0, selector: { 'sb-class': 'IMB' }, limit: 16.0 },
  { code: 0, selector: { 'sb-class': 'OMB' }, limit: 14.0 },
  { code: 1, selector: { 'sb-class': 'TJN' }, limit: 13.8 },
  { code: 2, selector: { 'sb-class': 'TNO' }, limit: 9.2 },
  { code: 3, selector: { 'sb-class': 'CEN' }, limit: 14 },
  { code: 4, selector: { 'sb-group': 'neo' }, limit: 18 },
];
/** Тела, которые рассчитываются физическим движком, в поясах не повторяются. */
const SIMULATED = new Set(['1', '2', '4', '134340', '136199', '136472', '136108']);

const text = async (name, url) => {
  try { return await readFile(resolve(RAW, name), 'utf8'); } catch {
    console.log(`загрузка ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.text();
  }
};

async function stars() {
  const rows = (await text('hip.tsv', HIPPARCOS_URL)).split('\n').filter((l) => /^\s*\d+\t/.test(l)).map((l) => l.split('\t').map((v) => v.trim()));
  const epochYears = 2019.54 - 1991.25;
  const list = [];
  for (const [hip, ra, dec, mag, bv, , pmRa, pmDec] of rows) {
    if (!ra || !dec || !mag) continue;
    const d = (Number(dec) + (Number(pmDec || 0) * epochYears) / 3.6e6) * DEG;
    const a = (Number(ra) + (Number(pmRa || 0) * epochYears) / 3.6e6 / Math.cos(d)) * DEG;
    const x = Math.cos(d) * Math.cos(a); const y = Math.cos(d) * Math.sin(a); const z = Math.sin(d);
    list.push({ hip: Number(hip), mag: Number(mag), bv: bv === '' ? 0.6 : Number(bv),
      x, y: Math.cos(OBLIQUITY) * y + Math.sin(OBLIQUITY) * z, z: -Math.sin(OBLIQUITY) * y + Math.cos(OBLIQUITY) * z });
  }
  list.sort((p, q) => p.mag - q.mag);
  const STRIDE = 12;
  const buffer = Buffer.alloc(8 + list.length * STRIDE);
  buffer.write('STAR', 0, 'latin1'); buffer.writeUInt32LE(list.length, 4);
  list.forEach((s, i) => {
    const o = 8 + i * STRIDE;
    buffer.writeInt16LE(Math.round(s.x * 32767), o); buffer.writeInt16LE(Math.round(s.y * 32767), o + 2); buffer.writeInt16LE(Math.round(s.z * 32767), o + 4);
    buffer.writeInt16LE(Math.round(s.mag * 1000), o + 6);
    buffer.writeInt8(Math.max(-128, Math.min(127, Math.round(s.bv * 50))), o + 8);
    buffer.writeUIntLE(s.hip, o + 9, 3);
  });
  await writeFile(resolve(OUT, 'stars.bin'), buffer);
  console.log(`звёзды: ${list.length}, ${(buffer.length / 1e6).toFixed(2)} МБ, ярчайшие HIP: ${list.slice(0, 5).map((s) => `${s.hip} (${s.mag})`).join(', ')}`);
}

async function smallBodies() {
  const rows = [];
  for (const { code, selector, limit } of GROUPS) {
    const url = new URL(SBDB_URL);
    const query = { fields: 'pdes,a,e,i,om,w,ma,epoch,H', 'sb-kind': 'a', ...selector, 'sb-cdata': JSON.stringify({ AND: [`H|LT|${limit}`] }) };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`SBDB: HTTP ${response.status}`);
    const { data } = await response.json();
    let kept = 0;
    for (const [designation, ...values] of data) {
      const [a, e, i, om, w, ma, epoch, H] = values.map(Number);
      if (SIMULATED.has(designation) || !(a > 0) || !(e >= 0 && e < 0.985) || !Number.isFinite(H + i + om + w + ma + epoch)) continue;
      const n = GAUSS_K / a ** 1.5;
      const m0 = (ma * DEG + n * (JD_J2000 - epoch)) % (2 * Math.PI);
      rows.push([a, e, i * DEG, om * DEG, w * DEG, m0, H, code]);
      kept++;
    }
    console.log(`${JSON.stringify(selector)}: ${kept}`);
  }
  rows.sort((p, q) => p[7] - q[7] || p[6] - q[6]);
  const data = new Float32Array(rows.length * 8);
  rows.forEach((r, i) => data.set(r, i * 8));
  const header = Buffer.alloc(8);
  header.write('SMLB', 0, 'latin1'); header.writeUInt32LE(rows.length, 4);
  await writeFile(resolve(OUT, 'smallbodies.bin'), Buffer.concat([header, Buffer.from(data.buffer)]));
  console.log(`малые тела: ${rows.length}, ${((data.byteLength + 8) / 1e6).toFixed(2)} МБ`);
}

async function rings() {
  const read = async (name, remote) => (await text(name, RINGS_URL + remote)).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const [color, transparency, back, forward, unlit] = await Promise.all([
    read('ring_color.txt', 'sat_rings_color.txt'), read('ring_transparency.txt', 'transparency.txt'),
    read('ring_backscattered.txt', 'backscattered.txt'), read('ring_forwardscattered.txt', 'forwardscattered.txt'), read('ring_unlitside.txt', 'unlitside.txt'),
  ]);
  const samples = 13177; const width = 4096;
  const inner = 74510; const outer = 140390;
  /** Среднее по интервалу исходных отсчётов: узкие щели не пропадают при уменьшении. */
  const box = (rows, column, i) => {
    const from = (i / width) * samples; const to = ((i + 1) / width) * samples;
    let sum = 0; let weight = 0;
    for (let k = Math.floor(from); k < to; k++) { const w = Math.min(k + 1, to) - Math.max(k, from); sum += (rows[k]?.[column] ?? 0) * w; weight += w; }
    return sum / weight;
  };
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const pixels = Buffer.alloc(width * 2 * 4);
  for (let i = 0; i < width; i++) {
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = byte(box(color, c, i));
    pixels[i * 4 + 3] = byte(1 - box(transparency, 0, i));
    const o = (width + i) * 4;
    pixels[o] = byte(box(back, 0, i)); pixels[o + 1] = byte(box(forward, 0, i)); pixels[o + 2] = byte(box(unlit, 0, i)); pixels[o + 3] = 255;
  }
  const header = Buffer.alloc(16);
  header.write('RING', 0, 'latin1'); header.writeUInt32LE(width, 4); header.writeFloatLE(inner, 8); header.writeFloatLE(outer, 12);
  await writeFile(resolve(OUT, 'rings.bin'), Buffer.concat([header, pixels]));
  console.log('кольца Сатурна: 4096 отсчётов');
}

await mkdir(OUT, { recursive: true });
await stars();
await smallBodies();
await rings();
