#include common
in vec3 vDir;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyColor(dir);
  /* Low cloud lit from below, drifting. */
  vec2 p = dir.xz / (max(dir.y, 0.) + .22);
  vec2 drift = uTime * vec2(.0040, .0016);
  float cloud = texture(uNoise, p * .11 + drift).r * .62 + texture(uNoise, p * .31 - drift * 1.7).g * .38;
  float shape = smoothstep(.30, .74, cloud);
  c *= mix(.62, 1.62, shape * smoothstep(.0, .30, dir.y) + (1. - smoothstep(.0, .30, dir.y)) * .37);
  outColor = vec4(c, 0.);
}
