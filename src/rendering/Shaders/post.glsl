// Проходы постобработки. Каждый проход выбирается макросом PASS_*.
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uTexel;
uniform float uNear; uniform float uFar; uniform float uDepthMode;   // 1 — обратный буфер глубины, 0 — логарифмический
uniform vec2 uTanHalf;       // тангенсы половинных углов обзора

float viewDistance(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  if (uDepthMode > 0.5) return d <= 0.0 ? 1.0e30 : uNear * uFar / (d * (uFar - uNear) + uNear);
  return d >= 1.0 ? 1.0e30 : exp2(d * log2(uFar + 1.0)) - 1.0;
}
vec3 viewPosition(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTanHalf * z, -z); }

#ifdef PASS_BLOOM_DOWN
uniform float uFirst;
vec3 tap(vec2 o) { vec3 c = min(texture2D(tColor, vUv + o * uTexel).rgb, vec3(3000.0)); return uFirst > 0.5 ? c / (1.0 + luma(c) * 0.02) : c; }
void main() {
  vec3 a = tap(vec2(-2, 2)) + tap(vec2(2, 2)) + tap(vec2(-2, -2)) + tap(vec2(2, -2));
  vec3 b = tap(vec2(0, 2)) + tap(vec2(-2, 0)) + tap(vec2(2, 0)) + tap(vec2(0, -2));
  vec3 c = tap(vec2(-1, 1)) + tap(vec2(1, 1)) + tap(vec2(-1, -1)) + tap(vec2(1, -1));
  vec3 color = a * 0.03125 + b * 0.0625 + c * 0.125 + tap(vec2(0)) * 0.125;
  if (uFirst > 0.5) color *= smoothstep(0.75, 1.9, luma(color));
  gl_FragColor = vec4(color, 1.0);
}
#endif

#ifdef PASS_BLOOM_UP
uniform sampler2D tPrevious; uniform float uRadius;
void main() {
  vec2 r = uTexel * uRadius; vec3 s = vec3(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) s += texture2D(tColor, vUv + vec2(float(x), float(y)) * r).rgb * float((2 - abs(x)) * (2 - abs(y)));
  gl_FragColor = vec4(texture2D(tPrevious, vUv).rgb + s / 16.0 * 0.92, 1.0);
}
#endif

#ifdef PASS_LENS
// Гравитационное линзирование: луч, прошедший на угловом расстоянии θ, приходит из θ − θE²/θ.
uniform vec4 uLens[4]; uniform float uShadow[4]; uniform int uLensCount; uniform float uAspect;
void main() {
  vec2 p = vUv; vec3 shade = vec3(1.0);
  for (int k = 0; k < uLensCount; k++) {
    vec2 d = (p - uLens[k].xy) * vec2(uAspect, 1.0); float r = max(length(d), 1e-6);
    float einstein = uLens[k].z;
    if (r > einstein * 40.0) continue;
    float mask = viewDistance(p) > uLens[k].w * 0.6 ? 1.0 : 0.0;
    float source = r - einstein * einstein / r;
    p = mix(p, uLens[k].xy + d / r * source / vec2(uAspect, 1.0), mask);
    // Внутри фотонной сферы свет не выходит.
    shade *= mix(1.0, smoothstep(uShadow[k] * 0.97, uShadow[k] * 1.03, r), mask);
  }
  vec2 q = abs(fract(p * 0.5 + 0.5) * 2.0 - 1.0);  // зеркальное продолжение за краем кадра
  q = mix(p, q, step(0.0, -min(min(p.x, p.y), min(1.0 - p.x, 1.0 - p.y))));
  gl_FragColor = vec4(texture2D(tColor, q).rgb * shade, 1.0);
}
#endif

