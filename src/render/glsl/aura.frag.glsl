#include common
in vec2 vAt;
uniform vec4 uGlow[1];
layout(location = 0) out vec4 outColor;
void main() {
  // Tubes along the sills and across both ends.
  vec2 q = abs(vAt) - vec2(.86, 2.05);
  float out2 = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  float tube = 1. / (1. + sq(out2 / .15)), spill = exp(-max(out2, 0.) * 3.6);
  float wet = texture(uNoise, vAt * .16).a;
  float edge = smoothstep(1.5, .1, out2);
  outColor = vec4(uGlow[0].rgb * uGlow[0].a * (tube * 1.1 + spill * .42) * (.55 + .9 * wet) * edge, 0.);
}
