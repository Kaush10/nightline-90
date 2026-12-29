#include common
centroid in vec2 vUv;
flat in vec3 vColor;
layout(location = 0) out vec4 outColor;
void main() {
  outColor = vec4(vColor * sq(max(1. - dot(vUv, vUv), 0.)), 0.);
}
