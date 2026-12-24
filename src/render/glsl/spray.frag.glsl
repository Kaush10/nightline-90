#include common
in vec2 vUv;
flat in vec4 vColor;
flat in float vSeed;
layout(location = 0) out vec4 outColor;
void main() {
  float r = length(vUv);
  float n = texture(uNoise, vUv * .19 + vSeed * 7.).r;
  float a = (1. - smoothstep(.1, 1., r + (n - .5) * .96)) * (1. - smoothstep(.6, 1., r)) * smoothstep(-1., -.45, vUv.y) * (.68 - .42 * vUv.y) * vColor.a;
  outColor = vec4(vColor.rgb * a, a * .55);
}
