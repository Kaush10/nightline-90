#include common

uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHeadRight;
uniform float uHeadPower;
uniform float uRain;

in vec3 vWorld;
in vec3 vNormal;
in vec3 vLight;
in vec4 vRoad;
in vec4 vShape;

/* Alpha is how mirror-like the wet surface is here. The light-pillar pass blends by it. */
layout(location = 0) out vec4 outColor;

const float LANE = 3.7;

float line(float x, float centre, float halfWidth, float aa) {
  return 1. - smoothstep(halfWidth - aa, halfWidth + aa, abs(x - centre));
}

/* Rings from raindrops landing in standing water, one random drop per cell per cycle. */
float ripples(vec2 p, float t) {
  float sum = 0.;
  for (int layer = 0; layer < 2; layer++) {
    vec2 q = p * (4.6 + float(layer) * 2.3) + float(layer) * 17.3;
    vec2 cell = floor(q);
    float r = hash(cell);
    float age = fract(t * (.9 + r * .5) + r * 7.);
    vec2 at = cell + .3 + .4 * vec2(hash(cell + 3.1), hash(cell + 7.7));
    float ring = length(q - at) - age * .42;
    sum += sin(ring * 44.) * exp(-ring * ring * 260.) * (1. - age) * (1. - age);
  }
  return sum;
}

