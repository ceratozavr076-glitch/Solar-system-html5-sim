// Аккреционный диск: кеплерово вращение, гравитационное красное смещение и доплеровское усиление.
#include <logdepthbuf_pars_fragment>
uniform float uInnerRadius; uniform float uOuterRadius; uniform mat3 uToWorld; uniform float uSchwarzschild; uniform float uIntensity;
varying vec3 vPlane; varying vec3 vView; varying float vRadius;
void main() {
  #include <logdepthbuf_fragment>
  float x = vRadius / uInnerRadius;
  if (vRadius < uInnerRadius || vRadius > uOuterRadius) discard;
  vec3 axis = uToWorld * vec3(0.0, 0.0, 1.0);
  vec3 orbit = normalize(cross(axis, vPlane));
  float beta = min(sqrt(0.5 * uSchwarzschild / vRadius), 0.65);
  float doppler = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(orbit, normalize(-vView))) * sqrt(max(1.0 - uSchwarzschild / vRadius, 0.02));
  float angle = atan(dot(vPlane, uToWorld[1]), dot(vPlane, uToWorld[0])) - uTime * 2.2 / pow(x, 1.5);
  float swirl = 0.65 + 0.7 * fbm(vec3(cos(angle) * 2.2, sin(angle) * 2.2, x * 2.6), 5) + 0.3 * fbm(vec3(cos(angle) * 9.0, sin(angle) * 9.0, x * 9.0), 4);
  float temperature = pow(x, -0.75) * pow(max(1.0 - sqrt(1.0 / x) * 0.98, 0.0), 0.25) * doppler;
  vec3 tint = mix(vec3(1.0, 0.22, 0.04), vec3(0.8, 0.9, 1.15), smoothstep(0.15, 0.85, temperature));
  float fade = smoothstep(uOuterRadius, uOuterRadius * 0.55, vRadius);
  float density = saturate1(swirl * 1.2) * fade;
  gl_FragColor = finish(tint * pow(temperature, 3.0) * density * uIntensity, 1.0 - density * 0.92);
}
