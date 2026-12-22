// Общие функции шейдеров: шум, фотометрия, затмения, таблицы атмосферы, модель отражения.
#define PI 3.141592653589793
#define TAU 6.283185307179586
#define MAX_RADIANCE 48000.0

uniform float uExposure;      // предэкспозиция: яркость белой поверхности у цели равна единице
uniform float uTime;           // время анимации, с
uniform float uDirectOutput;  // 1 — вывод сразу на экран (WebXR), 0 — в буфер HDR

float saturate1(float v) { return clamp(v, 0.0, 1.0); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sq(float v) { return v * v; }

// ACES в приближении С. Хилла (RRT + ODT).
vec3 acesFitted(vec3 color) {
  const mat3 inputMat = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outputMat = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  color = inputMat * color;
  vec3 a = color * (color + 0.0245786) - 0.000090537;
  vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
  return clamp(outputMat * (a / b), 0.0, 1.0);
}
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

// Запись яркости: в буфер HDR или, при выводе в шлем, с тональной компрессией.
vec4 finish(vec3 radiance, float alpha) {
  radiance = min(max(radiance, 0.0), MAX_RADIANCE);
  if (uDirectOutput > 0.5) radiance = toSrgb(acesFitted(radiance));
  return vec4(radiance, alpha);
}

// ─── Шум ────────────────────────────────────────────────────────────────────
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash33(vec3 p) { return vec3(pcg3(uvec3(ivec3(floor(p)) + 65536))) * (1.0 / 4294967295.0); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

float gradientNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n[8];
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    n[k] = dot(hash33(i + o) * 2.0 - 1.0, f - o);
  }
  return mix(mix(mix(n[0], n[1], u.x), mix(n[2], n[3], u.x), u.y), mix(mix(n[4], n[5], u.x), mix(n[6], n[7], u.x), u.y), u.z);
}
float fbm(vec3 p, int octaves) {
  float s = 0.0; float a = 0.5;
  for (int k = 0; k < octaves; k++) { s += a * gradientNoise(p); p = p * 2.03 + 17.17; a *= 0.5; }
  return s;
}

// ─── Равнопромежуточная проекция ────────────────────────────────────────────
// Направление в осях тела: X — нулевой меридиан, Z — северный полюс. Шов на 180° убирается выбором меньшей производной.
vec2 mapUv(vec3 d) {
  float u = atan(d.y, d.x) / TAU + 0.5;
  float shifted = fract(u + 0.5) - 0.5;
  u = fwidth(u) <= fwidth(shifted) + 1e-6 ? u : shifted;
  return vec2(u, 0.5 - asin(clamp(d.z, -1.0, 1.0)) / PI);
}
vec2 mapUvLod(vec3 d) { return vec2(atan(d.y, d.x) / TAU + 0.5, 0.5 - asin(clamp(d.z, -1.0, 1.0)) / PI); }

// ─── Затмения: доля солнечного диска, не закрытая телом ─────────────────────
float discVisibility(vec3 toOccluder, float radius, vec3 sunDir, float sunAngle) {
  float along = dot(toOccluder, sunDir);
  if (along <= 0.0) return 1.0;
  float dist = length(toOccluder);
  float occluder = asin(min(radius / dist, 1.0));
  float separation = atan(length(cross(toOccluder, sunDir)), along);
  float covered = occluder >= sunAngle ? 1.0 : sq(occluder / sunAngle);
  float t = (sunAngle + occluder - separation) / (2.0 * min(sunAngle, occluder));
  return 1.0 - covered * smoothstep(0.0, 1.0, t);
}

// ─── Таблицы атмосферы (раскладка Брунетона) ────────────────────────────────
struct AtmosphereModel { float ground; float top; };

vec2 transmittanceUv(AtmosphereModel a, float h, float mu) {
  float thickness = a.top - a.ground;
  float H = sqrt(thickness * (a.top + a.ground));
  float r = a.ground + h;
  float rho = sqrt(max(h * (2.0 * a.ground + h), 0.0));
  float d = max(0.0, -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + a.top * a.top, 0.0)));
  float dMin = a.top - r; float dMax = rho + H;
  return vec2((d - dMin) / max(dMax - dMin, 1e-4) * (255.0 / 256.0) + 0.5 / 256.0, rho / H * (63.0 / 64.0) + 0.5 / 64.0);
}
vec3 transmittance(sampler2D lut, AtmosphereModel a, float h, float mu) {
  return texture2D(lut, transmittanceUv(a, clamp(h, 0.0, a.top - a.ground), clamp(mu, -1.0, 1.0))).rgb;
}
// Пропускание к Солнцу с учётом горизонта и углового размера диска.
vec3 sunTransmittance(sampler2D lut, AtmosphereModel a, float h, float mu, float sunAngle) {
  float r = a.ground + max(h, 0.0);
  float horizon = -sqrt(max(h * (2.0 * a.ground + h), 0.0)) / r;
  float lit = smoothstep(-sunAngle, sunAngle, mu - horizon);
  return lit <= 0.0 ? vec3(0.0) : transmittance(lut, a, h, max(mu, horizon + 1e-4)) * lit;
}

// Пересечение луча со сферой: (ближняя, дальняя) или (1, −1).
vec2 raySphere(vec3 o, vec3 d, float radius) {
  float b = dot(o, d);
  // Точка наибольшего сближения считается отдельно: разность квадратов больших чисел теряла бы точность.
  vec3 closest = o - d * b;
  float q = radius * radius - dot(closest, closest);
  if (q < 0.0) return vec2(1.0, -1.0);
  float s = sqrt(q);
  return vec2(-b - s, -b + s);
}

float rayleighPhase(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
vec3 miePhase(float c, vec3 g) {
  vec3 g2 = g * g;
  return 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + c * c)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), vec3(1.5)));
}

// ─── Отражение ──────────────────────────────────────────────────────────────
float ggx(float nh, float a) { float d = nh * nh * (a * a - 1.0) + 1.0; return a * a / (PI * d * d); }
float smithVisibility(float nv, float nl, float a) {
  float a2 = a * a;
  return 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);
}
vec3 fresnelSchlick(vec3 f0, float vh) { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }

// Реголит безатмосферных тел: закон Ломмеля — Зеелигера с примесью Ламберта и оппозиционным эффектом.
float regolith(float nl, float nv, float cosPhase, float lambertShare) {
  float ls = 2.0 * nl / max(nl + nv, 1e-3);
  float phase = acos(clamp(cosPhase, -1.0, 1.0));
  float surge = 1.0 + 0.35 * exp(-phase / 0.12);
  float falloff = exp(-0.45 * phase);
  return mix(ls * falloff * surge, nl, lambertShare);
}
