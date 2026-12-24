#include common

in vec4 aRoad;
in vec4 aShape;
in vec3 aLight;

out vec3 vWorld;
out vec3 vNormal;
out vec3 vLight;
/* s, metres from the carriageway's left lane edge, lane count, shoulder width on the right */
out vec4 vRoad;
/* grass, ballast, oncoming, concrete surface */
out vec4 vShape;

void main() {
  vWorld = position;
  vNormal = normal;
  vLight = aLight;
  vRoad = aRoad;
  vShape = aShape;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (position - uCam), 1.);
}
