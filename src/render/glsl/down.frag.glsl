precision highp float;
uniform sampler2D uSource;
uniform vec4 uDown[1];
#define uTexel uDown[0].xy
#define uFirst uDown[0].z
in vec2 vUv;
layout(location = 0) out vec4 outColor;

vec3 tap(vec2 o) { return min(texture(uSource, vUv + o * uTexel).rgb, vec3(24.)); }

/* Keep energy from thin highlights as the pyramid contracts. */
void main() {
  // Four bilinear pairs cover all sixteen source texels at the first level.
  vec3 sum = .25 * (tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.)));
  if (uFirst > .5) {
    float peak = max(sum.r, max(sum.g, sum.b));
    float knee = clamp(peak - .67, 0., .7);
    sum *= max(knee * knee / 1.4, peak - 1.02) / max(peak, 1e-4);
    sum /= 1. + peak * .104;
  }
  outColor = vec4(sum, 1.);
}
