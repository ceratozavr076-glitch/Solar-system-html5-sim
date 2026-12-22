uniform sampler2D uSky; uniform float uBrightness; uniform float uGrid; uniform mat3 uToEquatorial;
varying vec3 vRay;
float gridLine(float value, float period, float width) {
  float d = abs(fract(value / period + 0.5) - 0.5) * period;
  return 1.0 - smoothstep(width * 0.5, width * 1.5, d);
}
void main() {
  vec3 ray = normalize(vRay);
  vec3 d = uToEquatorial * ray;
  float u = 0.5 - atan(d.y, d.x) / TAU; float shifted = fract(u + 0.5) - 0.5;
  vec2 uv = vec2(fwidth(u) <= fwidth(shifted) + 1e-6 ? u : shifted, 0.5 - asin(clamp(d.z, -1.0, 1.0)) / PI);
  vec3 c = texture2D(uSky, uv).rgb;
  c = c * c * 0.35;
  c = mix(vec3(luma(c)), c, 0.55);
  vec3 color = c * uBrightness;
  if (uGrid > 0.0) {
    // Сетка эклиптических координат: шаг 15°, линия эклиптики выделена.
    float lon = degrees(atan(ray.y, ray.x)); float lat = degrees(asin(clamp(ray.z, -1.0, 1.0)));
    float wl = max(fwidth(lat), 1e-4); float ww = max(min(fwidth(lon), 1.0), 1e-4);
    float lines = max(gridLine(lat, 15.0, wl) * step(abs(lat), 80.0), gridLine(lon, 15.0, ww) * step(abs(lat), 75.5));
    float ecliptic = 1.0 - smoothstep(wl, wl * 2.5, abs(lat));
    color += uGrid * (vec3(0.06, 0.12, 0.2) * lines + vec3(0.32, 0.22, 0.05) * ecliptic);
  }
  gl_FragColor = finish(color, 1.0);
}
