#include common

in vec4 aRoad;
in vec4 aShape;
in vec3 aLight;
/* direction to the right along the level (x, z), and how far the spot is under the tunnel roof or between the towers */
in vec4 aSide;

out vec3 vWorld;
out vec3 vNormal;
out vec3 vLight;
/* s, metres from the carriageway's left lane edge, lane count, shoulder width on the right */
out vec4 vRoad;
/* verge (0.6 where it is paved), ballast, oncoming, concrete surface */
out vec4 vShape;
out vec4 vSide;

void main() {
  vWorld = position;
  vNormal = normal;
  vLight = aLight;
  vRoad = aRoad;
  vShape = aShape;
  vSide = aSide;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (position - uCam), 1.);
}
