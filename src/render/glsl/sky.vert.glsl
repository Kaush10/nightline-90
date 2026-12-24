#include common
uniform mat4 uUnproject;
out vec3 vDir;
void main() {
  vec4 far = uUnproject * vec4(position.xy, 1., 1.);
  vDir = far.xyz / far.w - uCam;
  gl_Position = vec4(position.xy, 1., 1.);
}
