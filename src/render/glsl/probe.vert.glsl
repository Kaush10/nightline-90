uniform vec4 uProbeCam[1];
#define uOrigin uProbeCam[0].xyz
uniform int uMatFx[MATERIALS];
uniform vec4 uMatEmit[MATERIALS];
uniform vec4 uMatColor[MATERIALS];
in vec2 aSurface;
out vec3 vRay;
out vec2 vUv;
flat out int vFx;
flat out float vVariant;
flat out vec3 vColor;

void main() {
  int id = int(aSurface.x);
  vFx = uMatFx[id];
  vVariant = aSurface.y;
  vColor = uMatColor[id].rgb * .25 + uMatEmit[id].rgb;
  vRay = position - uOrigin;
  vUv = uv;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.);
}
