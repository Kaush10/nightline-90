#include common
in vec4 iStack;
out vec2 vUv;
flat out vec3 vPuff;
void main() {
  float seed = hash(iStack.xz);
  float t = fract(iStack.w + seed + uTime * .10);
  float age = t * 10.;
  vec3 p = iStack.xyz + vec3(5.3 * age, 4.9 * age, 1.45 * age);
  p.xz += vec2(sin(5. * iStack.w + seed * 18.), cos(16. * iStack.w)) * (1. + t * 7.);
  float d = length(p - uCam);
  vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
  clip.xy += position.xy * (6. + 23. * t) * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vPuff = vec3(t, seed + iStack.w, 1. - smoothstep(600., 1300., d));
  vUv = position.xy;
  gl_Position = d < 1300. ? clip : vec4(2., 2., 2., 1.);
}
