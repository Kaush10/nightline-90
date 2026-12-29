#include common

uniform vec4 uMatColor[MATERIALS];
uniform vec4 uMatEmit[MATERIALS];
uniform int uMatFx[MATERIALS];

in float aMat;

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec3 vLocal;
out float vLight;
flat out vec4 vColor;
flat out vec4 vEmit;
flat out int vFx;
flat out vec4 vTint;
#ifdef STATIC
out vec3 vLocalNormal;
#else
/* brake, left signal, right signal, lamps on */
flat out vec4 vState;
/* nearest street lamp relative to the vehicle (right, up, forward) and total irradiance */
flat out vec4 vLamp;
flat out mat3 vBasis;
#endif

#if defined(STATIC)
/* Two road frames per instance. The mesh is bent between them, so segments follow curve and bank. */
in vec4 iFrom;
in vec4 iTo;
in vec4 iRightFrom;
in vec4 iRightTo;
in vec2 iSpan; // length and landmark fog reduction
#elif defined(VEHICLE)
in vec4 iPos;
in vec4 iFwd;
in vec4 iUp;
in vec4 iLamp;
in vec4 iTint;
#ifdef DISTANT
in vec3 iDimensions;
#endif
#else
/* Model to world, relative to the camera. */
uniform mat4 modelMatrix;
uniform vec4 uHero[7];
#define uState uHero[0]
#define uCrush uHero[2]
#define uTint uHero[3]
uniform vec4 uLamp[2];
#ifndef CABIN
uniform vec4 uHubs[5];
#endif
#endif

void main() {
  int id = int(aMat + .5);
  vColor = uMatColor[id];
  vEmit = uMatEmit[id];
  vFx = uMatFx[id];
  vUv = uv;
  vLocal = position;

#if defined(STATIC)
  float t = -position.z / iSpan.x;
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
  if (iSpan.x == TRUSS_LENGTH) {
    float span = (floor(iTo.w) + t) / 14. - 1.;
    local.y += smoothstep(13.1, 14.3, position.y) * 7. * (1. - span * span);
    vLocal.y = local.y;
  }
  vec3 rel = origin + right * local.x + up * local.y * iFrom.w;
  // Only tunnel fixtures need a local direction in the fragment stage.
  vLocalNormal = normal * vec3(1., 1., -1.);
  vNormal = mat3(normalize(right), up, fwd) * vLocalNormal;
  vLight = mix(iRightFrom.w, iRightTo.w, clamp(t, 0., 1.));
  /* iTo.w packs the variant (whole part) and a random seed (fraction). */
  vTint = vec4(floor(iTo.w), fract(iTo.w), iSpan.y, iSpan.x);
#elif defined(VEHICLE)
  vec3 right = normalize(cross(iFwd.xyz, iUp.xyz));
  vBasis = mat3(right, iUp.xyz, iFwd.xyz);
#ifdef DISTANT
  vLocal *= iDimensions;
  vLocal.y = max(.15, vLocal.y);
#endif
  vec3 rel = iPos.xyz - uCam + right * vLocal.x + iUp.xyz * vLocal.y - iFwd.xyz * vLocal.z;
  vNormal = vBasis * (normal * vec3(1., 1., -1.));
  vLight = iLamp.w;
  vState = vec4(iPos.w, iFwd.w < -.5 || iFwd.w > 1.5 ? 1. : 0., iFwd.w > .5 ? 1. : 0., 1.);
  vTint = iTint;
  if (id == TRAILER) vTint.w += 1.;
  vLamp = iLamp;
#else
  vBasis = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, -modelMatrix[2].xyz);
  vec3 local = position, bent = normal;
#ifndef CABIN
  // On a rival's car the wheels are part of the body, told apart by this. Bodywork goes no lower than -.5.
  int hub = int(.25 - uv.y);
  if (hub > 0) {
    vec4 axle = uHubs[hub - 1];
    float c = cos(uHubs[4].x), s = sin(uHubs[4].x);
    mat2 roll = mat2(c, s, -s, c);
    local = axle.xyz + vec3(position.x, roll * position.yz * axle.w);
    bent = vec3(normal.x, roll * normal.yz);
  }
  if (uCrush.z > 0.) {
    // The nose folds back and the hood rides up. A blow to one side pushes that flank and corner in.
    // Sheet metal folds along straight creases, and each facet between them faces its own way.
    vec3 sheet = vec3(dot(position, vec3(2.1, 1.3, 1.7)), dot(position, vec3(-1.6, 2.4, .9)), dot(position, vec3(.8, -1.9, 2.6)));
    vec3 buckle = abs(fract(sheet) - .5) * 4. - 1., facet = fract(sin(floor(sheet * 2.) * 12.9898 + floor(sheet.yzx * 2.) * 78.233) * 43758.5) - .5;
    float nose = (1. - smoothstep(-2.3, -1.05, position.z)) * smoothstep(-.5, 1., uCrush.y) * (.72 + .45 * uCrush.x * position.x);
    float flank = smoothstep(.45, 1., position.x * uCrush.x) * exp(-sq((position.z + uCrush.y) * .8));
    local.z += uCrush.z * nose * (.40 + .13 * buckle.x);
    local.y += uCrush.z * (.11 * exp(-sq((position.z + 1.45) * 2.6)) * smoothstep(.62, .86, position.y) + nose * (.05 * buckle.y - .04));
    local.x -= uCrush.z * uCrush.x * flank * (.17 + .06 * buckle.z);
    bent = normalize(normal + uCrush.z * (nose + flank) * .95 * facet);
  }
#endif
  vec3 rel = (modelMatrix * vec4(local, 1.)).xyz;
  vNormal = mat3(modelMatrix) * bent;
  vLight = uLamp[0].w;
  vState = uState;
  vTint = uTint;
  vLamp = uLamp[0];
#endif
  /* The loop spans kilometres, so everything is placed relative to the camera to keep millimetres. */
  vWorld = uCam + rel;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
#ifdef CABIN
  // Reserve the near quarter of depth for the cabin. Its silhouette
  // masks the windscreen during the film pass, including moving wipers.
  gl_Position.z = gl_Position.z * .25 - gl_Position.w * .75;
#endif
}
