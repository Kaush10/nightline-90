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
  p.y = -1.5 + uv.y * (1.95 + uStorm * (1.3 + impact * 4.4) + 8. * surge);
  p.xz += uv.y * normal.xz * (1.5 + 1.6 * impact + 4. * surge);
  vImpact = impact + 1.5 * surge;
  vWave = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
}
