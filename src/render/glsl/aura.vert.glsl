#include common
/* The road under the car, from the lens. The body leans and squats, and the light stays on the pavement. */
uniform mat4 uRoad;
out vec2 vAt;
void main() {
  vAt = position.xy * vec2(2.5, 4.);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (uRoad * vec4(vAt.x, .03, -vAt.y, 1.)).xyz, 1.);
}
