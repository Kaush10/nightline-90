#include common

uniform vec4 uMatColor[MATERIALS];
uniform vec4 uMatEmit[MATERIALS];
uniform int uMatFx[MATERIALS];

in float aMat;
#ifdef CABIN
in float aCabin;
flat out float vCabin;
uniform vec4 uWater;
uniform vec3 uHeadRight;
#endif

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec3 vLocal;
out float vLight;
flat out vec4 vColor;
flat out vec4 vEmit;
flat out int vFx;
/* brake, left signal, right signal, lamps on */
flat out vec4 vState;
flat out vec4 vTint;
/* nearest street lamp relative to the vehicle (right, up, forward) and its strength */
flat out vec4 vLamp;
flat out mat3 vBasis;

#if defined(STATIC)
/* Two road frames per instance. The mesh is bent between them, so segments follow curve and bank. */
in vec4 iFrom;
in vec4 iTo;
in vec4 iRightFrom;
in vec4 iRightTo;
uniform float uLength;
#elif defined(VEHICLE)
in vec4 iPos;
in vec4 iFwd;
in vec4 iUp;
in vec4 iLamp;
in vec4 iTint;
#else
/* Model to world, relative to the camera. */
uniform mat4 uModel;
uniform vec4 uState;
uniform vec4 uTint;
uniform vec4 uLamp;
#endif

void main() {
  int id = int(aMat + .5);
  vColor = uMatColor[id];
  vEmit = uMatEmit[id];
  vFx = uMatFx[id];
  vUv = uv;
  vLocal = position;

#if defined(STATIC)
  float t = -position.z / uLength;
  vec3 origin = mix(iFrom.xyz - uCam, iTo.xyz - uCam, t);
  vec3 right = mix(iRightFrom.xyz, iRightTo.xyz, clamp(t, 0., 1.));
  vec3 fwd = normalize(iTo.xyz - iFrom.xyz);
  vec3 up = normalize(cross(right, fwd));
  vec3 local = position;
  if (vFx == FX_FLARE) {
    float lift = (position.y - 92.) * .06;
    float gust = uTime * 9. - lift * 4. + fract(iTo.w) * 42.;
    local.xz += lift * vec2(2.1 * sin(gust + position.z), 1.6 * cos(gust * 1.4 + position.x));
    local.y += lift * (2.2 * sin(gust * .7) + sin(gust * 2.3));
  }
  // The upper chords follow a parabola across 28 joined truss panels.
  if (uLength == TRUSS_LENGTH) {
    float span = (floor(iTo.w) + t) / 14. - 1.;
    local.y += smoothstep(13.1, 14.3, position.y) * 7. * (1. - span * span);
  }
  vec3 rel = origin + right * local.x + up * local.y * iFrom.w;
  vBasis = mat3(normalize(right), up, fwd);
  vNormal = vBasis * (normal * vec3(1., 1., -1.));
  vLight = mix(iRightFrom.w, iRightTo.w, clamp(t, 0., 1.));
  /* iTo.w packs the variant (whole part) and a random seed (fraction). */
  vTint = vec4(floor(iTo.w), fract(iTo.w), 0., 0.);
  vState = vec4(0.);
  vLamp = vec4(0., 9., 0., 0.);
#elif defined(VEHICLE)
  vec3 right = normalize(cross(iFwd.xyz, iUp.xyz));
  vBasis = mat3(right, iUp.xyz, iFwd.xyz);
  vec3 rel = iPos.xyz - uCam + right * position.x + iUp.xyz * position.y - iFwd.xyz * position.z;
  vNormal = vBasis * (normal * vec3(1., 1., -1.));
  vLight = iUp.w;
  vState = vec4(iPos.w, iFwd.w < -.5 ? 1. : 0., iFwd.w > .5 ? 1. : 0., 1.);
  vTint = iTint;
  if (id == TRAILER) vTint.w += 1.;
  vLamp = iLamp;
#else
  vBasis = mat3(uModel[0].xyz, uModel[1].xyz, -uModel[2].xyz);
  vec3 rel = (uModel * vec4(position, 1.)).xyz;
  vNormal = mat3(uModel) * normal;
#ifdef CABIN
  vCabin = aCabin;
  if (aCabin < 0.) {
    // The motor turns around the glass normal. Keep the authored pivot
    // and rebuild its tangent axes from the parked direction and wet sweep.
    vec3 axis = uModel[1].xyz;
    vec3 tangent = cross(uHeadRight, axis);
    float angle = aCabin * uWater.x, c = cos(angle), s = sin(angle);
    mat3 arm = mat3(c * uHeadRight - s * tangent, axis, s * uHeadRight + c * tangent);
    rel = uModel[3].xyz + arm * position;
    vNormal = arm * normal;
  }
#endif
  vLight = uLamp.w;
  vState = uState;
  vTint = uTint;
  vLamp = uLamp;
#endif
  /* The loop spans kilometres, so everything is placed relative to the camera to keep millimetres. */
  vWorld = uCam + rel;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
}
