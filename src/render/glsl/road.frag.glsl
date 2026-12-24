#include common

#include reflection
#include headlight
uniform sampler2D uAggregate;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vLight;
in float vDrainage;
in vec4 vRoad;
in vec4 vShape;
in vec4 vSide;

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

/* A painted arrow in a lane, 7 m long. `u` runs along it, `x` across from its middle. Turned ones lean to the right. */
float arrow(float u, float x, float turned, float aa) {
  float bend = turned * max(u - 3.2, 0.) * .55;
  x -= bend;
  float shaft = step(0., u) * step(u, 5.) * line(x, 0., .11, aa);
  float head = step(4.6, u) * step(u, 7.) * (1. - smoothstep((7. - u) * .30 - aa, (7. - u) * .30 + aa, abs(x)));
  return max(shaft, head);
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
  vec2 shift = fract(patchId * vec2(37., 71.)) - .5;
  vec2 extent = vec2(.12 + .38 * abs(shift.y), .35 - .38 * abs(shift.x));
  vec2 edge = (abs(fract(repair) - .5 - shift * vec2(.27, .26)) - extent) * vec2(span, LANE);
  float border = max(edge.x, edge.y) + (fine.g - .5) * .10;
  float patchy = step(.79, patchId) * (1. - smoothstep(-.02, .02, border));
  float joint = line(mod(s + .5 * slabLen, slabLen), .5 * slabLen, .031, .012 + dist * .0009) * detail;
  float seam = line(abs(lx), LANE * .5, .022, .015 + dist * .0006) * inLane * detail;
  float split = abs(mid.g - .5 + (fine.r - .5) * .10 + (fine.a - .5) * .012);
  float crack = (1. - smoothstep(.009, .021, split)) * smoothstep(.62, .78, broad.b) * detail;
  float tar = max(crack, step(.79, patchId) * (1. - smoothstep(.02, .061, abs(border))) * detail);
  float damp = mix(.35 + .65 * uStorm, .035 + .54 * smoothstep(.52, .74, broad.g) + .16 * rut, roof);
  float basin = .44 * broad.r + .39 * mid.b + .17 * fine.r + .11 * rut + .19 * gutter - .085 * patchy;
  basin -= vDrainage * (.062 + .035 * gutter) * (1. - roof);
  float water = smoothstep(.55, .66, basin + (damp - 1.) * .4);
  float film = .29 + .14 * strip + .27 * rut + .12 * tar + .2 * oil - .14 * patchy + (mid.r - .5) * .43;
  float wet = clamp(mix(film * damp, .97, water), .01, 1.);
  float grain = (stone.b - .53) * detail * (1. - water);
  vec3 tone = mix(vec3(.036, .035, .036), vec3(.071, .068, .064), vShape.w);
  tone *= .72 + .42 * strip + .5 * (fine.a - .5) * detail + .58 * (mid.r - .5) + .89 * grain;
  tone *= (1. - .36 * rubber - .34 * patchy) * (1. - .46 * tar) * (1. - .53 * joint - .26 * seam);
  tone = mix(tone, vec3(.082, .074, .066), salt * .65);
  tone *= (1. - .35 * water) * (1. - .45 * oil);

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
    float stud = step(abs(mod(s, 24.4) - 7.6), .07 + dist * .0011) * step(abs(x - k * LANE), .05 + dist * .0004);
    paint = max(paint, stud * step(.5, k) * step(k, lanes - .6) * 1.6);
    float worn = .52 * fine.g + .32 * stone.a + .16 * mid.r;
    float chip = smoothstep(.21, .38, worn - .13 * (1. - min(1., paint)));
    paint *= (.64 + .43 * mid.g - .27 * water) * mix(1., chip, detail) * (1. - joint * .75);
  }

  /* Player headlights: two beams with a flat cut-off, laid over the road. */
  vec3 beam = vWorld - uHeadPos;
  float reach = max(dot(beam, uHeadDir), 0.);
  float across = dot(beam, uHeadRight);
  float head = headlights(beam, reach, across);
  float beads = smoothstep(.65, .96, stone.a) * detail;
  vec3 light = vLight + (uFogLow * 1.45 + uFlash * vec3(1.2, 1.4, 1.8)) * (.16 + .84 * openSky);
  vec3 color = tone * light;
  color += tone * head * vec3(.92, .97, 1.05) * .85;
  color = mix(color, paintColor * (light * .62 + head * vec3(1.0, 1.05, 1.1) * (.88 + .86 * beads)), clamp(paint, 0., 1.));

  /* High beams reach much further, and light up the spray hanging over the road. */
  float high = max(uHeadPower - 1.25, 0.);
  if (high > 0.) color += vec3(.92, .97, 1.05) * high * exp(-sq(across / (1.6 + reach * .085))) * smoothstep(1., 9., reach) * exp(-reach * .013) * .045;

  /* Sky mirrored in the film, stronger towards grazing angles. */
  float facing = clamp(dot(N, V), .02, 1.);
  float ring = 0.;
  if (paved && dist < 26. && roof <= .5) ring = uStorm * ripples(q, uTime * 1.3) * (1. - dist / 26.) * (.10 + .90 * water);
  float fresnel = .025 + .975 * sq(sq(1. - facing)) * (1. - facing);
  float rough = mix(.40 - .19 * rut + .10 * patchy - .2 * max(tar, oil), .063, water);
  vec2 bump = ((stone.rg - .5) * .38 + (fine.gb - .5) * .23) * rough * detail;
  bump = vec2(vSide.y, -vSide.x) * bump.x + vSide.xy * bump.y;
  vec3 R = reflect(-V, normalize(N + vec3(bump.x + ring * .09, 0., bump.y + ring * .07)));
  float mirror = wet * (1. - .78 * clamp(paint, 0., 1.)) * (1. - grit * .7) * (plaza ? .55 : 1.);
  vec3 horizon = skyColor(R);
  vec3 seen = horizon * (.15 + .85 * openSky);
  if (dist < 94. && grit == 0.) {
    seen = mix(environment(vWorld, R, rough, horizon), seen, smoothstep(55., 94., dist));
  }
  if (uFlash > 0.) seen += uFlash * water * openSky * vec3(.68,.89,1.4) * sq(sq(max(0.,dot(R,uCell))));
  color += seen * fresnel * mirror * .82;
  color += (vLight / (1. + vLight * .42)) * mirror * fresnel * .13 + vLight * ring * .05 * mirror;
  color *= .55 + .45 * max(openSky, roof);

  /* Splash glints picked out by the beams. */
  if (paved && dist < 60. && roof < .5) {
    vec2 g = q * vec2(3.1, 5.);
    float drop = step(.985, hash(floor(g) + floor(uTime * 14.) * 1.7));
    vec2 f = fract(g) - .5;
    color += uStorm * drop * exp(-dot(f, f) * 26.) * (head * .9 + dot(vLight, vec3(.12))) * (1. - dist / 60.) * vec3(.75, .8, .9);
  }

  float fog = fogAmount(dist);
  outColor = vec4(mix(color, skyColor(-V), fog), clamp(mirror * (.53 + .51 * water + .18 * rut + grain * .52) * (.36 + .64 * max(openSky, roof)) + ring * .35, 0., 1.) * (1. - fog * .55));
}
