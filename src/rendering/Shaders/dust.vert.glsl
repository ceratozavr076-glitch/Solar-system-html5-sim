#include <common>
#include <logdepthbuf_pars_vertex>
// Пылевой хвост: частица выбирается по возрасту и силе светового давления на сетке синдинам.
attribute vec4 seed;            // возраст 0…1, β 0…1, случайные числа
uniform sampler2D uGrid;        // положения относительно ядра, 10⁶ км
uniform vec3 uNucleus; uniform float uSpread; uniform float uPixelRatio; uniform float uPixelAngle; uniform float uStrength;
attribute vec3 jitter;
varying float vLight;
void main() {
  float age = seed.x * seed.x;
  vec3 p = texture2D(uGrid, vec2(seed.x, seed.y)).xyz * 1.0e6;
  p += jitter * uSpread * (0.02 + age);
  vec3 world = uNucleus + p;
  float d = max(length(world), 1.0);
  float size = uSpread * (0.03 + 0.24 * age) * (0.6 + seed.z);
  float pixels = size / (d * uPixelAngle);
  gl_PointSize = clamp(pixels, 1.0, 220.0) * uPixelRatio;
  float area = max(pixels, 1.0);
  vLight = uStrength * pow(1.0 - seed.x, 1.6) * (0.35 + 0.65 * (1.0 - seed.y)) * min(1.0, 26.0 / area + 0.05);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  #include <logdepthbuf_vertex>
}
