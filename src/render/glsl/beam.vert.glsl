#include common
/* High beams in the rain: one pane across the front of the car, with the light behind it added up per pixel. */
out vec3 vAt;
void main() {
  vAt = uHeadPos - uCam + uHeadDir * .3 + uHeadRight * position.x * 4.5 + cross(uHeadRight, uHeadDir) * (position.y * 2.5 + 1.2);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vAt, 1.);
}
