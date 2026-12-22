#include <common>
#include <logdepthbuf_pars_vertex>
// Силовые линии диполя, сжатые солнечным ветром спереди и вытянутые в хвост сзади.
attribute float along; attribute float shell;
uniform mat3 uMagnetic; uniform vec3 uSunDir; uniform vec3 uOrigin; uniform float uPlanet; uniform float uStandoff; uniform float uTail;
varying float vAlong; varying float vShell;
void main() {
  vec3 p = uMagnetic * position;
  float x = dot(p, uSunDir); vec3 across = p - uSunDir * x;
  float r = length(p) / uStandoff;
  if (x > 0.0) x *= 1.0 / (1.0 + 0.55 * r * r);
  else { float stretch = smoothstep(0.35, 1.1, r); x *= 1.0 + stretch * uTail / uStandoff * 0.55 * r; across *= 1.0 - 0.25 * stretch; }
  vAlong = along; vShell = shell;
  gl_Position = projectionMatrix * viewMatrix * vec4(uOrigin + (uSunDir * x + across) * uPlanet, 1.0);
  #include <logdepthbuf_vertex>
}
