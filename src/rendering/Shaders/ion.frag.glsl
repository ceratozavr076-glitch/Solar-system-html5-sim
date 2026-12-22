// Ионный хвост: прямые лучи CO⁺, увлекаемые солнечным ветром.
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uStrength;  uniform float uSeed;
varying vec2 vLocal; varying vec3 vView;
void main() {
  #include <logdepthbuf_fragment>
  float y = vLocal.y; float x = vLocal.x * 2.0;
  float width = 0.035 + 0.55 * y;
  float bend = 0.10 * gradientNoise(vec3(y * 3.0 - uTime * 0.12, uSeed, 0.0)) * y;
  float q = (x + bend) / width;
  float rays = 0.45 + 0.9 * pow(1.0 - abs(gradientNoise(vec3(q * 3.5, y * 0.8 - uTime * 0.03, uSeed))), 5.0);
  float knots = 0.8 + 0.5 * gradientNoise(vec3(q * 1.5, y * 9.0 - uTime * 0.35, uSeed + 3.0));
  float light = exp(-q * q * 2.4) * rays * knots * exp(-y * 3.0) * smoothstep(1.0, 0.75, y) / (0.25 + 5.0 * width);
  gl_FragColor = finish(uColor * light * uStrength, 1.0);
}
