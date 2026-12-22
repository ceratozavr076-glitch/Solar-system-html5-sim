#include <logdepthbuf_pars_fragment>
uniform float uLight; uniform vec3 uColor; varying vec2 vLocal;
void main() {
  #include <logdepthbuf_fragment>
  float x = vLocal.x * 2.0; float y = vLocal.y;
  float body = exp(-x * x * 5.0 / (0.12 + 0.88 * (1.0 - y))) * exp(-y * 3.6);
  gl_FragColor = finish(mix(vec3(0.95, 1.0, 1.1), uColor, smoothstep(0.03, 0.35, y)) * body * uLight, 1.0);
}
