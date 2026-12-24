#include common

uniform vec3 uLampColor;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHeadRight;
uniform float uHeadPower;

in vec3 vWorld;
in vec3 vNormal;
in vec3 vLight;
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

/* The two tubes over this carriageway, mirrored in the wet concrete. */
vec3 tubes(vec3 R, float x, float across, float lanes, float s) {
  float k = TUBE_H / max(R.y, .012), at = x + across * k, blur = .15 + k * .034;
  float sum = exp(-sq((at - LANE) / blur)) + exp(-sq((at - (lanes - 1.) * LANE) / blur));
  float joint = smoothstep(.04, .2 + blur, abs(mod(s + k, 12.) - 6.));
  sum *= .66 + .34 * joint;
  return mix(SODIUM, EMERALD, smoothstep(EMERALD_FROM - 8., EMERALD_FROM + 8., s)) * sum * 2.6 / blur;
}

/* Shopfronts with a lit fascia, a neon sign now and then, and the windows above, mirrored in the wet street. */
vec3 street(vec3 R, vec3 sky, float x, float across, float along, float lanes, float s) {
  float way = across > 0. ? 3. : 7.;
  float k = (across > 0. ? lanes * LANE + 10. - x : x + (vShape.z > .5 ? 10. : 34.)) / max(abs(across), .02);
  float h = R.y * k, blur = .3 + k * .05, u = s + along * k;
  float shop = u / 12., f = shop - floor(shop), id = hash(vec2(floor(shop), way)), soft = min(.5, (.5 + blur) / 12.);
  float whole = smoothstep(0., soft, f) * smoothstep(1., 1. - soft, f);
  vec3 neon = id > .66 ? vec3(1.5, .20, .66) : id > .33 ? vec3(.16, 1.0, 1.3) : vec3(1.5, .80, .26);
  vec3 inside = id > .5 ? vec3(1.05, .70, .38) : vec3(.62, .74, .80);
  float fascia = (.25 + blur * .6);
  vec3 c = inside * .50 * whole * (1. - smoothstep(4.5 - blur, 4.5 + blur, h)) * (.5 + id);
  c += neon * .9 * whole * exp(-sq((h - 4.9) / fascia)) * min(1., .5 / fascia);
  float sign = u / 90., bar = .7 + blur;
  c += neon.zxy * 1.6 * exp(-sq((fract(sign) - .5) * 90. / bar)) * (.7 / bar) * smoothstep(6., 9., h) * smoothstep(23., 19., h);
  c += vec3(1.1, .78, .45) * .15 * step(.52, hash(vec2(floor(u / 2.8), floor(h / 3.9)))) * smoothstep(5., 9., h) * smoothstep(90., 20., h);
  return sky * mix(.30, 1., smoothstep(45., 130., h)) + c * smoothstep(.02, .10, abs(across)) * exp(-k * .006);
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
  if (vShape.x + vShape.y > 1.5) {
    vec2 waves = vec2(s, x) * vec2(.024, .081);
    float swell = texture(uNoise, waves + vec2(.024, .15) * uTime).r;
    float chop = texture(uNoise, waves * 2.6 - vec2(.056, .21) * uTime).g;
    float front = sin(s * .19 - x * .7 - uTime * 2.6 + swell * 5.);
    float foam = smoothstep(.66, .9, swell * .55 + chop * .34 + .19 * front + .13 * vWorld.y + .18);
    vec3 water = uFogLow * (.07 + .26 * swell + .09 * chop);
    water += uFogHigh * (.4 + .6 * front) + vec3(.42, .59, .68) * foam * (.3 + .7 * uStorm);
    water += uLampColor * pow(chop, 7.) * (.25 + .75 * sq(sin(s * .034)));
    float mist = max(fogAmount(dist), smoothstep(120., 324., x));
    outColor = vec4(mix(water * (1. + uFlash * 4.), skyColor(-V), mist), 0.);
    return;
  }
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
  float crack = (1. - smoothstep(0., .008, abs(mid.g - .5 + (fine.r - .5) * .09))) * smoothstep(.6, .75, broad.b) * detail;

  float water = smoothstep(.42, .72, broad.r * .62 + mid.b * .42 + rut * .20 + shoulder * .16);
  float film = .29 + .19 * uStorm + .17 * vSide.z + .33 * rut + .10 * strip - .09 * patchy * (1. - water) + (mid.r - .5) * .34;
  float wet = clamp(mix(film, 1., water), .12, 1.);

  vec3 tone = mix(vec3(.030, .030, .032), vec3(.066, .062, .057), vShape.w);
  tone *= .72 + .42 * strip + .34 * (fine.r - .5) * detail * 1.6 + .45 * (mid.r - .5);
  tone *= 1. - .30 * rut - .28 * patchy - .24 * crack - .55 * joint - .35 * seam;
  tone *= mix(1., .55, water);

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
    float ahead = FORK_FROM - s;
    if (vShape.z < .5 && ahead > 4. && ahead < 720.) {
      float lane = floor(x / LANE), away = abs(lane - 3.);
      if (ahead > 40. && away > .5 && x > 0. && x < right) paint = max(paint, arrow(mod(-ahead, 85.) - 20., lx, step(3., lane), aa) * .9);
      if (ahead < 260.) paint = max(paint, max(line(x, 3. * LANE, .10, aa), line(x, 4. * LANE, .10, aa)));
      float inside = step(3. * LANE, x) * step(x, 4. * LANE);
      paint = max(paint, step(ahead, 130.) * inside * line(mod(s - abs(lx) * 1.3, 6.5), 3.2, .32, aa * 1.6));
    }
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

  float roof = vSide.z;
  vec3 light = vLight + uFogLow * 1.5 * (1. - .6 * roof) + uFlash * vec3(1.2, 1.4, 1.8);
  vec3 color = tone * light;
  color += tone * head * vec3(.92, .97, 1.05) * .85;
  color = mix(color, paintColor * (light * .62 + head * vec3(1.0, 1.05, 1.1) * 1.15), clamp(paint, 0., 1.));

  /* High beams reach much further, and light up the spray hanging over the road. */
  float high = max(uHeadPower - 1.25, 0.);
  color += vec3(.92, .97, 1.05) * high * exp(-sq(across / (1.6 + reach * .085))) * smoothstep(1., 9., reach) * exp(-reach * .013) * .045;

  /* Sky mirrored in the film, stronger towards grazing angles. */
  float facing = clamp(dot(N, V), .02, 1.);
  float ring = 0.;
  if (paved && dist < 26. && roof <= .5) ring = uStorm * ripples(q, uTime * 1.3) * (1. - dist / 26.) * (.10 + .90 * water);
  float fresnel = .025 + .975 * pow(1. - facing, 5.);
  vec3 R = reflect(-V, normalize(N + vec3(ring * .10, 0., ring * .08) + (vec3(fine.g, .5, fine.b) - .5) * .05 * detail));
  R.y = abs(R.y);
  float mirror = wet * (1. - .74 * clamp(paint, 0., 1.)) * (1. - grit * .7) * (plaza ? .55 : 1.);
  vec3 seen = skyColor(R);
  if (roof + vSide.w > .01) {
    float way = vShape.z > .5 ? -1. : 1., across = dot(R.xz, vSide.xy) * way, along = dot(R.xz, vec2(vSide.y, -vSide.x)) * way;
    if (roof > .01) seen = mix(seen, uFogLow * .25 + tubes(R, x, across, lanes, s), roof);
    else seen = mix(seen, street(R, seen, x, across, along * way, lanes, s), vSide.w);
  }
  color += seen * fresnel * mirror * .95;
  // Preserve lane contrast beneath the long rows of lights.
  color += (vLight / (1. + vLight * .22)) * mirror * fresnel * .23 + vLight * ring * .05 * mirror;

  /* Splash glints picked out by the beams. */
  if (paved && dist < 60. && roof < .5) {
    vec2 g = q * vec2(3.1, 5.);
    float drop = step(.985, hash(floor(g) + floor(uTime * 14.) * 1.7));
    vec2 f = fract(g) - .5;
    color += uStorm * drop * exp(-dot(f, f) * 26.) * (head * .9 + dot(vLight, vec3(.12))) * (1. - dist / 60.) * vec3(.75, .8, .9);
  }

  float fog = fogAmount(dist);
  outColor = vec4(mix(color, skyColor(-V), fog), clamp(mirror * (.52 + .60 * water + .24 * rut) + ring * .35, 0., 1.) * (1. - fog * .55));
}
