#include common
centroid in vec2 vUv;
centroid in vec3 vColor;
layout(location = 0) out vec4 outColor;
void main() {
  // Hot at the leading end, drawn out to nothing behind.
  outColor = vec4(vColor * (1. - vUv.x * vUv.x) * smoothstep(0., .05, vUv.y) * sq(1. - vUv.y) * 1.5, 0.);
}
