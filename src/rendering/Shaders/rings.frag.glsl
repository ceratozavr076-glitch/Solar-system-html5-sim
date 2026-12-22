// Кольца: пропускание по наклону, освещённая и теневая стороны, прямое и обратное рассеяние, тень планеты.
#include <logdepthbuf_pars_fragment>
uniform sampler2D uRingMap; uniform sampler2D uRingScatter; uniform vec2 uRingRange; uniform vec3 uRingNormal;
uniform vec3 uSunDir; uniform float uSunAngle; uniform vec3 uSunColor; uniform vec3 uPlanetShine;
uniform mat3 uToWorld; uniform vec3 uAxes; uniform float uRingBrightness; uniform float uGrain;
varying vec3 vPlane; varying vec3 vView; varying float vRadius;

float planetShadow(vec3 p) {
  // Эллипсоид планеты приводится к единичной сфере; полутень — по угловому размеру Солнца.
  vec3 o = (transpose(uToWorld) * p) / uAxes; vec3 d = (transpose(uToWorld) * uSunDir) / uAxes;
  float b = dot(o, d) / dot(d, d);
  if (b > 0.0) return 1.0;
  float closest = length(o - d * b);
  float blur = max(-b * length(d) * uSunAngle, 2e-4);
  return smoothstep(1.0 - blur, 1.0 + blur, closest);
}

void main() {
  #include <logdepthbuf_fragment>
  float t = (vRadius - uRingRange.x) / (uRingRange.y - uRingRange.x);
  if (t <= 0.0 || t >= 1.0) discard;
  vec4 base = texture2D(uRingMap, vec2(t, 0.5));
  vec4 scatter = texture2D(uRingScatter, vec2(t, 0.5));
  vec3 v = normalize(-vView);
  float sunSide = dot(uSunDir, uRingNormal); float viewSide = dot(v, uRingNormal);
  float muSun = max(abs(sunSide), 0.01); float muView = max(abs(viewSide), 0.01);
  bool lit = sunSide * viewSide > 0.0;
  float depth = -log(max(1.0 - base.a, 0.004));
  float alpha = 1.0 - exp(-depth * min(0.62 / muView, 8.0));
  float cosPhase = dot(uSunDir, v);
  // Мелкая пыль рассеивает вперёд, крупные глыбы — назад.
  float back = scatter.r * (0.72 + 0.28 * cosPhase);
  float forward = scatter.g * pow(saturate1(-cosPhase), 6.0) * 2.2;
  float reflectShare = muSun / (muSun + muView) * 2.0;
  float bright = lit ? back * mix(1.0, reflectShare, 0.6) + forward : scatter.b * (0.85 + forward) * 0.8;
  // Вблизи виден шероховатый рисунок сгустков частиц.
  float fp = length(fwidth(vPlane));
  float near = uGrain * smoothstep(60.0, 0.5, fp);
  if (near > 0.0) {
    float angle = atan(vPlane.y, vPlane.x);
    float n = fbm(vec3(vRadius * 0.9, angle * 9000.0, 1.7), 4) + 0.6 * fbm(vPlane * 6.0, 3);
    alpha *= 1.0 + near * n * 0.9; bright *= 1.0 + near * n * 0.7;
  }
  vec3 tint = base.rgb / max(max(base.r, max(base.g, base.b)), 1e-3);
  vec3 color = tint * (bright * planetShadow(vPlane) * uSunColor + uPlanetShine * base.a * 0.5) * uRingBrightness;
  alpha = clamp(alpha, 0.0, 1.0);
  gl_FragColor = finish(color * uExposure * smoothstep(0.0, 0.02, alpha), 1.0 - alpha);
}
