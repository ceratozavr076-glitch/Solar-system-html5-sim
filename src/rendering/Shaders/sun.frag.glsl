// Фотосфера: грануляция, пятна и факелы, потемнение к краю.
#include <logdepthbuf_pars_fragment>
uniform sampler2D uMap; uniform vec3 uTint; uniform float uRadiance; uniform float uGranules; uniform mat3 uToWorld;
varying vec3 vDirection; varying vec3 vPosition; varying vec3 vView;
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDirection);
  vec3 n = normalize(uToWorld * d);
  float mu = max(dot(n, normalize(-vView)), 0.0);
  vec3 q = d * 26.0;
  float t = uTime * 0.02;
  float cells = fbm(q + vec3(t, -t, t * 0.5), 5);
  float fine = uGranules > 0.0 ? fbm(d * 190.0 + vec3(0.0, uTime * 0.09, 0.0), 4) : 0.0;
  float activity = luma(texture2D(uMap, mapUv(d)).rgb);
  float spots = smoothstep(0.20, 0.05, activity);
  float faculae = smoothstep(0.35, 0.9, activity);
  float brightness = 1.0 + 0.42 * cells + 0.5 * fine * uGranules + 0.7 * faculae * (1.0 - mu * 0.45) - 0.62 * spots;
  // Закон потемнения к краю по каналам: край холоднее и краснее.
  vec3 limb = 1.0 - vec3(0.50, 0.62, 0.78) * (1.0 - mu) - vec3(0.1, 0.14, 0.14) * sq(1.0 - mu);
  gl_FragColor = finish(uTint * limb * brightness * uRadiance, 1.0);
}
