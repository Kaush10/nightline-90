#include common

/* One instance per light: position + half width, colour + halo size, foot on the road + facing angle. */
in vec4 iPos;
in vec4 iColor;
in vec4 iFoot;

uniform vec3 uCamFoot;
uniform float uPixel;

out vec2 vUv;
flat out vec3 vColor;
out float vAlong;
flat out vec3 vGeom;
out vec3 vWorld;

const float OMNI = -9.;

float facingGain(vec3 toCam) {
  if (iFoot.w <= OMNI) return 1.;
  vec2 dir = vec2(sin(iFoot.w), -cos(iFoot.w));
  float c = dot(dir, normalize(toCam.xz));
  return smoothstep(-.05, .35, c) * (.35 + .65 * c * c);
}

#ifdef PILLAR
uniform highp samplerCube uDistrict;
uniform vec3 uProbe;
/* A strip on the road from under the camera to the foot of the light. */
void main() {
  vec3 toCam = uCam - iPos.xyz;
  float dist = length(toCam);
  vec3 foot = iFoot.xyz;
  float camH = max(uCam.y - uCamFoot.y, .3), h = max(iPos.y - foot.y, .05);
  vec3 run = foot - uCamFoot;
  float D = length(run);
  float facing = facingGain(toCam);
  /* The road only mirrors what stands low over it. A beacon high up on a tower would streak under the car, unseen. */
  bool high = h > max(40., D * .3);
  if (iPos.w == 0. || high || dist > 325. || D < 2. || facing == 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  // The first opaque surface in the probe hides lamps behind a deck or tunnel wall.
  vec3 ray = iPos.xyz - uProbe;
  float front = textureLod(uDistrict, ray, 0.).a * 200.;
  float visible = smoothstep(-4., -1., front - length(ray));
  float gain = mix(visible, 1., smoothstep(115., 155., dist)) * facing * exp(-pow(dist * uFogDensity * .95, 1.35));
  // Stop before rasterizing the overlapping, unlit ends of the reflection.
  gain *= (1. - smoothstep(205., 325., dist)) * smoothstep(1., 8., D) / (1. + D * .008);
  if (gain < .008) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  float mirror = camH / (camH + h);
  float t0 = max(mirror * .46, min(.95, max(.8, camH * 1.65) / D)), t1 = mix(mirror, 1., .68);
  float t = mix(t0, t1, position.y);
  vec3 side = normalize(cross(run / D, vec3(0., 1., 0.)));
  float halfWidth = (iPos.w * mix(t, 1., .25) + .13 + .075 * camH) * (1. + .0016 * D) * 1.24;
  vec3 at = uCamFoot + run * t + side * position.x * halfWidth;
  at.y += .02;
  vUv = vec2(position.x * 1.24, position.y);
  vAlong = t;
  vGeom = vec3(camH, h, D);
  vWorld = at;
  vColor = iColor.rgb * gain * iPos.w / (iPos.w + .22);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
  // Reject strips hidden by nearby cars and the dashboard before blending.
  // Leave room for a chord spanning a bank or a crest above the lamp foot.
  gl_Position.z += projectionMatrix[3][2];
}
#else
/* A camera-facing glow. Never smaller than a couple of pixels, so distant lamps stay lit. */
void main() {
  vec3 toCam = uCam - iPos.xyz;
  float dist = length(toCam);
  float size = abs(iColor.w);
  float radius = max(size * (1. + dist * .0011), dist * uPixel * 2.6);
  vec3 at = iPos.xyz + toCam / dist * min(iPos.w * 2. + .25, dist * .5);
  vec4 clip = projectionMatrix * viewMatrix * vec4(at, 1.);
  float cone = iColor.w < 0. ? 1. : 0.;
  vec2 corner = position.xy * vec2(1., 1. + cone * .325) - vec2(0., cone * .325);
  clip.xy += corner * radius * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vUv = corner;
  vAlong = cone;
  vGeom = vec3(iPos.w / radius, dist, hash(iPos.xz));
  vWorld = at;
  float tiny = min(1., size / (dist * uPixel * 2.6));
  float facing = facingGain(toCam);
  vColor = iColor.rgb * facing * exp(-pow(dist * uFogDensity * .72, 1.35)) * mix(tiny, 1., .35);
  gl_Position = clip;
  if (iColor.w == 0. || dist > 1700. || facing == 0.) gl_Position = vec4(2., 2., 2., 1.);
}
#endif
