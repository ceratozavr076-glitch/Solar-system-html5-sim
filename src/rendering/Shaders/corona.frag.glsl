// Корона и ореол: шлемовидные лучи, спад яркости по закону Баумбаха.
#include <logdepthbuf_pars_fragment>
uniform vec3 uTint; uniform float uStrength; uniform float uInner; uniform float uSeed;
varying vec2 vLocal;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vLocal) / uInner;   // в радиусах звезды
  if (r < 0.985) discard;
  float a = atan(vLocal.y, vLocal.x);
  vec3 q = vec3(cos(a), sin(a), uSeed) * 1.8;
  float streamers = 0.45 + 0.9 * pow(saturate1(0.5 + fbm(q + vec3(0.0, 0.0, uTime * 0.004), 4)), 2.0) + 0.35 * fbm(vec3(cos(a), sin(a), 3.0) * 9.0 + r * 0.4, 4);
  float fall = 0.052 * pow(r, -2.5) + 1.425 * pow(r, -7.0) + 2.565 * pow(r, -17.0);
  float edge = smoothstep(1.0, 0.72, length(vLocal));
  gl_FragColor = finish(uTint * fall * mix(1.0, streamers, smoothstep(1.0, 1.6, r)) * uStrength * edge, 1.0);
}
