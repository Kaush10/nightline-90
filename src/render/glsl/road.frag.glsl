#include common

#include reflection
#include headlight
uniform sampler2D uAggregate;
in vec3 vWorld;
in vec3 vBeam;
in vec3 vNormal;
in vec3 vLight;
in float vDrainage;
in vec4 vRoad;
in vec4 vShape;
in vec4 vSide;

uniform sampler2D uStreaks;
uniform sampler2D uMirror;
uniform sampler2D uImage;
uniform vec3 uBefore[6];
layout(location = 0) out vec4 outColor;

const float LANE = 3.7;
const int GUESSES = 4;

float line(float x, float centre, float halfWidth, float aa) {
  return 1. - smoothstep(halfWidth - aa, halfWidth + aa, abs(x - centre));
}

/* Rings from raindrops landing in standing water, one random drop per cell per cycle. */
float ripples(vec2 p, float t) {
  vec2 q = p * 5.4;
  vec4 seed = texelFetch(uNoise, ivec2(floor(q)) & (textureSize(uNoise, 0) - 1), 0);
  float age = fract(t * (.9 + seed.r * .5) + seed.a * 7.);
  float ring = length(fract(q) - .3 - .4 * seed.gb) - age * .42;
  return sin(ring * 44.) * max(0., 1. - ring * ring * 140.) * sq(1. - age);
}

/* A painted arrow in a lane, 7 m long. `u` runs along it, `x` across from its middle. Turned ones lean to the right. */
float arrow(float u, float x, float turned, float aa) {
  float bend = turned * max(u - 3.2, 0.) * .55;
  x -= bend;
  float shaft = step(0., u) * step(u, 5.) * line(x, 0., .11, aa);
  float head = step(4.6, u) * step(u, 7.) * (1. - smoothstep((7. - u) * .30 - aa, (7. - u) * .30 + aa, abs(x)));
  return max(shaft, head);
}

vec2 shifted(vec3 way, vec3 shift) { return way.xy / way.z * (1. - shift.z) + shift.xy; }
/* If what the last mirror holds at `at` is seen along `way` now, where it would have been, and one over how far off it was. */
vec3 origin(vec3 way, vec2 at) {
  vec4 image = textureLod(uImage, at, 1.);
  image /= max(image.a, 1e-5);
  return vec3(shifted(way, uBefore[3] * image.r - uBefore[4] * image.g - uBefore[5] * image.b), image.r);
}
/* Where the last frame's mirror holds what the road should show at `screen` now, and how sure that is. A reflection moves like its
 * source sunk below the road, by how far off that is and how much it and the lens have moved since. The mirror knows both, but only
 * where the source was. So start from the places it can have been, from right at the road to at rest on the screen, go where each
 * leads, and take the nearest that ends up here. */
