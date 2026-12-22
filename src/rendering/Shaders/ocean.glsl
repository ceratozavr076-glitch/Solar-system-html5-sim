// Океан: зеркальный блик по модели GGX, отражение Френеля, рассеяние света в толще воды.

const vec3 WATER_F0 = vec3(0.0204);
const vec3 WATER_SCATTER = vec3(0.004, 0.022, 0.038);  // цвет света, вышедшего из глубины чистой воды
const vec3 WATER_SHALLOW = vec3(0.012, 0.065, 0.075);

// Рябь видна только вблизи: на большом расстоянии она заменяется шероховатостью (Кокс — Манк).
vec3 oceanNormal(vec3 n, vec3 position, float footprint) {
  float strength = 0.10 * smoothstep(3.0, 0.02, footprint);
  if (strength < 0.002) return n;
  vec3 p = position * 4.0;
  vec3 drift = vec3(uTime * 0.02, uTime * 0.013, 0.0);
  float a = fbm(p + drift, 4); float b = fbm(p.yzx + drift + 31.0, 4); float c = fbm(p.zxy - drift + 57.0, 4);
  return normalize(n + strength * vec3(a, b, c));
}

struct OceanResult { vec3 diffuse; vec3 specular; };

OceanResult shadeOcean(vec3 n, vec3 v, vec3 l, vec3 mapColor, float wind, float sunAngle) {
  OceanResult o;
  float nl = saturate1(dot(n, l)); float nv = max(dot(n, v), 1e-3);
  vec3 h = normalize(l + v);
  float nh = saturate1(dot(n, h)); float vh = saturate1(dot(v, h));
  // Средний квадратичный уклон волн по Коксу — Манку; размер солнечного диска расширяет блик.
  float alpha = sqrt(0.003 + 0.00512 * wind) + sunAngle;
  vec3 f = fresnelSchlick(WATER_F0, vh);
  o.specular = f * ggx(nh, alpha) * smithVisibility(nv, nl, alpha) * nl;
  // Подповерхностное рассеяние: преломлённый свет частично возвращается; на просвет волны зеленеют.
  float shallow = smoothstep(0.02, 0.16, luma(mapColor));
  vec3 body = mix(WATER_SCATTER, WATER_SHALLOW, shallow) + mapColor * 0.45;
  float through = pow(saturate1(dot(-v, normalize(l + n * 0.6))), 3.0) * 0.3;
  float entering = 1.0 - fresnelSchlick(WATER_F0, nl).x;
  o.diffuse = body * entering * (nl + through * smoothstep(-0.1, 0.2, dot(n, l)));
  return o;
}
