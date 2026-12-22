/** Освещение тел: выбор звезды, затмения, свет, отражённый соседними телами. */
import { AU_KM, SUN_RADIUS_KM, SUN_TEMPERATURE_K } from '../constants';
import type { BodySpec } from '../core/types';
import { dot, length, normalize, scale, sub, type Vec3 } from '../utils/math';
import type { BodyLighting, Occluder, RenderBody } from './frame';

const MAX_OCCLUDERS = 4;
/** Свет, преломлённый атмосферой Земли в тень (цвет лунного затмения). */
const REFRACTED: Readonly<Record<string, readonly [number, number, number]>> = { earth: [0.0052, 0.0009, 0.00025], titan: [0.002, 0.0008, 0.0002], venus: [0.004, 0.0024, 0.0012] };
const NO_TINT = [0, 0, 0] as const;
const DARK: BodyLighting = { sunDir: { x: 1, y: 0, z: 0 }, sunAngle: 0.005, sunColor: [0, 0, 0], sunDistance: AU_KM, occluders: [], shineDir: { x: 1, y: 0, z: 0 }, shineColor: [0, 0, 0] };

/** Светимость звезды в солнечных по радиусу и температуре. */
export function luminosity(spec: BodySpec): number {
  if (spec.kind !== 'star' || spec.appearance === 'blackhole') return 0;
  return (spec.radius / SUN_RADIUS_KM) ** 2 * ((spec.temperature ?? SUN_TEMPERATURE_K) / SUN_TEMPERATURE_K) ** 4;
}

/** Цвет чёрного тела в линейном sRGB, нормированный по яркости (приближение Танне Хелланда). */
export function starColor(temperature: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, temperature)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const linear = [r, g, b].map((v) => (Math.min(255, Math.max(0, v)) / 255) ** 2.2) as [number, number, number];
  const y = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return [linear[0] / y, linear[1] / y, linear[2] / y];
}

export function computeLighting(bodies: readonly RenderBody[]): void {
  const stars = bodies.filter((b) => b.spec.kind === 'star');
  const power = new Map(stars.map((s) => [s.id, luminosity(s.spec)]));
  const byId = new Map(bodies.map((b) => [b.id, b]));
  for (const body of bodies) {
    if (body.spec.kind === 'fragment') continue;
    let best: RenderBody | null = null; let bestFlux = 0; let second: RenderBody | null = null; let secondFlux = 0;
    for (const s of stars) {
      if (s === body) continue;
      const d = length(sub(s.position, body.position)) / AU_KM;
      const flux = power.get(s.id)! / Math.max(d * d, 1e-12);
      if (flux > bestFlux) { second = best; secondFlux = bestFlux; best = s; bestFlux = flux; } else if (flux > secondFlux) { second = s; secondFlux = flux; }
    }
    if (!best || bestFlux <= 0) { body.lighting = DARK; continue; }
    const to = sub(best.position, body.position);
    const distance = length(to);
    const sunDir = scale(to, 1 / distance);
    // Белый свет для глаза: оттенок звезды виден только у холодных и горячих звёзд.
    const tint = best.id === 'sun' && best.spec.temperature === SUN_TEMPERATURE_K ? [1, 1, 1] : starColor(best.spec.temperature ?? SUN_TEMPERATURE_K);
    const sunAngle = Math.asin(Math.min(1, best.spec.radius / distance));
    const shine = second && secondFlux > bestFlux * 1e-4
      ? { dir: normalize(sub(second.position, body.position)), color: starColor(second.spec.temperature ?? SUN_TEMPERATURE_K).map((c) => c * secondFlux) as [number, number, number] }
      : reflected(body, byId, best);
    body.lighting = {
      sunDir, sunAngle, sunDistance: distance, sunColor: [tint[0] * bestFlux, tint[1] * bestFlux, tint[2] * bestFlux],
      occluders: findOccluders(body, bodies, best, sunDir, sunAngle), shineDir: shine.dir, shineColor: shine.color,
    };
  }
}

/** Свет, отражённый родительской планетой (для планет — крупнейшим спутником не учитывается). */
function reflected(body: RenderBody, byId: ReadonlyMap<string, RenderBody>, star: RenderBody): { dir: Vec3; color: readonly [number, number, number] } {
  const parent = body.spec.parent ? byId.get(body.spec.parent) : undefined;
  if (!parent || parent === star || parent.spec.kind === 'star') return { dir: { x: 1, y: 0, z: 0 }, color: NO_TINT };
  const to = sub(parent.position, body.position); const d = length(to); const dir = scale(to, 1 / d);
  const flux = (AU_KM / length(sub(star.position, parent.position))) ** 2 * luminosity(star.spec);
  // Фаза планеты для наблюдателя на спутнике: закон Ламберта для шара.
  const cosine = -dot(dir, normalize(sub(star.position, parent.position)));
  const phase = Math.acos(Math.min(1, Math.max(-1, cosine)));
  const lambert = (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
  const k = flux * Math.max(parent.visual.reflectance, 0.3) * (2 / 3) * (parent.spec.radius / d) ** 2 * lambert;
  return { dir, color: [k, k, k * 0.95] };
}

function findOccluders(body: RenderBody, bodies: readonly RenderBody[], star: RenderBody, sunDir: Vec3, sunAngle: number): Occluder[] {
  const found: { o: Occluder; weight: number }[] = [];
  for (const other of bodies) {
    if (other === body || other === star || other.spec.kind === 'fragment' || other.spec.kind === 'spacecraft' || other.spec.kind === 'star') continue;
    const offset = sub(other.position, body.position);
    const along = dot(offset, sunDir);
    if (along <= 0) continue;
    const across = Math.sqrt(Math.max(0, dot(offset, offset) - along * along));
    if (across > body.spec.radius * 1.1 + other.spec.radius + along * sunAngle * 1.05) continue;
    // Тело, закрывающее меньше тысячной доли диска Солнца, тени не даёт.
    if (other.spec.radius / along < sunAngle * 0.03) continue;
    found.push({ o: { offset, radius: other.spec.radius, tint: REFRACTED[other.id] ?? NO_TINT }, weight: other.spec.radius / along });
  }
  return found.sort((a, b) => b.weight - a.weight).slice(0, MAX_OCCLUDERS).map((f) => f.o);
}
