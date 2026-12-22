#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 uHead; uniform vec3 uTail; uniform float uWidth;
varying vec2 vLocal;
void main() {
  vec3 axis = uTail - uHead; vec3 p = uHead + axis * position.y;
  vec3 side = normalize(cross(axis, uHead));
  vLocal = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * uWidth, 1.0);
  #include <logdepthbuf_vertex>
}
