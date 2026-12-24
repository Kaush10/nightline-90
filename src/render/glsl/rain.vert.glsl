#include common
in vec4 iSeed;
uniform vec3 uVelocity;
uniform vec3 uLampColor;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform float uHeadPower;
/* Plane across the mouth of the tunnel, relative to the camera. Rain falls on its positive side. */
uniform vec4 uMouth;
centroid out vec2 vUv;
flat out vec3 vColor;

const vec3 BOX = vec3(34., 17., 34.);

/* Drops live in a box that wraps around the camera, drawn as streaks along their motion relative to it. */
void main() {
  vec3 fall = vec3(1.6, -11.5 - iSeed.w * 4., .7);
  vec3 centre = uCam + normalize(uVelocity + vec3(1e-3)) * min(length(uVelocity) * .12, 11.);
  vec3 p = iSeed.xyz * BOX + fall * uTime;
  p = centre + mod(p - centre, BOX) - BOX * .5;
  vec3 streak = (fall - uVelocity) * (.0105 + .003 * iSeed.w);
  float len = length(streak);
  vec3 dir = streak / len;
  vec3 toCam = uCam - p;
  float dist = length(toCam);
  vec3 side = normalize(cross(dir, toCam / dist));
  float width = .0022 + dist * .00062;
  vec3 at = p + dir * len * (position.y - .5) + side * position.x * width;
  vUv = vec2(position.x, position.y);
  vec3 beam = p - uHeadPos;
  float reach = max(dot(beam, uHeadDir), 0.);
  float cone = uHeadPower * exp(-sq(length(beam - uHeadDir * reach) / (1.4 + reach * .22))) * step(.5, reach) * exp(-reach * .05);
  float near = smoothstep(.5, 2.2, dist) * smoothstep(17., 9., dist);
  vColor = (uFogLow * 1.1 + uLampColor * .045 + cone * vec3(.26, .28, .31)) * near * (.45 + .8 * iSeed.w) / (1. + len * .22);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.);
  if (dot(uMouth.xyz, p - uCam) + uMouth.w < 0.) gl_Position = vec4(2., 2., 2., 1.);
}
