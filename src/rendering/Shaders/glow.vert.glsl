#include <common>
#include <logdepthbuf_pars_vertex>
// Плоскость, всегда обращённая к камере.
uniform float uSize;
varying vec2 vLocal;
void main() {
  vLocal = position.xy;
  vec4 centre = viewMatrix * vec4(modelMatrix[3].xyz, 1.0);
  centre.xy += position.xy * uSize;
  gl_Position = projectionMatrix * centre;
  #include <logdepthbuf_vertex>
}
