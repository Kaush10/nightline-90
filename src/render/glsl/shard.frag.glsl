#include common
flat in vec4 vColor;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
void main() {
  // A corner is always missing.
  if (vUv.x * .8 + vUv.y > 1.25) discard;
  outColor = vColor;
}
