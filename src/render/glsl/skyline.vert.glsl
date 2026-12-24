uniform vec3 uCam;
uniform vec4 uMatColor[MATERIALS];
uniform vec4 uMatEmit[MATERIALS];
uniform int uMatFx[MATERIALS];
in float aMat;
out vec3 vRay;
out vec2 vUv;
flat out vec3 vColor;
flat out int vFx;
void main() {
  int id = int(aMat);
  vRay = position - uCam;
  vUv = uv;
  vFx = uMatFx[id];
  vColor = uMatColor[id].rgb * (.12 + .16 * abs(normal.z)) + uMatEmit[id].rgb;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.);
}
