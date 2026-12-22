// Полярные сияния: занавесы вдоль аврорального овала, зелёная линия кислорода 557,7 нм и красная 630 нм.
#include <logdepthbuf_pars_fragment>
uniform mat3 uToWorld; uniform vec3 uCamera; uniform vec3 uSquash;
uniform float uRadius; uniform vec2 uAuroraLayer;
uniform vec3 uMagneticPole; uniform vec2 uOval;   // косинусы границ овала
uniform vec3 uAuroraLow; uniform vec3 uAuroraHigh;
uniform vec3 uSunDir;  uniform float uStrength;
varying vec3 vRay;

float curtain(vec3 d, float pole) {
  vec3 axis = uMagneticPole * pole;
  float c = dot(d, axis);
  float wave = 0.018 * gradientNoise(vec3(d.xy * 5.0, uTime * 0.05)) + 0.006 * gradientNoise(vec3(d.xy * 26.0, uTime * 0.11));
  float x = (c + wave - uOval.x) / (uOval.y - uOval.x);
  if (x < 0.0 || x > 1.0) return 0.0;
  float band = pow(sin(x * PI), 1.5);
  float folds = pow(1.0 - abs(gradientNoise(vec3(d.xy * 38.0 + wave * 90.0, uTime * 0.16))), 9.0);
  float rays = 0.55 + 0.6 * gradientNoise(vec3(d.xy * 420.0, uTime * 0.6));
  return band * (0.12 + folds * rays);
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 dirWorld = normalize(vRay);
  vec3 dir = normalize(transpose(uToWorld) * dirWorld * uSquash);
  vec3 sun = normalize(transpose(uToWorld) * uSunDir * uSquash);
  vec2 outer = raySphere(uCamera, dir, uRadius + uAuroraLayer.y);
  if (outer.y <= 0.0 || outer.x > outer.y) discard;
  vec2 inner = raySphere(uCamera, dir, uRadius + uAuroraLayer.x);
  vec2 ground = raySphere(uCamera, dir, uRadius);
  bool blocked = ground.x > 0.0 && ground.x < ground.y;
  float from = max(outer.x, 0.0); float to = blocked ? ground.x : outer.y;
  if (length(uCamera) < uRadius + uAuroraLayer.x) from = inner.y;
  else if (inner.x < inner.y && inner.x > 0.0) to = min(to, inner.x);
  vec3 sum = vec3(0.0);
  float jitter = hash12(gl_FragCoord.xy + 7.7); float dt = (to - from) / float(AURORA_STEPS);
  for (int k = 0; k < AURORA_STEPS; k++) {
    vec3 p = uCamera + dir * (from + (float(k) + jitter) * dt);
    float r = length(p); vec3 d = p / r;
    float level = (r - uRadius - uAuroraLayer.x) / (uAuroraLayer.y - uAuroraLayer.x);
    float glow = max(curtain(d, 1.0), curtain(d, -1.0));
    if (glow <= 0.0) continue;
    float night = smoothstep(0.12, -0.12, dot(d, sun));
    vec3 tint = mix(uAuroraLow, uAuroraHigh, smoothstep(0.15, 0.75, level));
    sum += tint * glow * night * exp(-level * 3.2) * smoothstep(0.0, 0.04, level);
  }
  gl_FragColor = finish(sum * dt / (uAuroraLayer.y - uAuroraLayer.x) * uStrength * 1.7, 1.0);
}
