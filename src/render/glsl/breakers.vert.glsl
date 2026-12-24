#include common
#include swell
out vec2 vWave;
out float vImpact;
void main() {
  vec3 p = position;
  float impact = smoothstep(.04, .93, swell(p.xz).x);
  p.y = -1.5 + uv.y * (1.95 + uStorm * (1.3 + impact * 4.4));
  p.xz += uv.y * normal.xz * (1.5 + 1.6 * impact);
  vImpact = impact;
  vWave = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
}
