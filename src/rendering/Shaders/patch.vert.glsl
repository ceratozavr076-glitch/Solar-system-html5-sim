#include <common>
#include <logdepthbuf_pars_vertex>
// Участок местности: вершины заданы относительно точки под наблюдателем, поэтому точны до миллиметров.
attribute vec3 direction; attribute vec2 detailSlope;
uniform vec3 uAnchor;     // опорная точка в осях тела, км
varying vec3 vDirection; varying vec3 vPosition; varying vec3 vView; varying vec3 vLocal; varying vec2 vSlope;
void main() {
  vDirection = direction; vLocal = position; vPosition = uAnchor + position; vSlope = detailSlope;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vView = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
