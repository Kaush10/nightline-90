#include common
out vec2 vWave;

void main() {
  float surge = sin(uv.x * .123 + uTime * 2.1) + sin(uv.x * .37 - uTime * 1.4);
  vec3 p = position;
  p.y += uv.y * (.7 + uStorm * (3. + surge * 1.25));
  vWave = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
}
