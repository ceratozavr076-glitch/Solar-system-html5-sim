#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; varying float vLight;
void main() {
  #include <logdepthbuf_fragment>
  vec2 p = gl_PointCoord * 2.0 - 1.0; float r = dot(p, p);
  if (r > 1.0) discard;
  gl_FragColor = finish(uColor * vLight * exp(-r * 2.6) * (1.0 - r), 1.0);
}
