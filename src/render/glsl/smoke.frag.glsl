#include common
in vec2 vUv;
flat in vec3 vPuff;
layout(location = 0) out vec4 outColor;
void main() {
  float t = vPuff.x;
  vec2 uv = vUv * .19 + vPuff.y * 8. - t * .2;
  float n = texture(uNoise, uv).r + .4 * texture(uNoise, uv * 1.7).g;
  float plume = smoothstep(.0,.7, n - .82 * dot(vUv,vUv));
  float alpha = .43 * plume * smoothstep(0., .09, t) * sq(1. - t) * vPuff.z;
  vec3 color = uFogLow * .23 + vec3(2.8, .53, .08) * exp(-t * 9.) * n;
  outColor = vec4(color * alpha, alpha);
}
