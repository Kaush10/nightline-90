#include common
in vec2 vUv;
flat in float vStrength;
layout(location = 0) out vec4 outColor;
void main() {
#ifdef SHADOW
  /* The dark footprint under a vehicle. It hides the reflection there too. */
  vec2 q = abs(vUv);
  float chassis = (1. - smoothstep(.59, 1., q.x)) * (1. - smoothstep(.69, 1., q.y));
  vec2 wheel = (q - vec2(.70, .535)) / vec2(.162, .098);
  float contact = 1. - smoothstep(.55, 1.5, length(wheel));
  float transmission = (1. - chassis * vStrength) * (1. - .98 * contact);
  outColor = vec4(0., 0., 0., 1. - transmission);
#else
  /* A pool of headlight thrown on the road ahead of a vehicle. */
  /* Multisampling can evaluate just outside the quad, where a bare pow() would blow up. */
  float y = clamp(vUv.y * .5 + .5, 0., 1.);
  float beam = exp(-sq(vUv.x / (.22 + y * .55)) * 1.6) * smoothstep(0., .10, y) * pow(1. - y, 1.6);
  outColor = vec4(vec3(.72, .82, 1.) * beam * vStrength, 0.);
#endif
}
