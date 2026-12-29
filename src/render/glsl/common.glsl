precision highp float;
precision highp sampler2D;

uniform vec4 uFrame[21];
#define uCam uFrame[0].xyz
#define uTime uFrame[0].w
#define uCamFoot uFrame[1].xyz
#define uPixel uFrame[1].w
#define uFogLow uFrame[2].xyz
#define uFogDensity uFrame[2].w
#define uFogHigh uFrame[3].xyz
#define uStorm uFrame[3].w
#define uGlowColor uFrame[4].xyz
#define uFlash uFrame[4].w
#define uGlowDir uFrame[5].xyz
#define uRainTime uFrame[5].w
#define uHeadPos uFrame[6].xyz
#define uHeadPower uFrame[6].w
#define uHeadDir uFrame[7].xyz
#define uHeadRight uFrame[8].xyz
#define uInvSize vec2(uFrame[7].w, uFrame[8].w)
#define uCell uFrame[9].xyz
#define uOutputScale uFrame[9].w
#define uLampColor uFrame[10].xyz
#define uMirrorFlash uFrame[10].w
#define uProbe uFrame[11].xyz
#define uHistory uFrame[11].w
#define uStrip uFrame[12].xyz
#define uVelocity uFrame[13].xyz
#define uGust uFrame[14]
#define uMouth uFrame[15]
#define uGauges uFrame[16]
#define uWater uFrame[17]
#define uForce uFrame[18].xyz
#define uBolt uFrame[18].w
#define uSpillAt uFrame[19]
#define uSpill uFrame[20]
uniform sampler2D uNoise;

/* Light from the tunnel's tubes before and after they turn from sodium to emerald. */
const vec3 SODIUM = vec3(1.45, .74, .24), EMERALD = vec3(.24, 1.22, .72);

float sq(float x) { return x * x; }

/* What the beacons of a patrol car, an arrow board or the flash of a speed trap throw on a surface at `p` that faces `n`. */
vec3 spillLight(vec3 p, vec3 n) {
  vec3 to = uSpillAt.xyz - p;
  float r2 = dot(to, to);
  return uSpill.rgb * (.3 + .7 * max(dot(n, to), 0.) * inversesqrt(r2 + .01)) / (1. + r2 * uSpillAt.w);
}

/* How far something `d` metres away has faded into the sky in the reflection probe, which keeps that distance in its alpha. */
float probeFade(float d) { return smoothstep(85., 158., d); }

/* A coloured lamp far brighter than the screen bleaches to orange or pink. Ease it down and it keeps its hue. White lamps stay as they are. */
vec3 lens(vec3 c) {
  float most = max(c.r, max(c.g, c.b)), over = max(most, 1.1) / 1.1;
  float pure = smoothstep(.8, .95, 1. - min(c.r, min(c.g, c.b)) / max(most, .001));
  return c * mix(1., (1. + .24 * log(over)) / over, pure);
}

/* One flash after another down a run of strobes. `place` is where in the run a lamp stands, 0 to 1. */
float flasher(float place) { return step(.86, fract(uTime * 1.9 + place)); }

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

/* The sky and the far water see the same low cloud and sheet lightning. */
float cloudShape(vec3 dir) {
  vec2 p = dir.xz / (max(dir.y, 0.) + .22);
  vec2 drift = uTime * vec2(.0040, .0016);
  float cloud = texture(uNoise, p * .11 + drift).r * .62 + texture(uNoise, p * .31 - drift * 1.7).g * .38;
  return smoothstep(.30, .74, cloud);
}

/* The lit cloud along the horizon, strongest towards the city. `shape` is how much cloud hangs there. */
vec3 glowBand(vec3 dir, float shape) {
  float toward = max(dot(normalize(dir.xz), uGlowDir.xz), 0.);
  vec3 sheet = vec3(.5,.66,1.) * uFlash * (1. - uBolt) * shape * smoothstep(.35,.95,dot(dir,uCell)) * (1. - smoothstep(.12,.5,dir.y));
  return sheet + uGlowColor * (.25 + .65 * shape) * (.62 + 1.1 * toward * toward) * exp(-sq((dir.y - .045) * 12.));
}

/* Light from the weather alone: grey-blue cloud above, the glow of the horizon from the sides, little from below. */
vec3 ambient(float up) {
  return mix(uFogLow * .50, uFogHigh * 2.3 + uFogLow * .72, .5 + .5 * up);
}

/* The tops of the tallest towers stand in the cloud base. */
float cloudBase(float height, vec2 at) {
  return .86 * smoothstep(105., 390., height + 70. * (textureLod(uNoise, at * .0021 + uTime * .0021, 1.).r - .5));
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

#ifdef EMERALD_BAY
vec3 tubeLight(float bay) {
  float wear = fract(bay * WEAR_STEP);
  return (bay >= EMERALD_BAY ? EMERALD : SODIUM) * (wear > .93 ? .03 : wear > .84 ? 1.6 : 5.);
}
#endif

/* A tenant can occupy several adjacent bays. Both the eye and the probe
 * must see the same lights on the same floor. */
float tenant(vec2 cell, float seed, out float storey, out float wide, out float shift, out float suite) {
  storey = hash(vec2(cell.y, seed * 61.));
  wide = 1. + floor(storey * 2.99);
  shift = floor(storey * 17.);
  suite = floor((cell.x + shift) / wide);
  return hash(vec2(suite, cell.y) + seed * 37.);
}
