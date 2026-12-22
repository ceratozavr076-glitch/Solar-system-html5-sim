// Вулканический султан Ио (зонтик баллистических траекторий) и струи гейзеров.
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uStrength; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uJet;  uniform float uSeed; uniform vec3 uUp;
varying vec2 vLocal; varying vec3 vView;
void main() {
  #include <logdepthbuf_fragment>
  float x = vLocal.x * 2.0; float y = vLocal.y;
  float n = fbm(vec3(x * 3.0, y * 4.0 - uTime * 0.12, uSeed + uTime * 0.02), 5);
  float density;
  if (uJet > 0.5) {
    float spread = 0.03 + 0.30 * y;
    float body = exp(-sq((x + 0.10 * n * y) / spread) * 2.2) * exp(-y * 4.2) * (1.0 + 0.8 * n) * smoothstep(1.0, 0.5, y);
    float veil = exp(-sq(x / (0.18 + 0.75 * y)) * 2.2) * exp(-y * 4.0) * 0.5 * smoothstep(1.0, 0.55, y) * smoothstep(1.0, 0.6, abs(x));
    density = (body + veil) * smoothstep(0.0, 0.015, y);
  } else {
    // Частицы поднимаются по центру, огибают купол и падают кольцом.
    float shell = y + x * x * 0.95;
    float dome = smoothstep(1.0, 0.86, shell) * (0.22 + 0.9 * smoothstep(0.55, 0.96, shell));
    float column = exp(-sq(x / (0.05 + 0.16 * y)) * 2.0) * smoothstep(1.0, 0.4, y);
    density = (dome * (0.75 + 0.6 * n) + column) * smoothstep(0.0, 0.02, y);
  }
  float c = dot(normalize(-vView), -uSunDir);
  float scatter = 0.25 + 3.0 * miePhase(c, vec3(0.7)).x * 4.0;
  float day = smoothstep(-0.35, 0.05, dot(uUp, uSunDir) + y * 0.25);
  gl_FragColor = finish(uColor * uSunColor * density * scatter * day * uStrength * uExposure * 0.32, 1.0);
}
