#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uOpacity; varying float vAlong; varying float vShell;
void main() {
  #include <logdepthbuf_fragment>
  // Бегущие импульсы — заряженные частицы, скачущие между магнитными зеркалами.
  float pulse = pow(0.5 + 0.5 * sin(vAlong * 18.0 - uTime * 3.0 + vShell * 5.0), 12.0);
  float ends = smoothstep(0.0, 0.08, 0.5 - abs(vAlong - 0.5));
  gl_FragColor = finish(uColor * (0.22 + 0.9 * pulse) * mix(1.0, 0.45, vShell) * (0.35 + 0.65 * ends) * uOpacity, 1.0);
}
