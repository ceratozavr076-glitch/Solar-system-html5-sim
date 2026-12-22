#include <common>
#include <logdepthbuf_pars_vertex>
// Орбита относительно самого тела: разности синусов и косинусов считаются без потери точности.
attribute float parameter;   // −1…1, сгущается около тела
attribute float side;
uniform vec3 uP; uniform vec3 uQ;      // a·P и b·Q, км
uniform float uAnomaly; uniform float uSpan; uniform float uHyperbolic;
uniform vec3 uOrigin;                  // тело относительно камеры, км
uniform vec2 uViewport; uniform float uWidth; uniform float uRadius;
varying float vParameter; varying float vClear;
vec3 offset(float t) {
  float d = t * t * t * uSpan;
  if (uHyperbolic > 0.5) {
    float s = sinh(d * 0.5);
    return uP * (2.0 * sinh(uAnomaly + d * 0.5) * s) * -1.0 + uQ * (2.0 * cosh(uAnomaly + d * 0.5) * s);
  }
  float s = sin(d * 0.5);
  return uP * (-2.0 * sin(uAnomaly + d * 0.5) * s) + uQ * (2.0 * cos(uAnomaly + d * 0.5) * s);
}
void main() {
  vParameter = parameter;
  // Около самого тела линия гаснет, чтобы не перечёркивать диск.
  vClear = smoothstep(1.3 * uRadius, 4.0 * uRadius, length(offset(parameter)));
  vec4 a = projectionMatrix * viewMatrix * vec4(uOrigin + offset(parameter), 1.0);
  float e = 0.004;
  vec4 b = projectionMatrix * viewMatrix * vec4(uOrigin + offset(parameter + (parameter > 0.99 ? -e : e)), 1.0);
  vec2 dir = (b.xy / max(abs(b.w), 1e-9) * sign(b.w) - a.xy / max(abs(a.w), 1e-9) * sign(a.w)) * uViewport * (parameter > 0.99 ? -1.0 : 1.0);
  float l = length(dir); dir = l > 1e-7 ? dir / l : vec2(1.0, 0.0);
  a.xy += vec2(-dir.y, dir.x) * side * uWidth / uViewport * a.w;
  gl_Position = a;
  #include <logdepthbuf_vertex>
}
