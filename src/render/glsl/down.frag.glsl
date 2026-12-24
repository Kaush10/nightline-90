precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uFirst;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

vec3 tap(vec2 o) { return min(texture(uSource, vUv + o * uTexel).rgb, vec3(24.)); }

/* Bilinear corner taps give a soft shoulder around the central four pixels. */
void main() {
  vec3 corners = tap(vec2(-1.25, -1.25)) + tap(vec2(1.25, -1.25)) + tap(vec2(-1.25, 1.25)) + tap(vec2(1.25, 1.25));
  vec3 sum = corners * .1875 + tap(vec2(0.)) * .25;
  if (uFirst > .5) {
    float peak = max(sum.r, max(sum.g, sum.b));
    float knee = clamp(peak - .67, 0., .7);
    sum *= max(knee * knee / 1.4, peak - 1.02) / max(peak, 1e-4);
    sum /= 1. + peak * .104;
  }
  outColor = vec4(sum, 1.);
}
