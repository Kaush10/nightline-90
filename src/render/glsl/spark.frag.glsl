#include common
centroid in vec2 vUv;
flat in vec3 vColor;
layout(location = 0) out vec4 outColor;
void main() {
  outColor = vec4(vColor * (1. - vUv.x * vUv.x) * (1. - vUv.y * vUv.y), 0.);
}
