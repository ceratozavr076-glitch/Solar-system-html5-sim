#include <common>
#include <logdepthbuf_pars_vertex>
attribute float age;
uniform vec3 uOrigin;
varying float vAge;
void main() {
  vAge = age;
  gl_Position = projectionMatrix * viewMatrix * vec4(uOrigin + position, 1.0);
  #include <logdepthbuf_vertex>
}
