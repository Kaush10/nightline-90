#include common
in vec2 vAt;
flat in vec4 vGlow;
flat in float vSurge;
layout(location = 0) out vec4 outColor;
void main() {
  // Tubes along the sills and across both ends.
  vec2 q = abs(vAt) - vec2(.86, 2.05);
  float out2 = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  float tube = 1. / (1. + sq(out2 / .15)), spill = exp(-max(out2, 0.) * 3.6);
  float wet = texture(uNoise, vAt * .16).a;
  float edge = smoothstep(1.5, .1, out2);
  vec3 c = vGlow.rgb * vGlow.a * (tube * 1.1 + spill * .42) * (.55 + .9 * wet) * edge;
  if (vSurge > 0.) {
    // The light of the pipes on the wet road, in the driver's colour. The road runs by too fast to see more than its grooves.
    float back = -vAt.y - 1.9, grooves = texture(uNoise, vec2(vAt.x * .31, .37 + vAt.y * .012 + uTime * .21)).a;
    float pool = smoothstep(0., .9, back) * exp(-back * .62) * smoothstep(8.6 * vSurge + .2, 0., back) * exp(-sq(vAt.x / (.72 + .13 * max(back, 0.))));
    c += uStrip * vSurge * pool * (.10 + smoothstep(.20, .95, grooves)) * .042;
  }
  outColor = vec4(c, 0.);
}