void main() {
  float s = vRoad.x, x = vRoad.y, lanes = vRoad.z;
  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 N = normalize(vNormal);
  vec2 q = vec2(s, x + vShape.z * 91.);

  vec4 broad = texture(uNoise, q * vec2(1. / 210., 1. / 34.));
  vec4 mid = texture(uNoise, q * vec2(1. / 31., 1. / 9.));
  vec4 fine = texture(uNoise, q / 1.9);
  float detail = exp(-dist * .022);

  float right = lanes * LANE;
  bool paved = vShape.x + vShape.y < .5;

  /* Wheel tracks polish the surface and hold water. */
  float lx = mod(x, LANE) - LANE * .5;
  float inLane = step(0., x) * step(x, right);
  float rut = exp(-sq((abs(lx) - .86) / .30)) * inLane;
  float shoulder = 1. - inLane;

  /* Paving history: slabs, lane-long resurfacing strips, patches and sealed cracks. */
  float slabLen = mix(48., 6.1, vShape.w);
  float strip = hash(vec2(floor(x / LANE), floor(s / 170.)));
  float patchId = hash(vec2(floor(x / (LANE * .5)), floor(s / 23.)));
  float patchy = step(.86, patchId);
  float joint = line(mod(s + .5 * slabLen, slabLen), .5 * slabLen, .035, .02 + dist * .0009) * exp(-dist * .012);
  float seam = line(abs(lx), LANE * .5, .03, .02 + dist * .0006) * inLane * exp(-dist * .01);
  float crack = smoothstep(.035, .0, abs(mid.g - .5 + (fine.r - .5) * .12)) * smoothstep(.55, .7, broad.b) * detail;

  float water = smoothstep(.42, .72, broad.r * .62 + mid.b * .42 + rut * .20 + shoulder * .16 + patchy * .05);
  float film = .52 + .30 * rut + .10 * strip - .22 * patchy * (1. - water) + (mid.r - .5) * .34;
  float wet = clamp(mix(film, 1., water), .12, 1.);

  vec3 tone = mix(vec3(.030, .030, .032), vec3(.088, .083, .076), vShape.w);
  tone *= .72 + .42 * strip + .34 * (fine.r - .5) * detail * 1.6 + .45 * (mid.r - .5);
  tone *= 1. - .30 * rut - .28 * patchy - .5 * crack - .55 * joint - .35 * seam;
  tone *= mix(1., .55, water);

  float grit = 0.;
  if (!paved) {
    /* Verge: soaked winter grass, or track ballast in the rail median. */
    vec3 grass = mix(vec3(.018, .019, .012), vec3(.040, .034, .021), mid.r) * (.6 + .9 * fine.g);
    vec3 ballast = vec3(.040, .038, .037) * (.45 + 1.1 * fine.a);
    tone = mix(grass, ballast, step(.5, vShape.y));
    wet = .05 + .30 * smoothstep(.66, .8, broad.r) * (1. - vShape.y);
    water = 0.;
    grit = 1.;
  }

  /* Lane paint, worn and half under water. */
  float aa = .018 + dist * .00055;
  float dash = smoothstep(0., .25, mod(s, 12.2)) * (1. - smoothstep(3.05, 3.3, mod(s, 12.2)));
  float paint = 0.;
  vec3 paintColor = vec3(.62, .64, .66);
  if (paved) {
    float k = floor(x / LANE + .5);
    if (k > .5 && k < lanes - .4) paint = line(x, k * LANE, .075, aa) * dash;
    paint = max(paint, line(x, right + .05, .085, aa));
    float left = line(x, -.05, .085, aa);
    paint = max(paint, left);
    paintColor = mix(paintColor, vec3(.62, .43, .06), left);
    /* Diagonal hatching where the shoulder is wide enough to be a gore. */
    float gore = step(5., vRoad.w) * smoothstep(.5, .9, x - right) * (1. - smoothstep(vRoad.w - 1.3, vRoad.w - .9, x - right));
    paint = max(paint, gore * line(mod(s + (x - right) * 1.1, 9.), 4.5, .26, aa * 1.6));
    /* Raised reflectors between dashes. */
    float stud = step(abs(mod(s, 24.4) - 7.6), .07 + dist * .0011) * step(abs(x - k * LANE), .05 + dist * .0004);
    paint = max(paint, stud * step(.5, k) * step(k, lanes - .6) * 1.6);
    paint *= .72 + .5 * mid.g - .35 * water;
  }

  /* Player headlights: two beams with a flat cut-off, laid over the road. */
  vec3 beam = vWorld - uHeadPos;
  float reach = max(dot(beam, uHeadDir), 0.);
  float across = dot(beam, uHeadRight);
  float spread = .9 + reach * .20;
  float lobe = exp(-sq(across / spread)) + .55 * exp(-sq((across - reach * .05) / (spread * .45)));
  float head = uHeadPower * lobe * smoothstep(1.2, 7., reach) * exp(-reach * .026) * (13. / (7. + reach * .8));

  vec3 light = vLight + uFogLow * 1.5 + uFlash * vec3(1.2, 1.4, 1.8);
  vec3 color = tone * light;
  color += tone * head * vec3(.92, .97, 1.05) * .85;
  color = mix(color, paintColor * (light * .62 + head * vec3(1.0, 1.05, 1.1) * 1.15), clamp(paint, 0., 1.));

  /* Sky mirrored in the film, stronger towards grazing angles. */
  float facing = clamp(dot(N, V), .02, 1.);
  float ring = 0.;
  if (paved && dist < 26.) ring = ripples(q, uTime * 1.3) * uRain * (1. - dist / 26.) * (.10 + .90 * water);
  float fresnel = .025 + .975 * pow(1. - facing, 5.);
  vec3 R = reflect(-V, normalize(N + vec3(ring * .10, 0., ring * .08) + (vec3(fine.g, .5, fine.b) - .5) * .05 * detail));
  R.y = abs(R.y);
  float mirror = wet * (1. - .55 * clamp(paint, 0., 1.)) * (1. - grit * .7);
  color += skyColor(R) * fresnel * mirror * .95;
  color += vLight * mirror * fresnel * .30 + vLight * ring * .05 * mirror;

  /* Splash glints picked out by the beams. */
  if (paved && dist < 60.) {
    vec2 g = q * vec2(3.1, 5.);
    float drop = step(.985, hash(floor(g) + floor(uTime * 14.) * 1.7));
    vec2 f = fract(g) - .5;
    color += drop * exp(-dot(f, f) * 26.) * uRain * (head * .9 + dot(vLight, vec3(.12))) * (1. - dist / 60.) * vec3(.75, .8, .9);
  }

  outColor = vec4(applyFog(color, vWorld), clamp(mirror * (.52 + .60 * water + .24 * rut) + ring * .35, 0., 1.) * (1. - fogAmount(dist) * .55));
}
