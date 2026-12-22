#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uLight; varying float vHeat; varying float vFade;
void main() {
  #include <logdepthbuf_fragment>
  vec2 p = gl_PointCoord * 2.0 - 1.0; float r = dot(p, p);
  if (r > 1.0 || vFade < 0.003) discard;
  vec3 hot = vec3(4.2, 1.35, 0.3) * vHeat * 2.4;
  gl_FragColor = finish((uColor * uLight + hot) * vFade * exp(-r * 2.0), 1.0);
}