#ifdef PASS_SSAO
void main() {
  float z = viewDistance(vUv);
  if (z > 1.0e6) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPosition(vUv, z);
  vec3 dx = viewPosition(vUv + vec2(uTexel.x, 0.0), viewDistance(vUv + vec2(uTexel.x, 0.0))) - p;
  vec3 dy = viewPosition(vUv + vec2(0.0, uTexel.y), viewDistance(vUv + vec2(0.0, uTexel.y))) - p;
  vec3 n = normalize(cross(dx, dy));
  float radius = z * 0.035; float sum = 0.0; float angle = hash12(gl_FragCoord.xy) * TAU;
  for (int k = 0; k < 12; k++) {
    float a = angle + float(k) * 2.399963; float r = sqrt((float(k) + 0.5) / 12.0);
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * 0.035 / (2.0 * uTanHalf);
    vec3 q = viewPosition(uv, viewDistance(uv)) - p; float d = length(q);
    sum += max(dot(n, q) / max(d, 1e-9) - 0.06, 0.0) * smoothstep(radius * 2.0, radius * 0.4, d);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum / 12.0 * 2.2, 0.0, 1.0)), 1.0);
}
#endif

#ifdef PASS_DOF
uniform float uFocus; uniform float uAperture;
float coc(float z) { return clamp(uAperture * abs(1.0 - uFocus / max(z, 1e-9)), 0.0, 1.0); }
void main() {
  float z = viewDistance(vUv); float centre = coc(z);
  vec3 sum = texture2D(tColor, vUv).rgb; float weight = 1.0;
  float angle = hash12(gl_FragCoord.xy) * TAU; float radius = 14.0;
  for (int k = 0; k < 28; k++) {
    float a = angle + float(k) * 2.399963; float r = sqrt((float(k) + 0.5) / 28.0);
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * radius * uTexel; float zs = viewDistance(uv);
    float c = coc(zs); if (zs > z) c = min(c, centre);
    float w = smoothstep(r - 0.12, r + 0.02, c);
    sum += min(texture2D(tColor, uv).rgb, vec3(60.0)) * w; weight += w;
  }
  gl_FragColor = vec4(sum / weight, 1.0);
}
#endif

#ifdef PASS_MOTION
uniform mat3 uPreviousRotation; uniform vec3 uCameraShift; uniform float uAmount;
void main() {
  float z = min(viewDistance(vUv), 1.0e12);
  vec3 before = uPreviousRotation * viewPosition(vUv, z) + uCameraShift;
  vec2 old = before.xy / max(-before.z, 1e-9) / uTanHalf * 0.5 + 0.5;
  vec2 v = clamp((vUv - old) * uAmount, -0.03, 0.03);
  vec3 sum = vec3(0.0); float jitter = hash12(gl_FragCoord.xy) - 0.5;
  for (int k = 0; k < 9; k++) sum += min(texture2D(tColor, vUv - v * ((float(k) + jitter) / 8.0 - 0.5)).rgb, vec3(400.0));
  gl_FragColor = vec4(sum / 9.0, 1.0);
}
#endif

#ifdef PASS_TAA
uniform sampler2D tHistory; uniform mat3 uPreviousRotation; uniform vec3 uCameraShift; uniform float uReset;
vec3 tonemap(vec3 c) { return c / (1.0 + luma(c)); } vec3 untonemap(vec3 c) { return c / max(1.0 - luma(c), 1e-3); }
void main() {
  vec3 now = tonemap(texture2D(tColor, vUv).rgb); vec3 lo = now; vec3 hi = now;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec3 c = tonemap(texture2D(tColor, vUv + vec2(float(x), float(y)) * uTexel).rgb); lo = min(lo, c); hi = max(hi, c); }
  float z = min(viewDistance(vUv), 1.0e12);
  vec3 before = uPreviousRotation * viewPosition(vUv, z) + uCameraShift;
  vec2 old = before.xy / max(-before.z, 1e-9) / uTanHalf * 0.5 + 0.5;
  bool outside = any(lessThan(old, vec2(0.0))) || any(greaterThan(old, vec2(1.0)));
  vec3 history = clamp(tonemap(texture2D(tHistory, old).rgb), lo, hi);
  float keep = outside || uReset > 0.5 ? 0.0 : mix(0.92, 0.6, smoothstep(0.0, 0.02, length((old - vUv) / uTexel) * 0.002));
  gl_FragColor = vec4(untonemap(mix(now, history, keep)), 1.0);
}
#endif

