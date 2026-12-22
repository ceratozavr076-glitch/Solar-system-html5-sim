// Поверхность тела: эллипсоид со смещением вершин по карте высот и ударными кратерами.
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 uAxes;
uniform sampler2D uHeightMap;
uniform float uHeightScale;   // км на единицу карты с учётом множителя рельефа
uniform float uHasHeight;
uniform int uCraterCount;
uniform vec4 uCraters[MAX_CRATERS];      // направление и угловой радиус
uniform vec4 uCraterInfo[MAX_CRATERS];   // глубина (км), нагрев 0…1, возраст, зерно
varying vec3 vDirection;
varying vec3 vPosition;   // относительно центра тела, оси тела, км
varying vec3 vView;       // относительно камеры, оси эклиптики, км

vec2 vertexUv(vec3 d) { return vec2(atan(d.y, d.x) / 6.283185307179586 + 0.5, 0.5 - asin(clamp(d.z, -1.0, 1.0)) / 3.141592653589793); }

float craterProfile(float x) {
  // Чаша, приподнятый вал и пологий шлейф выбросов.
  if (x > 2.6) return 0.0;
  float bowl = x < 1.0 ? (x * x * 1.22 - 1.0) : 0.0;
  float rim = 0.22 * exp(-abs(x - 1.0) * 5.5);
  return x < 1.0 ? max(bowl, -1.0) + rim * x : rim;
}

void main() {
  vec3 d = normalize(position);
  float height = uHasHeight > 0.5 ? textureLod(uHeightMap, vertexUv(d), 0.0).r * uHeightScale : 0.0;
  for (int k = 0; k < uCraterCount; k++) {
    float angle = acos(clamp(dot(d, uCraters[k].xyz), -1.0, 1.0));
    height += craterProfile(angle / uCraters[k].w) * uCraterInfo[k].x;
  }
  vec3 normal = normalize(d / uAxes);
  vec3 p = d * uAxes + normal * height;
  vDirection = d;
  vPosition = p;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vView = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
