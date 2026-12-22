#include <common>
#include <logdepthbuf_pars_vertex>
// Полупрозрачный объём выброса: вертикальная плоскость, развёрнутая к камере вокруг оси выброса.
uniform vec3 uBase; uniform vec3 uUp; uniform float uHeight; uniform float uWidth;
varying vec2 vLocal; varying vec3 vView;
void main() {
  vec3 base = uBase + uUp * position.y * uHeight;
  vec3 toCamera = normalize(-uBase);
  vec3 side = normalize(cross(uUp, toCamera) + 1e-5);
  vec3 world = base + side * position.x * uWidth;
  vLocal = vec2(position.x, position.y); vView = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  #include <logdepthbuf_vertex>
}
