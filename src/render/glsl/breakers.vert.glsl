#include common
#include swell
/* Where along the wall one wave stands out from the rest, in metres, and how high. */
uniform vec2 uSurge;
out vec2 vWave;
out float vImpact;
void main() {
  vec3 p = position;
  float impact = smoothstep(.04, .93, swell(p.xz).x);
  float surge = uSurge.y * exp(-sq((uv.x - uSurge.x) / 15.));
  impact = max(impact, surge);
  // Every sea throws something over the wall, however high the road stands there.
  float foot = max(-1.5, position.y - 3.);
  float crest = max(.45 + uStorm * (1.3 + impact * 4.4), position.y + 1.2 + uStorm * (.6 + impact * 4.2)) + 8. * surge;
  p.y = mix(foot, crest, uv.y);
  p.xz += uv.y * normal.xz * (1.5 + 1.6 * impact + 4. * surge);
  vImpact = (max(impact, .30 * uStorm * uStorm) + 1.5 * surge) * (1. - fogAmount(length(p - uCam)));
  vWave = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
}
