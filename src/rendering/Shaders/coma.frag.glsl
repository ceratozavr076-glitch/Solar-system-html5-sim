#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uStrength;
varying vec2 vLocal;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vLocal);
  if (r > 1.0) discard;
  // Поверхностная яркость комы падает обратно пропорционально расстоянию от ядра.
  float light = 0.016 / (r + 0.012) * sq(1.0 - r);
  gl_FragColor = finish(uColor * light * uStrength, 1.0);
}
