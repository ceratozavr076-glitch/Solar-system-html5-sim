#include <common>
#include <logdepthbuf_pars_vertex>
// Баллистика выбросов: конус раскрытия, спад скорости с расстоянием от центра кратера.
attribute vec4 seed;
uniform vec3 uOrigin; uniform vec3 uUp; uniform vec3 uDownrange; uniform float uCrater; uniform float uSpeed; uniform float uGravity; uniform float uAge; uniform float uPlanet; uniform vec3 uCentre;
uniform float uPixelAngle; uniform float uDuration;
varying float vHeat; varying float vFade;
void main() {
  float angle = seed.x * PI2; vec3 side = cross(uUp, uDownrange);
  float forward = 0.5 + 0.5 * cos(angle);
  vec3 radial = uDownrange * cos(angle) + side * sin(angle);
  float r = mix(0.12, 1.0, sqrt(seed.y));
  float speed = uSpeed * pow(r, -1.35) * mix(0.55, 1.25, seed.z) * mix(0.75, 1.25, forward) * 0.36;
  float launch = mix(0.65, 0.95, seed.w);
  vec3 v = (radial * cos(launch) + uUp * sin(launch)) * speed;
  float t = max(uAge - r * 0.06 * uDuration, 0.0);
  vec3 p = uOrigin + radial * r * uCrater * 0.5 + v * t - uUp * 0.5 * uGravity * t * t;
  // Частица, вернувшаяся на поверхность, гаснет.
  float height = length(p - uCentre) - uPlanet;
  vFade = smoothstep(-0.02 * uCrater, 0.05 * uCrater, height) * step(0.0001, t) * smoothstep(1.0, 0.7, uAge / uDuration);
  vHeat = exp(-uAge / uDuration * 5.0) * (1.2 - r);
  float size = uCrater * mix(0.008, 0.05, seed.w * seed.w);
  gl_PointSize = clamp(size / (length(p) * uPixelAngle), 1.2, 26.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}
