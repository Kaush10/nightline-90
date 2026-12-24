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
  c += uGlowColor * pow(toward, 5.) * exp(-up * 5.);
  return c * (1. + uFlash * 5.) + uFlash * vec3(.10, .12, .17);
}

float fogAmount(float dist) {
  return 1. - exp(-pow(dist * uFogDensity, 1.35));
}

vec3 applyFog(vec3 color, vec3 world) {
  vec3 ray = world - uCam;
  float dist = length(ray);
  return mix(color, skyColor(ray / dist), fogAmount(dist));
}
