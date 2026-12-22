#include <common>
#include <logdepthbuf_pars_vertex>
// Звезда — точка с функцией рассеяния; размер растёт с яркостью, как на фотографии.
attribute float magnitude; attribute vec3 tint;
uniform float uBrightness; uniform float uPixelRatio; uniform float uZoom;
varying vec3 vColor; varying float vSize;
float luma3(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  float flux = exp2(-1.3288 * (magnitude - 2.2)) * uBrightness;
  // При увеличении видны более слабые звёзды.
  flux *= clamp(uZoom, 0.6, 40.0);
  float size = clamp(1.6 + 1.55 * sqrt(sqrt(flux)), 1.6, 9.0) * uPixelRatio;
  vSize = size;
  vColor = tint * flux * 5.2 / (size * size) * uPixelRatio * uPixelRatio;
  gl_Position = projectionMatrix * viewMatrix * vec4(position * 1.0e10, 1.0);
  gl_PointSize = luma3(vColor) * size < 0.0012 ? 0.0 : size;
  #include <logdepthbuf_vertex>
}
