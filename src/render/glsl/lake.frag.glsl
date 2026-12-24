#include common
#include swell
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
  vec2 slope = wave.yz + .52 * (wind.gb - .5) + .32 * (chop.rg - .5);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  vec3 R = reflect(-V, n);
  float fresnel = .035 + .965 * pow(1. - clamp(dot(V, n), 0., 1.), 5.);
  vec3 body = vec3(.006, .024, .032) * (.72 + .37 * wave.x);
  vec3 water = mix(body, skyColor(R) * .81, fresnel);
  float lace = wind.g * .48 + chop.a * .33 + chop.g * .19;
  float crest = smoothstep(.92, 1.26, wave.x + lace * .81);
  water += vec3(.26, .34, .39) * crest * smoothstep(.36, .74, lace);
  float horizon = 1. - exp(-dist * .0022);
  outColor = vec4(mix(water * (1. + uFlash * 3.), skyColor(-V) * .72, horizon), 0.);
}
