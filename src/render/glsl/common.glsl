precision highp float;
precision highp sampler2D;

uniform float uTime;
uniform vec3 uCam;
uniform vec3 uFogLow;
uniform vec3 uFogHigh;
uniform vec3 uGlowColor;
uniform vec3 uGlowDir;
uniform float uFogDensity;
uniform float uFlash;
uniform vec3 uCell;
uniform float uStorm;
uniform sampler2D uNoise;

/* Light from the tunnel's tubes before and after they turn from sodium to emerald. */
const vec3 SODIUM = vec3(1.45, .74, .24), EMERALD = vec3(.16, 1.30, .56);

float sq(float x) { return x * x; }

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/* Storm sky: city light trapped under low cloud, brightest at the horizon and towards downtown. */
vec3 skyColor(vec3 dir) {
  float up = clamp(dir.y, 0., 1.);
  vec3 c = mix(uFogLow, uFogHigh, 1. - exp(-up * 3.4));
  float toward = max(dot(normalize(dir.xz + 1e-5), uGlowDir.xz), 0.);
  c += uGlowColor * (sq(sq(toward)) * toward) * exp(-up * 5.);
  if (uFlash > 0.) {
    float front = max(0., dot(dir, uCell));
    c += uFlash * vec3(.44,.62,1.) * (.58 + 3.4 * sq(sq(sq(front))));
  }
  return c;
}

float fogAmount(float dist) {
  return 1. - exp(-pow(dist * uFogDensity, 1.35));
}

vec3 applyFog(vec3 color, vec3 world) {
  vec3 ray = world - uCam;
  float dist = length(ray);
  return mix(color, skyColor(ray / dist), fogAmount(dist));
}

vec3 shopBand(vec2 uv, float seed) {
  float shop = hash(vec2(floor(uv.x / 12.), seed * 23.));
  vec3 tint = shop > .66 ? vec3(1.9, .24, .75) : shop > .33 ? vec3(.24, 1.3, 1.65) : vec3(1.9, 1.05, .40);
  return tint * step(4.65, uv.y) * step(uv.y, 5.2) * step(.25, texture(uNoise, vec2(uv.x * .23, shop)).g);
}

vec3 tubeLight(float variant) {
  return (variant >= 1. ? EMERALD : SODIUM) * (fract(variant) > .93 ? .03 : fract(variant) > .84 ? 1.6 : 5.);
}

/* A tenant can occupy several adjacent bays. Both the eye and the probe
 * must see the same lights on the same floor. */
float tenant(vec2 cell, float seed, out float storey, out float wide, out float shift, out float suite) {
  storey = hash(vec2(cell.y, seed * 61.));
  wide = 1. + floor(storey * 2.99);
  shift = floor(storey * 17.);
  suite = floor((cell.x + shift) / wide);
  return hash(vec2(suite, cell.y) + seed * 37.);
}
