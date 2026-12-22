#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vPlane;   // точка кольца относительно центра планеты, оси эклиптики, км
varying vec3 vView;
varying float vRadius;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vView = world.xyz;
  vPlane = mat3(modelMatrix) * position;
  vRadius = length(position.xy);
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
