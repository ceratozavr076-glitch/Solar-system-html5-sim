#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uOpacity; uniform float uSpan;
varying float vParameter; varying float vClear;
void main() {
  #include <logdepthbuf_fragment>
  // Пройденный участок ярче, дальше линия постепенно гаснет.
  float t = vParameter < 0.0 ? 1.0 + vParameter * 0.72 : 0.28 - 0.12 * vParameter;
  gl_FragColor = finish(uColor * t * uOpacity * vClear, 1.0);
}