vec3 before(vec2 screen) {
  vec3 way = mat3(uBefore[0], uBefore[1], uBefore[2]) * vec3(screen, 1.);
  vec2 grain = vec2(textureSize(uImage, 1)), best = screen;
  float off = 1e9, near = -1.;
  for (int i = GUESSES; i >= 0; i--) {
    vec2 at = i > 0 ? shifted(way, uBefore[3] * gl_FragCoord.w * float(i) / float(GUESSES)) : screen;
    at = origin(way, at).xy;
    vec3 from = origin(way, at);
    float miss = length((from.xy - at) * grain);
    if (miss < 1. ? from.z > near : miss < off && near < 0.) {
      best = from.xy;
      off = miss;
      if (miss < 1.) near = from.z;
    }
  }
  vec2 from = origin(way, best).xy;
  return vec3(from, 1. - smoothstep(.5, 2., length((from - best) * grain)));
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
  // Offset the two fine samples independently with the existing long waves.
  vec4 fine = texture(uNoise, q / 1.9 + broad.br * .41);
  float detail = exp(-dist * .03);
  vec4 stone = texture(uAggregate, q / 1.28 + broad.gb * .74 + mid.rb * .045);
  float roof = vSide.z, openSky = vSide.w;

  float right = lanes * LANE;
  bool paved = vShape.x + vShape.y < .5;

  /* Wheel tracks polish the surface and hold water. */
  float lx = mod(x, LANE) - LANE * .5;
  float inLane = step(0., x) * step(x, right);
  float lane = floor(x / LANE);
  float history = hash(vec2(lane, vShape.z + 13.));
  float load = .68 + .26 * history + .27 * broad.b;
  float track = abs(lx + (broad.g - .5) * .41 + (history - .5) * .14);
  float rut = exp(-sq((track - .81 - history * .09) / (.23 * load))) * inLane * load;
  float shoulder = 1. - inLane;
  float gutter = exp(-sq((min(x, right - x) + .48) / .36));
  float rubber = rut * smoothstep(.28, .65, mid.r + (mid.a - .5) * .3);
  float salt = shoulder * smoothstep(.38, .75, mid.b + (fine.a - .5) * .6);
  float oil = (shoulder + .42 * rut) * smoothstep(.57, .77, mid.g + .22 * (fine.b - .5));

  // Saw cuts in the slabs, irregular sealed cracks and rectangular mill-and-fill repairs.
  float slabLen = mix(48., 6.1, vShape.w);
  float strip = hash(vec2(lane, floor(s / 170. + history)));
  float span = 13. + 11. * history;
  vec2 repair = vec2(s / span + 4. * history, x / LANE);
  float patchId = hash(floor(repair));
  float patchy = 0., seal = 0.;
  if (patchId >= .79) {
    vec2 shift = fract(patchId * vec2(37., 71.)) - .5;
    vec2 extent = vec2(.12 + .38 * abs(shift.y), .35 - .38 * abs(shift.x));
    vec2 edge = (abs(fract(repair) - .5 - shift * vec2(.27, .26)) - extent) * vec2(span, LANE);
    float border = max(edge.x, edge.y) + (fine.g - .5) * .10;
    patchy = 1. - smoothstep(-.02, .02, border);
    seal = 1. - smoothstep(.02, .061, abs(border));
  }
  float joint = line(mod(s + .5 * slabLen, slabLen), .5 * slabLen, .031, .012 + dist * .0009) * detail;
  float seam = line(abs(lx), LANE * .5, .022, .015 + dist * .0006) * inLane * detail;
  float split = abs(mid.g - .5 + (fine.r - .5) * .10 + (fine.a - .5) * .012);
  float crack = (1. - smoothstep(.009, .021, split)) * smoothstep(.62, .78, broad.b) * detail;
  float tar = max(crack, seal * detail);
  // Rain soaks everything. Under a roof the tyres and the leaks keep it wet in places.
  float damp = mix(.70 + .30 * uStorm, .88 + .22 * smoothstep(.36, .66, broad.g) + .16 * rut, roof);
  float basin = .44 * broad.r + .39 * mid.b + .17 * fine.r + .11 * rut + .19 * gutter - .085 * patchy;
  basin -= vDrainage * (.062 + .035 * gutter) * (1. - roof);
  float water = smoothstep(.55, .66, basin + (damp - 1.) * .4);
  float film = .50 + .12 * strip + .25 * rut + .10 * tar + .15 * oil - .15 * patchy + (mid.r - .5) * .46;
  float wet = clamp(mix(film * damp, .97, water), .01, 1.);
  float grain = (stone.b - .53) * detail * (1. - water);
  vec3 tone = mix(vec3(.036, .035, .036), vec3(.071, .068, .064), vShape.w);
  tone *= .72 + .42 * strip + .5 * (fine.a - .5) * detail + .58 * (mid.r - .5) + .89 * grain;
  tone *= (1. - .36 * rubber - .34 * patchy) * (1. - .46 * tar) * (1. - .53 * joint - .26 * seam);
  tone = mix(tone, vec3(.082, .074, .066), salt * .65);
  tone *= (1. - .84 * wet) * (1. - .45 * oil);

  vec2 dx = dFdx(vWorld.xz), dy = dFdy(vWorld.xz);
  float grit = 0.;
  bool plaza = !paved && vShape.x > .4 && vShape.x < .8 && vShape.y < .5;
  if (plaza) {
    /* Downtown pavement: big concrete flags, soaked. */
    vec2 flag = abs(fract(vec2(s, x) / 1.8) - .5);
    tone = vec3(.080, .077, .072) * (.55 + .7 * mid.r) * (1. - .4 * step(.485, flag.x));
    wet = .45 + .4 * smoothstep(.4, .7, broad.r);
    water = smoothstep(.55, .75, broad.r);
  } else if (!paved) {
    /* Verge: soaked winter grass, or track ballast in the rail median. */
    vec3 grass = mix(vec3(.018, .019, .012), vec3(.040, .034, .021), mid.r) * (.6 + .9 * fine.g);
    vec3 ballast = vec3(.040, .038, .037) * (.45 + 1.1 * fine.a);
    tone = mix(grass, ballast, step(.5, vShape.y));
    // Low ground floods first, and lies there reflecting the sky.
    water = smoothstep(.57, .62, .7 * textureGrad(uNoise, vWorld.xz / 190., dx / 190., dy / 190.).r
         + .3 * textureGrad(uNoise, vWorld.xz / 37., dx / 37., dy / 37.).b) * (1. - vShape.y) * openSky;
    wet = mix(.05, .24, water);
    grit = 1. - water;
  }

  /* Lane paint, worn and half under water. */
  float aa = .018 + dist * .00055;
  float stripe = mod(s, 12.2);
  float dash = smoothstep(0., .25, stripe) * (1. - smoothstep(3.05, 3.3, stripe));
  float paint = 0., stud = 0.;
  float footprint = min(1.8, .5 * fwidth(s));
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
    /* The fork: arrows over each lane, solid lines where it is too late to cross, and chevrons up to the nose. */
    float split = (s < FORK_FROM - 1600. ? KENNEDY_FROM : DECK_FROM) - s;
    if (vShape.z < .5 && split > 0. && split < 580.) {
      if (split > 28. && x > 0. && x < right)
        paint = max(paint, arrow(mod(-split, 85.) - 20., lane < 2. ? -lx : lx, 1., aa));
      if (split < 200.) paint = max(paint, line(abs(x - 2. * LANE), .31, .09, aa));
    }
    float ahead = FORK_FROM - s;
    if (vShape.z < .5 && ahead > 4. && ahead < 720.) {
      float away = abs(lane - 3.);
      if (ahead > 40. && away > .5 && x > 0. && x < right) paint = max(paint, arrow(mod(-ahead, 85.) - 20., lx, step(3., lane), aa) * .9);
      if (ahead < 260.) paint = max(paint, max(line(x, 3. * LANE, .10, aa), line(x, 4. * LANE, .10, aa)));
      float inside = step(3. * LANE, x) * step(x, 4. * LANE);
      paint = max(paint, step(ahead, 130.) * inside * line(mod(s - abs(lx) * 1.3, 6.5), 3.2, .32, aa * 1.6));
    }
    /* Raised reflectors between dashes. */
    float along = abs(stripe - 7.6);
    stud = (1. - smoothstep(.055, .095 + footprint, along)) * line(x, k * LANE, .069, aa);
    stud *= step(.5, k) * step(k, lanes - .6) * (1. - smoothstep(72., 148., dist));
    float worn = .52 * fine.g + .32 * stone.a + .16 * mid.r;
    float chip = smoothstep(.21, .38, worn - .13 * (1. - min(1., paint)));
    paint *= (.64 + .43 * mid.g - .27 * water) * mix(1., chip, detail) * (1. - joint * .75);
  }

  /* Player headlights: two beams with a flat cut-off, laid over the road. */
  float reach = max(vBeam.z, 0.), across = vBeam.x;
  float head = headlights(vBeam.y, reach, across);
  vec3 tint = beamTint();
  float beads = smoothstep(.65, .96, stone.a) * detail;
  vec3 light = vLight + (ambient(1.) + uFlash * vec3(1.2, 1.4, 1.8)) * (.16 + .84 * openSky);
  if (uSpill.w > 0.) light += spillLight(vWorld, N);
  vec3 color = tone * light;
  // Shop windows light the pavement at their feet, some more than others.
  if (plaza) color += tone * vec3(1.25, .82, .40) * 1.7 * openSky * exp(-sq((x - 7.) / 3.4)) * (.35 + 1.1 * smoothstep(.35, .65, mid.b));
  color += tone * head * vec3(.92, .97, 1.05) * tint * .85;
  color = mix(color, paintColor * (light * .62 + head * vec3(1.0, 1.05, 1.1) * (.88 + .86 * beads)), clamp(paint, 0., 1.));

  // Prisms return the low beams toward the driver even at grazing incidence.
  color += vec3(.86, .96, 1.) * stud * (.13 + smoothstep(2., 9., reach) * (1.6 + 3.8 * head));

  /* High beams reach much further, and light up the spray hanging over the road. */
  float high = max(uHeadPower - 1.25, 0.);
  if (high > 0.) color += vec3(.92, .97, 1.05) * tint * high * exp(-sq(across / (1.6 + reach * .085))) * smoothstep(1., 9., reach) * exp(-reach * .008) * (.05 + 1.1 * tone);

  /* The film mirrors the scene, stronger towards grazing angles. Standing water is nearly a black mirror. */
  float facing = clamp(dot(N, V), .02, 1.);
  float ring = 0.;
  if (paved && dist < 26. && roof <= .5 && water > .04) ring = uStorm * ripples(q, uTime * 1.3) * (1. - dist / 26.) * (.25 + .95 * water);
  float fresnel = .055 + .945 * sq(sq(1. - facing));
  float rough = mix(.38 - .15 * rut + .10 * patchy - .16 * max(tar, oil) - .12 * wet, .06, water);
  vec2 bump = ((stone.rg - .5) * .38 + (fine.gb - .5) * .23) * rough * detail;
  vec2 ripple = bump * vec2(.5, 1.) + ring * vec2(.05, .04) * water;
  bump = vec2(vSide.y, -vSide.x) * bump.x + vSide.xy * bump.y;
  vec3 R = reflect(-V, normalize(N + vec3(bump.x + ring * .09, 0., bump.y + ring * .07)));
  float mirror = wet * mix(.74, 1.24, water) * (1. - .78 * clamp(paint, 0., 1.)) * (1. - grit * .7) * (plaza ? .55 : 1.);
  vec2 screen = gl_FragCoord.xy * uInvSize;
  vec3 horizon = skyColor(R);
  vec3 seen = horizon * (.15 + .85 * openSky);
  vec4 image = vec4(0.);
  if (uHistory > 0. && (paved || plaza)) {
    vec3 last = before(screen);
    vec2 off = smoothstep(vec2(.5), vec2(.53), abs(last.xy - .5));
    image = textureLod(uMirror, last.xy + ripple * vec2(.10, .34), 2.6 * rough * (1. - .4 * water)) * last.z * (1. - off.x) * (1. - off.y);
  }
  if (image.a < .97 && dist < 94. && (paved || plaza)) {
    seen = mix(environment(vWorld, R, rough, horizon), seen, smoothstep(55., 94., dist));
  }
  // Bright sources outrun the display by far more than the scene stores. Give their images that headroom back.
  seen = seen * (1. - image.a) + image.rgb;
  seen *= 1. + 1.6 * smoothstep(.12, 1.4, max(seen.r, max(seen.g, seen.b))) * exp(-dist * .012);
  if (uFlash > 0.) {
    float wire = dot(R.xz, vec2(uCell.z, -uCell.x)) + .12 * ring + .035 * (fine.r - .5);
    float strike = uBolt * exp(-abs(wire) * 48.) * smoothstep(.82, .97, dot(R,uCell));
    // The mirror holds last frame's cloud. Add only the light it hasn't caught yet.
    float cloud = uFlash - min(uFlash, uMirrorFlash) * image.a;
    seen += openSky * vec3(.68,.89,1.4) * (.35 + water) * (cloud + uFlash * strike * 12.);
  }
  color += seen * fresnel * mirror * 1.5;
  color += (vLight / (1. + vLight * .42) + min(sqrt(head), 1.) * (3. - 2.6 * water)) * mirror * fresnel * .13 + vLight * ring * .05 * mirror;
  // Soaked stones in a pool of lamplight each catch the lamp for themselves, thickest where the surface has worn open.
  if (paved) color += (vLight + min(head, 1.)) * smoothstep(.70, .98, stone.b) * (.22 + .78 * smoothstep(.34, .72, mid.r * .6 + fine.g * .4)) * (1. - water) * wet * detail * (.06 + .28 * fresnel);
  color *= .55 + .45 * max(openSky, roof);

  /* Splash glints picked out by the beams. */
  if (paved && dist < 60. && roof < .5) {
    vec2 g = q * vec2(3.1, 5.);
    float drop = step(.985, hash(floor(g) + floor(uTime * 14.) * 1.7));
    vec2 f = fract(g) - .5;
    color += uStorm * drop * exp(-dot(f, f) * 120.) * 1.5 * (head * .9 + dot(vLight, vec3(.12))) * smoothstep(3., 9., dist) * (1. - dist / 60.) * vec3(.75, .8, .9);
  }

  float fog = fogAmount(dist);
  float reflectance = clamp(mirror * (.63 + .71 * water + .22 * rut + grain * .78) * (.36 + .64 * max(openSky, roof)) + ring * .35, 0., 1.) * (1. - fog * .55);
  // Dozens of far lamps share the last few rows. Let them merge without burning out.
  vec3 streaks = texture(uStreaks, screen).rgb;
  streaks /= 1. + .34 * max(streaks.r, max(streaks.g, streaks.b));
  if (fog > .012) color = mix(color, skyColor(-V), fog);
  outColor = vec4(color + streaks * reflectance, 0.);
}
