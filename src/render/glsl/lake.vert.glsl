#include common
#include swell
out vec3 vWater;
void main() {
  vWater = position + vec3(floor(uCam.x), 0., floor(uCam.z));
  vWater.y += swell(vWater.xz).x * (1. - smoothstep(38., 65., length(position.xz)));
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (vWater - uCam), 1.);
}
