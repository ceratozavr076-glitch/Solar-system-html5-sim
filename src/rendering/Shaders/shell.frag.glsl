// Полупрозрачная оболочка (сфера Хилла, магнитопауза, ударная волна): видна по краю.
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uOpacity;
varying vec3 vNormalWorld; varying vec3 vView;
void main() {
  #include <logdepthbuf_fragment>
  float f = 1.0 - abs(dot(normalize(vNormalWorld), normalize(vView)));
  gl_FragColor = finish(uColor * (0.04 + pow(f, 3.0)) * uOpacity, 1.0);
}
