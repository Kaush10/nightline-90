#include common
/* The road under the player's car and a rival's, from the lens. The body leans and squats, and the light stays on the pavement. */
uniform mat4 uRoad[2];
uniform vec4 uGlow[3]; // each car's colour and strength, then how far the player's boost has swelled, and the pipes: left, right and how far back
out vec2 vAt;
out vec2 vGround;
out vec3 vEye;
flat out vec4 vGlow;
flat out float vSurge;
flat out vec3 vPipes;
void main() {
  vSurge = gl_InstanceID == 0 ? uGlow[2].x : 0.;
  // A boost throws its light back along the road, so the sheet reaches out behind.
  vAt = position.xy * vec2(2.5, position.y < 0. ? 4. + 7. * vSurge : 4.);
  vGlow = uGlow[gl_InstanceID];
  mat4 road = uRoad[gl_InstanceID];
  vec3 at = (road * vec4(vAt.x, .03, -vAt.y, 1.)).xyz;
  vGround = at.xz + uCam.xz;
  vEye = transpose(mat3(road)) * -at;
  vPipes = uGlow[2].yzw;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * at, 1.);
}
