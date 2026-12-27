#include common
in vec2 vUv;
flat in vec4 vColor;
flat in float vSeed;
in float vHigh;
layout(location = 0) out vec4 outColor;
void main() {
  float r = dot(vUv, vUv);
  if (r > 1.) discard;
  if (vColor.a == 0.) {
    outColor = vec4(vColor.rgb * sq(1. - r) * (1. - r), 0.);
    return;
  }
  float curl = texture(uNoise, vUv * .16 + vSeed).g;
  // Gone before the rim, or a big one close to the lens shows it is a disc.
  float a = vColor.a * smoothstep(1., .1, r + (curl - .5) * 2.) * smoothstep(1., .7, r) * smoothstep(0., .55, vHigh);
  outColor = vec4(vColor.rgb * a, a);
}
