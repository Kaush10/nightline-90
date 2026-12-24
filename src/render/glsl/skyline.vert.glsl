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
#ifdef SHORE
  vColor = uMatColor[id].rgb * .19;
  if (vFx == FX_ON) {
    float d = length(vRay);
    vColor = uMatEmit[id].rgb * (.52 / (1. + .002 * d));
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.);
    clip.xy += uv * clip.w * (2.8 / 128.);
    gl_Position = d > 145. ? clip : vec4(2., 2., 2., 1.);
    return;
  }
#else
  vColor = uMatColor[id].rgb * (.12 + .16 * abs(normal.z)) + uMatEmit[id].rgb;
#endif
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.);
}
