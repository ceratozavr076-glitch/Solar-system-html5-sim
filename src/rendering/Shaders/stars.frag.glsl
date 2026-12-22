#include <logdepthbuf_pars_fragment>
varying vec3 vColor; varying float vSize;
void main() {
  #include <logdepthbuf_fragment>
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * (2.0 + vSize * 0.55));
  gl_FragColor = finish(vColor * core * (1.0 - r2), 1.0);
}
