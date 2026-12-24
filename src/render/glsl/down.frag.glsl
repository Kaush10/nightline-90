precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uFirst;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

vec3 tap(vec2 o) { return min(texture(uSource, vUv + o * uTexel).rgb, vec3(60.)); }

/* 13-tap downsample. The first pass keeps only what is brighter than the scene's midtones. */
void main() {
  vec3 a = tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.));
  vec3 b = tap(vec2(-2., -2.)) + tap(vec2(2., -2.)) + tap(vec2(-2., 2.)) + tap(vec2(2., 2.));
  vec3 c = tap(vec2(0., -2.)) + tap(vec2(0., 2.)) + tap(vec2(-2., 0.)) + tap(vec2(2., 0.));
  vec3 sum = a * .125 + b * .03125 + c * .0625 + tap(vec2(0.)) * .125;
  if (uFirst > .5) {
    float peak = max(sum.r, max(sum.g, sum.b));
    float knee = clamp(peak - .55, 0., .7);
    sum *= max(knee * knee / 1.4, peak - .9) / max(peak, 1e-4);
    sum /= 1. + peak * .035;
  }
  outColor = vec4(sum, 1.);
}
