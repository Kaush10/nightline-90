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
  float height = smoothstep(.0, .38, dir.y);
  c *= mix(.58, 1.52, mix(.36, shape, height));
  // Cool shelf above the illuminated cloud base, with backlit breaks on the skyline.
  c *= mix(vec3(1.), vec3(.38, .52, .78), height * (.95 - .52 * shape));
  c += uGlowColor * (.25 + .65 * shape) * exp(-sq((dir.y - .045) * 12.));
  outColor = vec4(c, 0.);
}
