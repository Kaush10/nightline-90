#include common
/* position + heat, velocity + size */
in vec4 iPos;
in vec4 iVel;
centroid out vec2 vUv;
flat out vec3 vColor;
void main() {
  vec3 dir = iVel.xyz * .018 + vec3(0., 1e-3, 0.);
  vec3 toCam = normalize(uCam - iPos.xyz);
  vec3 side = normalize(cross(dir, toCam)) * iVel.w;
  vUv = position.xy;
  float heat = max(iPos.w, 0.);
  vColor = mix(vec3(3., .5, .05), vec3(12., 7., 2.6), heat) * heat;
  gl_Position = projectionMatrix * viewMatrix * vec4(iPos.xyz + dir * position.y + side * position.x, 1.);
  if (iPos.w <= 0.) gl_Position = vec4(2., 2., 2., 1.);
}
