#include common
in vec3 iStack;
out vec3 vEntry;
flat out vec3 vEye;
flat out vec2 vPlume;

void main() {
  float d = length(iStack - uCam);
  vPlume = vec2(hash(iStack.xz), 1. - smoothstep(650., 1300., d));
  vEye = uCam - iStack;
  vEntry = vec3(40., 37., 11.) + position * vec3(128., 80., 80.);
  gl_Position = d < 1300. ? projectionMatrix * vec4(mat3(viewMatrix) * (vEntry - vEye), 1.) : vec4(2., 2., 2., 1.);
}
