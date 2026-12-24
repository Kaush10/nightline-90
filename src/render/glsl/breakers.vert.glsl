#include common
out vec2 vWave;

void main() {
  float surge = sin(uv.x * .123 + uTime * 2.1) + sin(uv.x * .37 - uTime * 1.4);
  vec3 p = position;
  float crash = smoothstep(-.65, 1.7, surge);
  p.y += uv.y * (.85 + uStorm * (1.8 + crash * 4.9));
  vWave = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p - uCam), 1.);
}
