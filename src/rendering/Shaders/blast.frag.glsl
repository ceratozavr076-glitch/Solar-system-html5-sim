// Ударная волна в атмосфере и по поверхности: расходящийся фронт с горячим центром.
#include <logdepthbuf_pars_fragment>
uniform vec3 uImpact; uniform float uFront; uniform float uWidth; uniform float uGlow; uniform vec3 uColor; uniform float uFireball; varying vec3 vNormalWorld; varying vec3 vView;
void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vNormalWorld);
  float angle = acos(clamp(dot(n, uImpact), -1.0, 1.0));
  float ring = exp(-sq((angle - uFront) / uWidth));
  float turbulence = 0.7 + 0.6 * fbm(n * 40.0 + uTime * 0.05, 4);
  float wake = smoothstep(uFront, uFront * 0.4, angle) * 0.12;
  float fire = exp(-sq(angle / max(uFireball, 1e-5)) * 2.0);
  float facing = saturate1(dot(n, normalize(-vView)) * 3.0 + 0.3);
  vec3 color = uColor * (ring + wake) * turbulence + vec3(5.0, 1.9, 0.45) * fire * turbulence * uFireball / (uFireball + 0.002);
  gl_FragColor = finish(color * uGlow * facing, 1.0);
}
