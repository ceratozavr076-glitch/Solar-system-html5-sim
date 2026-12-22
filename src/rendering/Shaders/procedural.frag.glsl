// Процедурная поверхность: кратеры по степенному закону размеров, трещины льда, полосы газовых гигантов.
varying vec2 vUv;
uniform float uSeed; uniform int uStyle; uniform vec3 uColor; uniform int uOutput; uniform float uSlopeGain; uniform float uRelief; uniform vec2 uSize;

vec3 direction(vec2 uv) {
  // Строка 0 — северный полюс, как у карт поверхностей.
  float lon = (uv.x - 0.5) * TAU; float lat = (0.5 - uv.y) * PI;
  return vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
}

// Кратеры: в каждой ячейке трёхмерной решётки не более одного.
float craters(vec3 d, float frequency, float amount) {
  vec3 p = d * frequency; vec3 cell = floor(p); float h = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 c = cell + vec3(float(x), float(y), float(z));
    vec3 r = hash33(c + uSeed * 13.0);
    if (r.z > amount) continue;
    vec3 centre = c + 0.15 + 0.7 * hash33(c.yzx + uSeed * 7.0 + 91.0);
    float size = mix(0.18, 0.62, r.x * r.x);
    float q = distance(p, centre) / size;
    if (q > 2.2) continue;
    float bowl = q < 1.0 ? (q * q * 1.18 - 1.0) : 0.0;
    float rim = 0.26 * exp(-abs(q - 1.0) * 5.0);
    h += (max(bowl, -0.9) * step(q, 1.0) + rim) * size * mix(0.35, 1.0, r.y);
  }
  return h / frequency;
}

float cracks(vec3 d, float f) { return pow(1.0 - abs(gradientNoise(d * f + uSeed)), 14.0); }

float relief(vec3 d) {
  vec3 q = d + uSeed * 0.37;
  if (uStyle == 3) return 0.0;
  float broad = fbm(q * 1.7, 5);
  if (uStyle == 6) {
    // Ядро кометы: две слипшиеся доли с шейкой.
    vec3 axis = normalize(hash33(vec3(uSeed)) - 0.5);
    float lobes = 0.55 * sq(dot(d, axis)) - 0.35 * exp(-sq(dot(d, axis) / 0.32));
    return clamp(lobes + broad * 0.9 + 0.35 * craters(d, 2.5, 0.5), -0.9, 0.9);
  }
  float c = 0.0;
  if (uStyle == 1) c = craters(d, 1.6, 0.75) * 1.5 + craters(d, 3.4, 0.8) * 1.4 + craters(d, 7.5, 0.8) * 1.3 + craters(d, 16.0, 0.8) + craters(d, 33.0, 0.8);
  if (uStyle == 0) c = craters(d, 4.0, 0.22) + craters(d, 11.0, 0.3);
  if (uStyle == 2) c = craters(d, 5.0, 0.18) * 0.7 + craters(d, 14.0, 0.3) * 0.7 - 0.02 * cracks(d, 3.0) - 0.012 * cracks(d, 7.0);
  float rough = fbm(q * 9.0, 6) * 0.12;
  float ridges = uStyle == 0 || uStyle == 5 ? (0.5 - abs(fbm(q * 3.1 + 9.0, 6))) * 0.55 : 0.0;
  float h = broad * (uStyle == 1 ? 0.75 : 0.55) + rough + ridges + c * 2.2;
  if (uStyle == 5) h = max(h - 0.32, 0.0) * 1.6;
  return clamp(h, -1.0, 1.0);
}

vec3 surfaceColor(vec3 d) {
  vec3 q = d + uSeed * 0.37; float h = relief(d);
  float patches = fbm(q * 2.3 + 40.0, 6); float grain = fbm(q * 30.0, 5);
  if (uStyle == 3) {
    float lat = asin(clamp(d.z, -1.0, 1.0));
    vec3 warp = d + 0.06 * vec3(fbm(q * 4.0, 5), fbm(q * 4.0 + 7.0, 5), 0.0);
    float bands = sin(lat * 17.0 + 2.6 * fbm(vec3(uSeed, lat * 3.0, 2.0), 3) + 1.6 * fbm(warp * vec3(5.0, 5.0, 14.0), 6));
    float storms = smoothstep(0.28, 0.5, fbm(warp * vec3(6.0, 6.0, 12.0) + 5.0, 5));
    return uColor * (1.0 + 0.22 * bands + 0.1 * grain) + 0.18 * storms;
  }
  if (uStyle == 2) {
    float frost = smoothstep(-0.15, 0.35, patches + 0.3 * abs(d.z));
    vec3 dark = uColor * vec3(0.62, 0.52, 0.46);
    return mix(dark, uColor, 0.35 + 0.65 * frost) * (1.0 + 0.10 * grain) + 0.10 * cracks(d, 3.0) * (0.3 + frost);
  }
  if (uStyle == 4) {
    float vein = pow(1.0 - abs(fbm(q * 5.0, 6)) * 1.6, 16.0);
    return mix(uColor * 0.35 * (1.0 + grain), vec3(1.0, 0.32, 0.05), saturate1(vein));
  }
  if (uStyle == 5) {
    if (h <= 0.0) return vec3(0.02, 0.055, 0.12) * (1.0 + 0.3 * patches);
    float ice = smoothstep(0.82, 0.9, abs(d.z) + 0.1 * patches);
    vec3 land = mix(vec3(0.12, 0.2, 0.06), vec3(0.42, 0.33, 0.19), smoothstep(-0.1, 0.25, patches + h * 0.4));
    return mix(land * (1.0 + 0.3 * grain), vec3(0.85, 0.9, 0.95), max(ice, smoothstep(0.55, 0.75, h)));
  }
  // Каменные тела: тёмный зрелый реголит и светлые свежие валы.
  float fresh = smoothstep(0.02, 0.35, h - fbm(q * 1.7, 5) * 0.75);
  return uColor * (0.85 + 0.5 * patches + 0.22 * grain + (uStyle == 1 ? 0.35 : 0.15) * fresh);
}

void main() {
  vec3 d = direction(vUv);
  if (uOutput == 0) { gl_FragColor = vec4(toSrgb(clamp(surfaceColor(d), 0.0, 1.0)), 1.0); return; }
  if (uOutput == 2) { gl_FragColor = vec4(relief(d), 0.0, 0.0, 1.0); return; }
  float e = TAU / uSize.x * 1.5;
  vec3 east = normalize(vec3(-d.y, d.x, 0.0) + vec3(1e-6, 0.0, 0.0)); vec3 north = cross(d, east);
  float here = relief(d);
  float dx = (relief(normalize(d + east * e)) - relief(normalize(d - east * e))) / (2.0 * e);
  float dy = (relief(normalize(d + north * e)) - relief(normalize(d - north * e))) / (2.0 * e);
  vec2 slope = vec2(dx, dy) * uRelief * uSlopeGain;
  float ao = clamp(0.78 + 0.5 * (here - fbm((d + uSeed * 0.37) * 1.7, 5) * 0.6), 0.0, 1.0);
  gl_FragColor = vec4(clamp(slope * 0.5 + 0.5, 0.0, 1.0), ao, 1.0);
}
