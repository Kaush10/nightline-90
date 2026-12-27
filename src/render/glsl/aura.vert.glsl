#include common
/* The road under the player's car and a rival's, from the lens. The body leans and squats, and the light stays on the pavement. */
uniform mat4 uRoad[2];
uniform vec4 uGlow[2];
out vec2 vAt;
flat out vec4 vGlow;
void main() {
  vAt = position.xy * vec2(2.5, 4.);
  vGlow = uGlow[gl_InstanceID];
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (uRoad[gl_InstanceID] * vec4(vAt.x, .03, -vAt.y, 1.)).xyz, 1.);
}
