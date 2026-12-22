#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uStrength; varying vec2 vLocal;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vLocal); if (r > 1.0) discard;
  float a = atan(vLocal.y, vLocal.x);
  float spikes = pow(abs(cos(a * 3.0 + 0.4)), 60.0) * 0.6;
  gl_FragColor = finish(uColor * (exp(-r * r * 26.0) * 5.0 + 0.05 / (r + 0.02) * (1.0 + spikes)) * sq(1.0 - r) * uStrength, 1.0);
}
