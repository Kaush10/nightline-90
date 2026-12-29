#include common
#include swell
uniform highp samplerCube uDistrict;
in vec3 vWater;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 ray = vWater - uCam;
  float dist = length(ray);
  vec3 V = -ray / dist;
  vec3 wave = swell(vWater.xz) * (1. - smoothstep(90., 400., dist));
  vec2 drift = uTime * vec2(.017, .024);
  vec4 wind = texture(uNoise, vWater.xz * vec2(.043,.079) - drift);
  vec4 chop = texture(uNoise, vWater.zx * .186 - drift.yx * 3.);
  // Short wind rows cross the long swell. Let their normal variation
  // fall away with the projected footprint towards the horizon.
  vec2 across = vec2(dot(vWater.xz, vec2(.8, -.6)), dot(vWater.xz, vec2(.6, .8)));
  vec2 capillary = texture(uNoise, across * vec2(.035, .37) - drift * 2.6).ga - .5;
  vec2 slope = wave.yz + (.40 * (wind.gb - .5) + .29 * (chop.rg - .5)
             + capillary * vec2(.09, .19)) * (.56 + .55 * uStorm) * (1. - smoothstep(48., 510., dist));
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  // A wave leaning away shows the back of the next one, so nothing turns past edge on or mirrors what is under water.
  vec3 R = reflect(-V, n);
  R.y = abs(R.y) + .02;
  float facing = dot(V, n);
  facing = 1. - min(.5 * (facing + sqrt(facing * facing + .02)), 1.);
  float fresnel = .035 + .965 * sq(sq(facing)) * facing;
  vec3 body = vec3(.006, .024, .032) * (.72 + .37 * wave.x);
  // Project a broken vertical reflection onto the same skyline captured
  // by the car. Across a wave the glint spreads much further than sideways.
  vec3 mirror = reflect(-V, vec3(0., 1., 0.));
  vec3 rayToBank = mix(mirror, R, vec3(.13, .72, .13));
  vec4 bank = textureLod(uDistrict, rayToBank + (vWater - uProbe) / 610., .65 + .9 * wind.g);
  vec3 reflected = bank.rgb + skyColor(R) * smoothstep(.70, 1., bank.a);
  // Squalls roughen the lake in long dark streaks with slicks between them.
  float gust = texture(uNoise, vWater.xz * vec2(.0021, .0064) - drift * .12).r;
  vec3 water = mix(body, reflected * (.55 + .52 * gust), fresnel);
  float lace = wind.g * .48 + chop.a * .33 + chop.g * .19;
  float crest = smoothstep(.92, 1.26, wave.x + lace * .81 + .22 * (gust - .5));
  water += (vec3(.10, .12, .13) + uFogLow * 1.3) * crest * smoothstep(.36, .74, lace);
  // In a storm the far water goes into the same murk as the foot of the sky, with no line between them.
  float horizon = 1. - exp(-dist * mix(.0014, .0022, uStorm));
  vec3 air = skyColor(-V) * mix(.58, 1.52, .36) + glowBand(-V, cloudShape(-V));
  outColor = vec4(mix(water * (1. + uFlash * 3.), air, horizon), 0.);
}
