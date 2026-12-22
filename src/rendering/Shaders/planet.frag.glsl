#include <logdepthbuf_pars_fragment>
uniform vec3 uAxes;
uniform mat3 uToWorld;            // оси тела → эклиптика
uniform vec3 uSunDir;             // к Солнцу, оси эклиптики
uniform float uSunAngle;          // угловой радиус Солнца
uniform vec3 uSunColor;           // освещённость относительно 1 а.е.
uniform vec4 uOccluders[4];       // положение относительно центра тела (км) и радиус
uniform vec3 uOccluderTint[4];    // свет, преломлённый атмосферой закрывающего тела
uniform int uOccluderCount;
uniform vec3 uShineDir;           // отражённый свет соседнего тела
uniform vec3 uShineColor;
uniform vec3 uAmbient;

uniform sampler2D uAlbedoMap; uniform sampler2D uLowMap; uniform float uAlbedoReady; uniform vec3 uAlbedoScale;
uniform sampler2D uNormalMap; uniform float uHasNormal; uniform float uSlopeGain; uniform float uReliefScale;
uniform float uBumpFromAlbedo; uniform vec2 uTexel;
uniform float uRoughness; uniform float uMetallic; uniform float uSpecular; uniform float uLambertShare;
uniform float uDetail; uniform float uRadius;
uniform float uSaturation;

uniform sampler2D uWaterMap; uniform float uHasWater; uniform float uWind;
uniform sampler2D uNightMap; uniform float uHasNight; uniform float uNightStrength;
uniform sampler2D uCloudMap; uniform float uHasClouds; uniform float uCloudShift; uniform float uCloudHeight;
uniform vec2 uSeaIce;             // широта кромки морского льда на севере и юге (синус), 2 — нет льда

uniform float uHasAtmosphere; uniform AtmosphereModel uAtmosphere; uniform sampler2D uTransmittance; uniform sampler2D uMultiScatter;
uniform vec3 uSquash;             // перевод эллипсоида в сферу
uniform float uHaze; uniform vec3 uHazeColor;

uniform float uHasRings; uniform sampler2D uRingMap; uniform vec2 uRingRange; uniform vec3 uRingNormal;

uniform int uCraterCount; uniform vec4 uCraters[MAX_CRATERS]; uniform vec4 uCraterInfo[MAX_CRATERS];
uniform float uMolten;            // доля расплавленной поверхности
uniform vec3 uEmission;           // собственное свечение (нагретые и самосветящиеся тела)

varying vec3 vDirection; varying vec3 vPosition; varying vec3 vView;
uniform vec4 uHole;   // направление на наблюдателя и косинус радиуса подробного участка местности
#ifdef SURFACE_PATCH
varying vec3 vLocal; varying vec2 vSlope;
#endif

vec3 surfaceTexture(vec2 uv) { return uAlbedoReady > 0.5 ? texture2D(uAlbedoMap, uv).rgb : texture2D(uLowMap, uv).rgb; }

