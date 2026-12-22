/** Точки Лагранжа L1–L5 для пары тел с учётом фактического расстояния между ними. */
import { add, cross, normalize, scale, type Vec3 } from '../utils/math';

export interface LagrangeSet { L1: Vec3; L2: Vec3; L3: Vec3; L4: Vec3; L5: Vec3 }

const ITERATIONS = 60;

/** Корень уравнения равновесия на линии тел: x — координата в долях расстояния, начало в главном теле. */
function collinear(ratio: number, start: number): number {
  // Вращающаяся система: главное тело в −μ, малое в 1−μ, μ = ratio.
  const f = (x: number): number => x - ((1 - ratio) * (x + ratio)) / Math.abs(x + ratio) ** 3 - (ratio * (x - 1 + ratio)) / Math.abs(x - 1 + ratio) ** 3;
  const df = (x: number): number => 1 + (2 * (1 - ratio)) / Math.abs(x + ratio) ** 3 + (2 * ratio) / Math.abs(x - 1 + ratio) ** 3;
  let x = start;
  for (let k = 0; k < ITERATIONS; k++) {
    const step = f(x) / df(x);
    x -= step;
    if (Math.abs(step) < 1e-15) break;
  }
  return x + ratio;
}

/**
 * @param r вектор от главного тела к малому, км; v — относительная скорость, км/с.
 * Результат — положения относительно главного тела.
 */
export function lagrangePoints(muPrimary: number, muSecondary: number, r: Vec3, v: Vec3): LagrangeSet {
  const ratio = muSecondary / (muPrimary + muSecondary);
  const hill = Math.cbrt(ratio / 3);
  const normal = normalize(cross(r, v), { x: 0, y: 0, z: 1 });
  const side = cross(normal, r);
  const triangle = (sign: number): Vec3 => add(scale(r, 0.5), scale(side, (sign * Math.sqrt(3)) / 2));
  return {
    L1: scale(r, collinear(ratio, 1 - ratio - hill)),
    L2: scale(r, collinear(ratio, 1 - ratio + hill)),
    L3: scale(r, collinear(ratio, -1 - (5 * ratio) / 12)),
    L4: triangle(1),
    L5: triangle(-1),
  };
}
