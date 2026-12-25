#include common

in vec4 aRoad;
in vec4 aShape;
in vec4 aLight;
/* direction to the right along the level (x, z), and tunnel coverage and visible sky fraction */
in vec4 aSide;

out vec3 vWorld;
out vec3 vBeam;
out vec3 vNormal;
out vec3 vLight;
out float vDrainage;
/* s, metres from the carriageway's left lane edge, lane count, shoulder width on the right */
out vec4 vRoad;
/* verge (0.6 where it is paved), ballast, oncoming, concrete surface */
out vec4 vShape;
out vec4 vSide;

void main() {
  vWorld = position;
  // The three headlamp coordinates are affine across the whole road sheet.
  vec3 beam = position - uHeadPos;
  vBeam = vec3(dot(beam, uHeadRight), dot(beam, cross(uHeadRight, uHeadDir)), dot(beam, uHeadDir));
  vNormal = normal;
  vLight = aLight.rgb * 16.;
  vDrainage = aLight.w * 16.;
  vRoad = aRoad;
  vShape = aShape;
  vSide = aSide;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (vWorld - uCam), 1.);
}
