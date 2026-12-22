#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 uShell;   // полуоси оболочки, км
varying vec3 vRay;     // от камеры к точке оболочки, оси эклиптики, км
void main() {
  vec4 world = modelMatrix * vec4(normalize(position) * uShell, 1.0);
  vRay = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
