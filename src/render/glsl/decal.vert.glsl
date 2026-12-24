#include common
/* centre on the road + strength, forward + half length, right + half width */
in vec4 iPos;
in vec4 iFwd;
in vec4 iRight;
out vec2 vUv;
flat out float vStrength;
void main() {
  vec3 at = iPos.xyz + iFwd.xyz * position.y * iFwd.w + iRight.xyz * position.x * iRight.w;
  vUv = position.xy;
  vStrength = iPos.w;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
}
