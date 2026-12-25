#include common
/* Centre and pool strength, forward and half length, right and half width. */
in vec4 iPos;
in vec4 iFwd;
in vec4 iRight;
out vec2 vUv;
#ifdef SHADOW
in vec4 iAxles;
out vec2 vContact;
flat out vec3 vAxles;
#else
flat out float vStrength;
#endif
void main() {
  vUv = position.xy;
#ifdef SHADOW
  vec2 offset = position.xy * vec2(iRight.w, iFwd.w);
  vContact = offset / iAxles.w;
  // Keep the axle distances flat. The front and rear overhangs differ.
  vAxles = iAxles.xyz / iAxles.w;
#else
  if (iPos.w == 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec2 offset = position.xy * vec2(2.9, 9.5) + vec2(0., iFwd.w + 8.65);
  vStrength = iPos.w;
#endif
  vec3 at = iPos.xyz + iFwd.xyz * offset.y + iRight.xyz * offset.x;
  at.y += .025;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
}
