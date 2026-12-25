#include common
/* Where and when it left, how fast and how thick, then the road under it, how long it lasts, and 1 for a drop of water instead of a spark. */
in vec4 iPos;
in vec4 iVel;
in vec4 iKind;
centroid out vec2 vUv;
flat out vec3 vColor;
void main() {
  float age = uTime - iPos.w, heat = 1. - age / iKind.y;
  if (age < 0. || heat <= 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  // Up and over, then one bounce off the road at two fifths of the speed.
  const float G = 9.8;
  float drop = max(iPos.y - iKind.x, 0.), land = (iVel.y + sqrt(iVel.y * iVel.y + 2. * G * drop)) / G;
  float fall = age < land ? age : age - land, rise = age < land ? iVel.y : .42 * (G * land - iVel.y);
  vec3 velocity = vec3(iVel.x, rise - G * fall, iVel.z), at = iPos.xyz + iVel.xyz * age;
  at.y = max(iKind.x, (age < land ? iPos.y : iKind.x) + rise * fall - .5 * G * fall * fall);
  vec3 dir = velocity * .018 + vec3(0., 1e-3, 0.);
  vec3 side = normalize(cross(dir, uCam - at)) * iVel.w;
  vUv = vec2(position.x, position.y * 2. - 1.);
  vColor = iKind.z > .5 ? vec3(.62, .80, 1.0) * min(1., heat * 1.6) : mix(vec3(3., .5, .05), vec3(14., 8.6, 3.6), heat) * heat;
  // One that flies past the lens would be a bar across the picture.
  vColor *= smoothstep(1.2, 3.6, length(at - uCam));
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam + dir * vUv.y + side * position.x), 1.);
}
