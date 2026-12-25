#include common
in vec4 iStack;
out vec3 vEntry;
flat out vec3 vEye;
/* seed, visibility, and 1 for a gas flare or 0 for steam */
flat out vec3 vPlume;

void main() {
  float d = length(iStack.xyz - uCam);
  vPlume = vec3(hash(iStack.xz), 1. - smoothstep(650., 1300., d), iStack.w);
  vEye = uCam - iStack.xyz;
  vEntry = vec3(40., 37., 11.) + position * vec3(128., 80., 80.);
  gl_Position = d < 1300. ? projectionMatrix * vec4(mat3(viewMatrix) * (vEntry - vEye), 1.) : vec4(2., 2., 2., 1.);
}
