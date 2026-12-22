// Рассеяние Рэлея и Ми вдоль луча зрения: однократное — численно, многократное — по таблице Хиллера.
#include <logdepthbuf_pars_fragment>
uniform mat3 uToWorld;
uniform vec3 uCamera;          // камера относительно центра тела в осях тела, эллипсоид приведён к сфере, км
uniform vec3 uSquash;
uniform AtmosphereModel uAtmosphere;
uniform sampler2D uTransmittance; uniform sampler2D uMultiScatter;
uniform vec3 uRayleigh; uniform float uRayleighHeight;
uniform vec3 uMie; uniform vec3 uMieExtinction; uniform float uMieHeight; uniform vec3 uMieG;
uniform vec3 uAbsorption; uniform vec2 uAbsorptionLayer;   // центр и полуширина слоя озона, км
uniform vec3 uSunDir; uniform float uSunAngle; uniform vec3 uSunColor;
uniform vec4 uOccluders[4]; uniform int uOccluderCount;
uniform float uStrength;
varying vec3 vRay;

void media(float h, out vec3 rayleigh, out vec3 mie, out vec3 extinction) {
  rayleigh = uRayleigh * exp(-h / uRayleighHeight);
  float m = exp(-h / uMieHeight);
  mie = uMie * m;
  float ozone = max(0.0, 1.0 - abs(h - uAbsorptionLayer.x) / uAbsorptionLayer.y);
  extinction = rayleigh + uMieExtinction * m + uAbsorption * ozone;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 dirWorld = normalize(vRay);
  vec3 dir = transpose(uToWorld) * dirWorld * uSquash;
  float stretch = length(dir); dir /= stretch;
  vec3 sun = normalize(transpose(uToWorld) * uSunDir * uSquash);
  vec2 shell = raySphere(uCamera, dir, uAtmosphere.top);
  if (shell.y <= 0.0 || shell.x > shell.y) discard;
  float from = max(shell.x, 0.0); float to = shell.y;
  vec2 ground = raySphere(uCamera, dir, uAtmosphere.ground);
  bool hits = ground.x < ground.y && ground.x > 0.0;
  if (hits) to = ground.x;

  float cosSun = dot(dirWorld, uSunDir);
  float pr = rayleighPhase(cosSun); vec3 pm = miePhase(cosSun, uMieG);
  vec3 through = vec3(1.0); vec3 light = vec3(0.0);
  float eclipse = 1.0;
  if (uOccluderCount > 0) {
    vec3 middle = uToWorld * ((uCamera + dir * (hits ? to : 0.5 * (from + to))) / uSquash);
    for (int k = 0; k < uOccluderCount; k++) eclipse *= discVisibility(uOccluders[k].xyz - middle, uOccluders[k].w, uSunDir, uSunAngle);
  }
  float jitter = hash12(gl_FragCoord.xy);
  float span = to - from;
  for (int k = 0; k < ATMOSPHERE_STEPS; k++) {
    // Отсчёты сгущаются к поверхности, где плотность наибольшая.
    float a = float(k) / float(ATMOSPHERE_STEPS); float b = float(k + 1) / float(ATMOSPHERE_STEPS);
    if (hits) { a = 1.0 - sq(1.0 - a); b = 1.0 - sq(1.0 - b); }
    float t = from + span * mix(a, b, 0.3 + 0.4 * jitter); float dt = span * (b - a) / stretch;
    vec3 p = uCamera + dir * t;
    float r = length(p); float h = max(r - uAtmosphere.ground, 0.0);
    vec3 rayleigh; vec3 mie; vec3 extinction;
    media(h, rayleigh, mie, extinction);
    float mu = dot(p, sun) / r;
    vec3 toSun = sunTransmittance(uTransmittance, uAtmosphere, h, mu, uSunAngle);
    vec3 multi = texture2D(uMultiScatter, vec2(mu * 0.5 + 0.5, clamp(h / (uAtmosphere.top - uAtmosphere.ground), 0.0, 1.0) * (31.0 / 32.0) + 0.5 / 32.0)).rgb;
    vec3 source = toSun * (rayleigh * pr + mie * pm) + multi * (rayleigh + mie);
    vec3 step3 = exp(-extinction * dt);
    // Интеграл источника внутри шага берётся точно при постоянной плотности.
    light += through * source * (1.0 - step3) / max(extinction, vec3(1e-9));
    through *= step3;
  }
  vec3 color = light * uSunColor * eclipse * PI * uStrength;
  gl_FragColor = finish(color * uExposure, hits ? 1.0 : mix(1.0, luma(through), min(uStrength, 1.0)));
}
