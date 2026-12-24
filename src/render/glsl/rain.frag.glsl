#include common
centroid in vec2 vUv;
flat in vec3 vColor;
layout(location = 0) out vec4 outColor;
void main() {
  float a = (1. - vUv.x * vUv.x) * smoothstep(0., .3, vUv.y) * smoothstep(1., .7, vUv.y);
  outColor = vec4(vColor * a, 0.);
}
