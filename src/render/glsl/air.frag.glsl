#include common
centroid in vec2 vUv;
centroid in vec3 vColor;
layout(location = 0) out vec4 outColor;
void main() {
  outColor = vec4(vColor * (1. - vUv.x * vUv.x) * smoothstep(0., .18, vUv.y) * smoothstep(1., .55, vUv.y), 0.);
}
