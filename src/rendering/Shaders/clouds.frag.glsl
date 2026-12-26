// Облачный слой конечной толщины: параллакс, самозатенение, силовая подсветка края.
#include <logdepthbuf_pars_fragment>
uniform mat3 uToWorld; uniform vec3 uCamera; uniform vec3 uSquash;
uniform sampler2D uCloudMap; uniform float uCloudShift;
uniform vec2 uCloudLayer;   // нижняя и верхняя границы, км
uniform float uRadius;
uniform vec3 uSunDir; uniform float uSunAngle; uniform vec3 uSunColor; uniform vec3 uAmbient;
uniform vec4 uOccluders[4]; uniform int uOccluderCount;
uniform AtmosphereModel uAtmosphere; uniform sampler2D uTransmittance; uniform sampler2D uMultiScatter;
varying vec3 vRay;

float coverage(vec3 d, float lod) { return textureLod(uCloudMap, mapUvLod(d) + vec2(uCloudShift, 0.0), lod).r; }

void main() {
  #include <logdepthbuf_fragment>
  vec3 dirWorld = normalize(vRay);
  vec3 dir = normalize(transpose(uToWorld) * dirWorld * uSquash);
  vec3 sun = normalize(transpose(uToWorld) * uSunDir * uSquash);
  float top = uRadius + uCloudLayer.y; float bottom = uRadius + uCloudLayer.x;
  vec2 outer = raySphere(uCamera, dir, top);
  if (outer.y <= 0.0 || outer.x > outer.y) discard;
  vec2 inner = raySphere(uCamera, dir, bottom);
  bool below = length(uCamera) < bottom;
  float from = below ? inner.y : max(outer.x, 0.0);
  float to = below ? outer.y : (inner.x > 0.0 && inner.x < inner.y ? inner.x : outer.y);
  vec2 ground = raySphere(uCamera, dir, uRadius);
  if (below && ground.x > 0.0 && ground.x < ground.y) discard;
  float dist = 0.5 * (from + to);
  float footprint = dist * max(length(dFdx(dir)), length(dFdy(dir)));
  float grazing = abs(dot(normalize(uCamera + dir * from), dir));
  float lod = max(0.0, log2(footprint / max(grazing, 0.3) * float(textureSize(uCloudMap, 0).x) / (TAU * uRadius)));
  float jitter = hash12(gl_FragCoord.xy + 0.37);
  float alpha = 0.0; float lit = 0.0;
  float thickness = uCloudLayer.y - uCloudLayer.x;
  for (int k = 0; k < CLOUD_STEPS; k++) {
    float t = mix(from, to, (float(k) + jitter) / float(CLOUD_STEPS));
    vec3 p = uCamera + dir * t; float r = length(p); vec3 d = p / r;
    float level = clamp((r - bottom) / thickness, 0.0, 1.0);
    float c = coverage(d, lod);
    if (footprint < 4.0) c *= 0.75 + 0.6 * smoothstep(-0.3, 0.35, fbm(d * 900.0, 4));
    // Чем плотнее облако на карте, тем выше его вершина.
    float density = smoothstep(level * 0.75, level * 0.75 + 0.35, c) * c * 0.72;
    if (density < 0.004) continue;
    float shade = 0.0;
    for (int s = 1; s <= 2; s++) {
      vec3 q = p + sun * float(s) * thickness * 0.9 / max(dot(d, sun), 0.18);
      float hq = clamp((length(q) - bottom) / thickness, 0.0, 2.0);
      shade += smoothstep(hq * 0.75, hq * 0.75 + 0.35, coverage(normalize(q), lod)) * step(hq, 1.0);
    }
    float a = 1.0 - exp(-density * 9.0 / float(CLOUD_STEPS));
    lit += (1.0 - alpha) * a * exp(-shade * 0.85);
    alpha += (1.0 - alpha) * a;
  }
  if (alpha < 0.003) discard;
  lit /= max(alpha, 1e-3);
  vec3 surface = normalize(uCamera + dir * from);
  float mu = dot(surface, sun);
  vec3 sunlight = uSunColor * sunTransmittance(uTransmittance, uAtmosphere, uCloudLayer.y, mu, uSunAngle);
  vec3 place = uToWorld * (surface * uRadius / uSquash);
  for (int k = 0; k < uOccluderCount; k++) sunlight *= discVisibility(uOccluders[k].xyz - place, uOccluders[k].w, uSunDir, uSunAngle);
  float cosSun = dot(dirWorld, uSunDir);
  // Свет вперёд: край облака перед Солнцем вспыхивает.
  float silver = miePhase(cosSun, vec3(0.75)).x * 2.2 * (1.0 - alpha * 0.8);
  vec3 sky = texture2D(uMultiScatter, vec2(mu * 0.5 + 0.5, 0.12)).rgb * uSunColor * PI;
  vec3 color = sunlight * (0.86 * lit * smoothstep(-0.05, 0.35, mu + 0.12) + silver) + sky * 0.9 + uAmbient * 0.8;
  vec3 loss = below ? vec3(1.0) : transmittance(uTransmittance, uAtmosphere, uCloudLayer.y, max(-dot(surface, dir), 0.02));
  gl_FragColor = finish(color * loss * uExposure * alpha, 1.0 - alpha);
}