#ifdef PASS_COMPOSITE
uniform sampler2D tBloom; uniform sampler2D tOcclusion; uniform float uBloom; uniform float uHasOcclusion; uniform float uAberration; uniform float uVignette;
uniform vec4 uFlare; uniform vec3 uFlareColor; uniform float uAspect; vec3 flare(vec2 uv) {
  // Отражения между линзами: цепочка бликов на прямой, проходящей через центр кадра.
  vec2 s = uFlare.xy; vec2 axis = 0.5 - s; vec3 c = vec3(0.0);
  float offsets[6] = float[6](0.35, 0.72, 1.25, 1.55, 1.9, 2.35); float sizes[6] = float[6](0.03, 0.055, 0.02, 0.09, 0.045, 0.14);
  vec3 tints[6] = vec3[6](vec3(0.5, 0.7, 1.0), vec3(0.4, 1.0, 0.7), vec3(1.0, 0.6, 0.3), vec3(0.45, 0.55, 1.0), vec3(1.0, 0.8, 0.4), vec3(0.6, 0.4, 0.9));
  for (int k = 0; k < 6; k++) {
    vec2 d = (uv - (s + axis * offsets[k])) * vec2(uAspect, 1.0); float r = length(d) / sizes[k];
    float edge = smoothstep(1.0, 0.86, r) * (0.35 + 0.65 * smoothstep(0.3, 1.0, r));
    c += tints[k] * edge * 0.028;
  }
  vec2 q = (uv - s) * vec2(uAspect, 1.0); float r = length(q); float a = atan(q.y, q.x);
  float star = pow(abs(cos(a * 4.0)), 180.0) + 0.35 * pow(abs(cos(a * 8.0 + 0.39)), 90.0);
  c += vec3(1.0, 0.94, 0.86) * (star * 0.055 / (r * 7.0 + 0.05) * exp(-r * 4.5) + 0.02 * exp(-r * 3.0));
  float halo = exp(-sq((r - 0.42) / 0.02));
  c += vec3(0.7 + 0.3 * cos(r * 90.0), 0.7 + 0.3 * cos(r * 90.0 + 2.0), 0.7 + 0.3 * cos(r * 90.0 + 4.0)) * halo * 0.012;
  return c * uFlare.z * uFlareColor;
}
void main() {
  vec2 c = vUv - 0.5; vec2 shift = c * dot(c, c) * uAberration * 0.012;
  vec3 color = vec3(texture2D(tColor, vUv - shift).r, texture2D(tColor, vUv).g, texture2D(tColor, vUv + shift).b);
  if (uHasOcclusion > 0.5) color *= texture2D(tOcclusion, vUv).r;
  color += texture2D(tBloom, vUv).rgb * uBloom;
  if (uFlare.z > 0.0) color += flare(vUv);
  color *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(c * vec2(1.0, 0.9)) * 1.25);
  vec3 result = toSrgb(acesFitted(color));
  // Дизеринг убирает полосы на плавных градиентах.
  gl_FragColor = vec4(result + (hash12(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0, luma(result));
}
#endif

#ifdef PASS_FXAA
void main() {
  vec4 m = texture2D(tColor, vUv);
  float nw = texture2D(tColor, vUv + vec2(-1, 1) * uTexel).a; float ne = texture2D(tColor, vUv + vec2(1, 1) * uTexel).a;
  float sw = texture2D(tColor, vUv + vec2(-1, -1) * uTexel).a; float se = texture2D(tColor, vUv + vec2(1, -1) * uTexel).a;
  float lo = min(m.a, min(min(nw, ne), min(sw, se))); float hi = max(m.a, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.035, hi * 0.11)) { gl_FragColor = vec4(m.rgb, 1.0); return; }
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uTexel;
  vec3 a = 0.5 * (texture2D(tColor, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tColor, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec4 b1 = texture2D(tColor, vUv - dir * 0.5); vec4 b2 = texture2D(tColor, vUv + dir * 0.5);
  vec3 b = a * 0.5 + 0.25 * (b1.rgb + b2.rgb); float lb = luma(b);
  gl_FragColor = vec4(lb < lo || lb > hi ? a : b, 1.0);
}
#endif
