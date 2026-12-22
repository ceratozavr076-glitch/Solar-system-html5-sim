#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uOpacity;
varying float vAge;
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = finish(uColor * uOpacity * (1.0 - vAge) * (1.0 - vAge), 1.0);
}
