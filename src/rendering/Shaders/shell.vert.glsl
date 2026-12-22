#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vNormalWorld; varying vec3 vView;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vNormalWorld = mat3(modelMatrix) * normal; vView = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
