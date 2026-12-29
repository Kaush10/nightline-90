#include common

/* One instance per light: position + half width, colour + halo size, foot on the road + facing angle. */
in vec4 iPos;
in vec4 iColor;
in vec4 iFoot;

out vec2 vUv;
flat out vec3 vColor;
#ifdef PILLAR
out float vAlong;
flat out vec4 vGeom;
out vec3 vWorld;
#else
flat out vec4 vGeom;
flat out float vCone;
out float vAbove;
#endif

const float OMNI = -9., FLASHER = -10.;

float facingGain(vec3 toCam) {
  if (iFoot.w <= FLASHER) return flasher(FLASHER - iFoot.w);
  if (iFoot.w <= OMNI) return 1.;
  vec2 dir = vec2(sin(iFoot.w), -cos(iFoot.w));
  float c = dot(dir, normalize(toCam.xz));
  return smoothstep(-.05, .35, c) * (.35 + .65 * c * c);
}

#ifdef PILLAR
uniform highp samplerCube uDistrict;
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
  // A lamp low over the road rakes the film, which draws it out long and thin even for an eye that looks down from close by.
  float raked = (1. - smoothstep(1., 2.4, h)) * (1. - smoothstep(7., 24., D));
  float t0 = max(mirror * .46, min(.95, max(.8, camH * mix(1.65, 1.2, raked)) / D)), t1 = mix(mirror, 1., .68 + .28 * raked);
  float t = mix(t0, t1, position.y);
  vec3 side = normalize(cross(run / D, vec3(0., 1., 0.)));
  float halfWidth = (iPos.w * mix(t, 1., .25) + .13 + .075 * camH) * (1. + .0016 * D) * (1. - .52 * raked) * 1.24;
  vec3 at = uCamFoot + run * t + side * position.x * halfWidth;
  at.y += .02;
  vUv = vec2(position.x * 1.24, position.y);
  vAlong = t;
  vGeom = vec4(camH, h, D, raked);
  vWorld = at;
  vColor = iColor.rgb * gain * iPos.w / (iPos.w + .22);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
}
#else
/* A camera-facing glow. Never smaller than a couple of pixels, so distant lamps stay lit. */
void main() {
  vec3 toCam = uCam - iPos.xyz;
  float dist = length(toCam);
  float facing = facingGain(toCam);
  if (iColor.w == 0. || dist > 1700. || facing == 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  float size = abs(iColor.w);
  float radius = max(size * (1. + dist * .0011), dist * uPixel * 2.6);
  // A flare lies on the road, lower than any exhaust and close to a wall. Its glow comes well forward of both, the same size, or they would cut it off in straight lines.
  float h = iPos.y - iFoot.y, laid = h < .25 ? min(10., dist * .5) : 0.;
  radius *= 1. - laid / dist;
  // Far off, a big glow comes forward of the mast it is on, which would cut through it.
  vec3 at = iPos.xyz + toCam / dist * max(laid, min(iPos.w * 2. + .25 + size * .8 * smoothstep(60., 180., dist), dist * .5));
  vec4 clip = projectionMatrix * viewMatrix * vec4(at, 1.);
  // All pixels in a halo share the same falloff. Skip the extra strip
  // below the bulb once the camera is too close to see the rain cone.
  // Dozens of cones line up down a long row, so each gives less the further off it is.
  vCone = iColor.w < 0. ? (.010 + .038 * uStorm) * smoothstep(14., 62., dist) * (1. - .72 * smoothstep(55., 190., dist)) : 0.;
  vec2 corner = position.xy;
  if (vCone > 0. && corner.y < 0.) corner.y = -1.65;
  clip.xy += corner * radius * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vUv = corner;
  // A glow is flat and stands upright. Let it thin out towards the road, which would cut it off in a line.
  // Bringing a flare downhill towards the camera must not put its centre under its own road.
  float above = at.y - iFoot.y;
  if (laid > 0.) above = max(above, h);
  vAbove = h > 3. ? 1. : (above + radius * (corner.x * viewMatrix[1][0] + corner.y * viewMatrix[1][1])) / clamp(laid > 0. ? above : h, .05, .6);
  vGeom = vec4(iPos.w / radius, .16 + .84 * smoothstep(4., 60., dist), hash(iPos.xz), .72 * smoothstep(60., 180., dist));
  float tiny = min(1., size / (dist * uPixel * 2.6));
  vColor = iColor.rgb * facing * exp(-pow(dist * uFogDensity * .72, 1.35)) * mix(tiny, 1., .35);
  gl_Position = clip;
}
#endif