vec3 blackbody(float t) {
  // Цвет нагретой породы 700…2000 К в линейном пространстве.
  float k = clamp((t - 700.0) / 1300.0, 0.0, 1.0);
  return vec3(1.0, 0.18 + 0.42 * k, 0.02 + 0.2 * k * k) * pow(k, 2.2) * 2.6;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDirection);
  #ifndef SURFACE_PATCH
  if (dot(d, uHole.xyz) > uHole.w) discard;
  #endif
  vec2 uv = mapUv(d);
  vec3 n0 = normalize(d / uAxes);
  vec3 v = normalize(-vView);
  float footprint = length(fwidth(vPosition));   // размер пикселя на поверхности, км

  // ─── Цвет ───────────────────────────────────────────────────────────────
  vec3 low = texture2D(uLowMap, uv).rgb;
  vec3 mapped = uAlbedoReady > 0.0 ? mix(low, texture2D(uAlbedoMap, uv).rgb, uAlbedoReady) : low;
  vec3 albedo = mapped * uAlbedoScale;
  albedo = mix(vec3(luma(albedo)), albedo, uSaturation);

  // ─── Нормаль: карта уклонов, микрорельеф из яркости, процедурные детали ─
  vec3 east = normalize(vec3(-d.y, d.x, 0.0) + vec3(1e-6, 0.0, 0.0));
  vec3 north = cross(n0, east);
  vec2 slope = vec2(0.0); float ao = 1.0;
  if (uHasNormal > 0.5) {
    vec3 s = texture2D(uNormalMap, uv).rgb;
    slope = (s.rg * 2.0 - 1.0) / uSlopeGain * uReliefScale;
    ao = mix(1.0, smoothstep(0.0, 0.78, s.b), 0.75);
  }
  if (uBumpFromAlbedo > 0.0) {
    vec2 e = uTexel;
    float w = luma(surfaceTexture(uv - vec2(e.x, 0.0)));
    float r = luma(surfaceTexture(uv + vec2(e.x, 0.0)));
    float t = luma(surfaceTexture(uv - vec2(0.0, e.y)));
    float b = luma(surfaceTexture(uv + vec2(0.0, e.y)));
    slope += vec2(r - w, t - b) * uBumpFromAlbedo * uReliefScale / max(luma(mapped), 0.05);
  }
  float detail = uDetail * smoothstep(uRadius * uTexel.x * 3.0, uRadius * uTexel.x * 0.4, footprint);
  if (detail > 0.01) {
    float base = 0.9 / (uRadius * uTexel.x * TAU);
    vec3 q = vPosition * base;
    float amp = 0.0; vec3 g = vec3(0.0); float a = 1.0; float shade = 0.0;
    for (int k = 0; k < 7; k++) {
      float size = 1.0 / (base * exp2(float(k)));
      float visible = smoothstep(footprint * 1.2, footprint * 4.0, size);
      if (visible <= 0.0) break;
      vec3 o = hash33(vec3(float(k) * 7.0)) * 19.0;
      vec3 qq = q * exp2(float(k)) + o;
      g += visible * vec3(gradientNoise(qq + 11.3), gradientNoise(qq.yzx + 5.1), gradientNoise(qq.zxy + 23.7));
      shade += visible * gradientNoise(qq) * a; a *= 0.7;
    }
    slope += vec2(dot(g, east), dot(g, north)) * 0.22 * detail;
    albedo *= 1.0 + 0.28 * shade * detail;
  }

  #ifdef SURFACE_PATCH
  // Грунт под ногами: камни и рябь размером от сантиметров до десятков метров.
  slope += vSlope;
  float fine = length(fwidth(vLocal)) * 1000.0;
  vec3 m = vLocal * 1000.0; float grit = 0.0; vec3 mg = vec3(0.0);
  for (int k = 0; k < 6; k++) {
    float size = 24.0 * exp2(-float(k) * 1.6); float seen = smoothstep(fine * 1.2, fine * 4.0, size);
    if (seen <= 0.0) break;
    vec3 q = m / size + float(k) * 13.7;
    mg += seen * vec3(gradientNoise(q), gradientNoise(q.yzx + 3.1), gradientNoise(q.zxy + 8.3));
    grit += seen * gradientNoise(q + 40.0);
  }
  slope += vec2(dot(mg, east), dot(mg, north)) * 0.16;
  albedo *= 1.0 + 0.10 * grit;
  #endif

  // ─── Кратеры, образованные ударами ──────────────────────────────────────
  float heat = uMolten;
  for (int k = 0; k < uCraterCount; k++) {
    vec3 c = uCraters[k].xyz; float size = uCraters[k].w;
    float angle = acos(clamp(dot(d, c), -1.0, 1.0)); float x = angle / size;
    if (x > 9.0) continue;
    vec3 out3 = normalize(d - c * dot(d, c) + 1e-7);
    float bearing = atan(dot(out3, normalize(cross(c, vec3(0.31, 0.52, 0.79)))), dot(out3, normalize(cross(cross(c, vec3(0.31, 0.52, 0.79)), c))));
    float seed = uCraterInfo[k].w;
    float ray = pow(max(0.0, 0.55 + 0.9 * gradientNoise(vec3(cos(bearing), sin(bearing), seed) * 4.5)), 3.0);
    float blanket = exp(-max(x - 1.0, 0.0) * 0.9) * (0.45 + ray) * step(0.9, x) + smoothstep(1.02, 0.6, x) * 0.6;
    float width = uCraterInfo[k].x / max(size * uRadius, 1e-4);
    float wall = x < 1.0 ? 2.44 * x * smoothstep(1.02, 0.95, x) : -1.21 * exp(-(x - 1.0) * 5.5);
    slope += vec2(dot(out3, east), dot(out3, north)) * wall * width * 1.6;
    // Крупный кратер вскрывает светлые свежие породы, у каменных планет дно темнеет от расплава.
    albedo = mix(albedo, vec3(0.34, 0.31, 0.28) * (0.75 + 0.5 * ray), saturate1(blanket) * 0.7);
    float glow = uCraterInfo[k].y * (smoothstep(1.15, 0.2, x) + 0.35 * ray * exp(-max(x - 1.0, 0.0) * 1.6));
    heat = max(heat, glow);
  }

  vec3 local = normalize(n0 - slope.x * east - slope.y * north);
  vec3 n = normalize(uToWorld * local);
  vec3 smoothN = normalize(uToWorld * n0);

  // ─── Вода и лёд ─────────────────────────────────────────────────────────
  float water = 0.0; float ice = 0.0;
  if (uHasWater > 0.5) {
    water = smoothstep(0.35, 0.75, texture2D(uWaterMap, uv).r);
    float edge = 0.03 * fbm(d * 22.0, 4) + 0.02 * fbm(d * 70.0, 3);
    float frozen = max(smoothstep(uSeaIce.x - 0.012, uSeaIce.x + 0.012, d.z + edge), smoothstep(uSeaIce.y - 0.012, uSeaIce.y + 0.012, -d.z + edge));
    ice = frozen * water;
    float cracks = smoothstep(0.02, 0.10, abs(fbm(d * 160.0, 3)));
    albedo = mix(albedo, vec3(0.62, 0.69, 0.76) * mix(0.55, 1.0, cracks), ice);
    water *= 1.0 - ice;
  }

  // ─── Освещение ──────────────────────────────────────────────────────────
  vec3 centre = uToWorld * vPosition;
  vec3 sunlight = uSunColor;
  vec3 refracted = vec3(0.0);
  for (int k = 0; k < uOccluderCount; k++) {
    float seen = discVisibility(uOccluders[k].xyz - centre, uOccluders[k].w, uSunDir, uSunAngle);
    refracted += (1.0 - seen) * uOccluderTint[k];
    sunlight *= seen;
  }
  sunlight += refracted * uSunColor;

  float muSun = dot(smoothN, uSunDir);
  vec3 skylight = uAmbient;
  vec3 viewLoss = vec3(1.0);
  if (uHasAtmosphere > 0.5) {
    // Прямой свет ослабляется на пути к поверхности, рассеянный приходит со всего неба.
    vec3 direct = sunTransmittance(uTransmittance, uAtmosphere, 0.0, muSun, uSunAngle);
    vec2 ms = vec2(muSun * 0.5 + 0.5, 0.5 / 32.0);
    skylight += sunlight * texture2D(uMultiScatter, ms).rgb * PI;
    sunlight *= direct;
    viewLoss = transmittance(uTransmittance, uAtmosphere, 0.0, max(dot(smoothN, v), 0.02));
  }
  if (uHasRings > 0.5) {
    // Тень колец: луч к Солнцу пересекает плоскость колец.
    float slant = dot(uSunDir, uRingNormal); float hgt = dot(centre, uRingNormal);
    float along = -hgt / slant;
    if (along > 0.0) {
      float radius = length(centre + uSunDir * along);
      float t = (radius - uRingRange.x) / (uRingRange.y - uRingRange.x);
      if (t > -0.02 && t < 1.02) {
        float blur = clamp(max(along * uSunAngle * 2.0 / (uRingRange.y - uRingRange.x), fwidth(t)) * 4096.0, 1.0, 1024.0);
        float opacity = textureLod(uRingMap, vec2(t, 0.5), log2(blur)).a;
        sunlight *= pow(max(1.0 - opacity, 1e-4), min(0.5 / max(abs(slant), 0.02), 6.0) * 1.2);
      }
    }
  }
  if (uHasClouds > 0.5) {
    vec3 toSun = transpose(uToWorld) * uSunDir;
    vec3 above = normalize(d + toSun * (uCloudHeight / uRadius) / max(muSun, 0.12));
    sunlight *= 1.0 - 0.72 * texture2D(uCloudMap, mapUvLod(above) + vec2(uCloudShift, 0.0)).r * smoothstep(-0.02, 0.1, muSun);
  }

  float nl = max(dot(n, uSunDir), 0.0) * smoothstep(-0.06, 0.03, muSun);
  float nv = max(dot(n, v), 1e-3);
  vec3 h = normalize(uSunDir + v);
  vec3 f0 = mix(vec3(0.16 * uSpecular * uSpecular), albedo, uMetallic);
  float rough = mix(uRoughness, 0.42, ice);
  float a = rough * rough;
  vec3 fresnel = fresnelSchlick(f0, saturate1(dot(v, h)));
  vec3 specular = fresnel * ggx(saturate1(dot(n, h)), a) * smithVisibility(nv, max(nl, 1e-3), a) * nl;
  float diffuse = regolith(nl, nv, dot(uSunDir, v), uLambertShare);
  vec3 color = (albedo * (1.0 - uMetallic) * (1.0 - fresnel) * diffuse + specular * PI) * sunlight;

  if (water > 0.001) {
    vec3 wn = oceanNormal(smoothN, vPosition, footprint);
    OceanResult o = shadeOcean(wn, v, uSunDir, albedo, uWind, uSunAngle);
    float sky = fresnelSchlick(WATER_F0, max(dot(wn, v), 0.0)).x;
    vec3 sea = (o.diffuse + o.specular * PI) * sunlight + skylight * (sky * 0.9 + 0.02);
    color = mix(color, sea, water);
  }
  color += albedo * skylight * ao * (1.0 - water);
  float shine = max(dot(n, uShineDir), 0.0);
  color += albedo * uShineColor * shine * ao;

  // ─── Ночные огни, расплав, собственное свечение ─────────────────────────
  if (uHasNight > 0.5) {
    vec3 lights = texture2D(uNightMap, uv).rgb;
    float night = smoothstep(0.06, -0.16, muSun);
    lights = pow(max(lights - vec3(0.02, 0.025, 0.045), 0.0), vec3(1.35)) * vec3(1.25, 0.95, 0.62);
    float cover = uHasClouds > 0.5 ? texture2D(uCloudMap, uv + vec2(uCloudShift, 0.0)).r : 0.0;
    color += lights * night * uNightStrength * (1.0 - 0.75 * cover) * (1.0 - ice);
  }
  if (heat > 0.001) {
    float crust = fbm(d * 34.0 + vec3(uTime * 0.01), 5) * 1.6 + 0.5;
    float t = 700.0 + 1250.0 * clamp(heat * 1.35 - crust * (1.0 - heat * 0.75), 0.0, 1.0);
    color = mix(color, color * 0.25, saturate1(heat * 1.5));
    color += blackbody(t) * (0.35 + 0.65 * heat);
  }
  color += uEmission * (0.75 + 0.5 * fbm(d * 9.0, 4));

  if (uHaze > 0.0) {
    // Непрозрачная дымка Титана: мягкий терминатор и потемнение к краю.
    float wrap = saturate1((muSun + 0.22) / 1.22);
    vec3 haze = uHazeColor * wrap * wrap * uSunColor * (0.55 + 0.45 * max(dot(smoothN, v), 0.0));
    color = mix(color, haze, uHaze);
  }
  gl_FragColor = finish(color * viewLoss * uExposure, 1.0);
}
