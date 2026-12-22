#include <common>
#include <logdepthbuf_pars_vertex>
// Малые тела: положение на реальной орбите вычисляется на GPU решением уравнения Кеплера.
attribute vec4 orbit;     // a (а.е.), e, i, Ω
attribute vec4 phase;     // ω, M в опорную эпоху, H, группа
uniform float uDays;      // время от опорной эпохи, сут
uniform vec3 uSun;        // Солнце относительно камеры, км
uniform float uAu; uniform float uBrightness; uniform float uPixelAngle; uniform float uPixelRatio; uniform vec4 uGroups; uniform float uOrtho; uniform float uSolarGm;
varying vec3 vColor;
void main() {
  float a = orbit.x; float e = orbit.y;
  float n = 0.01720209894846 * uSolarGm / (a * sqrt(a));
  float M = mod(phase.y + n * uDays + PI, PI2) - PI;
  float E = M + e * sin(M) * (1.0 + e * cos(M));
  for (int k = 0; k < 4; k++) E -= (E - e * sin(E) - M) / (1.0 - e * cos(E));
  float x = a * (cos(E) - e); float y = a * sqrt(1.0 - e * e) * sin(E);
  float cw = cos(phase.x); float sw = sin(phase.x); float cO = cos(orbit.w); float sO = sin(orbit.w); float ci = cos(orbit.z); float si = sin(orbit.z);
  vec3 P = vec3(cw * cO - sw * sO * ci, cw * sO + sw * cO * ci, sw * si);
  vec3 Q = vec3(-sw * cO - cw * sO * ci, -sw * sO + cw * cO * ci, cw * si);
  vec3 helio = P * x + Q * y;
  vec3 rel = uSun + helio * uAu;
  float r = length(helio); float d = uOrtho > 0.5 ? 1.0 : length(rel) / uAu;
  float group = phase.w;
  float on = group < 0.5 ? uGroups.x : group < 1.5 ? uGroups.y : group < 3.5 ? uGroups.z : uGroups.w;
  // Реальные астероиды слабее видимых глазом: блеск сжат по логарифму, порядок яркостей сохранён.
  float mag = phase.z + 5.0 * log(max(r * max(d, 0.02), 1e-4)) / log(10.0);
  float light = clamp(0.34 - 0.0125 * mag, 0.05, 1.0) * uBrightness * on;
  vec3 tint = group < 0.5 ? vec3(1.0, 0.86, 0.68) : group < 1.5 ? vec3(0.72, 0.95, 0.75) : group < 3.5 ? vec3(0.66, 0.8, 1.0) : vec3(1.0, 0.6, 0.45);
  float size = clamp(1.35 + 0.05 / max(d, 0.03), 1.35, 3.2) * uPixelRatio;
  vColor = tint * light;
  gl_Position = projectionMatrix * viewMatrix * vec4(rel, 1.0);
  gl_PointSize = light < 0.002 ? 0.0 : size;
  #include <logdepthbuf_vertex>
}
