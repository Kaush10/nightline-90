#include common

#include reflection
#include headlight
uniform sampler2D uSigns;
uniform vec4 uSignRects[SIGNS];
uniform vec3 uStrip;
#ifdef CABIN
uniform sampler2D uCluster;
uniform float uTurn;
uniform vec4 uGauges; /* speed, gear, lit bars, signed boost */
uniform vec4 uRadio;  /* map position, clock, combo */
uniform vec3 uAccent;
uniform vec4 uRear; // road position, lane, heading, cover
uniform vec4 uBehind[6]; // lateral offset, range, signed width, height
flat in float vCabin;
#endif
#ifdef STATIC
const float TUBES[4] = float[4](TUBE_LIST);
#endif
#if !defined(STATIC) && !defined(VEHICLE)
uniform vec4 uLivery; // a negative pattern is painted over
#endif
#if !defined(STATIC) && !defined(VEHICLE) && !defined(CABIN)
#define HERO
uniform float uShow;
uniform vec4 uGlint; // as uGusts: the other car's lamps run down the flank it has just gone past
#endif

in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec3 vLocal;
in float vLight;
flat in vec4 vColor;
flat in vec4 vEmit;
flat in int vFx;
flat in vec4 vTint;
#ifdef STATIC
in vec3 vLocalNormal;
const vec4 vState = vec4(0.);
#else
flat in vec4 vState;
flat in vec4 vLamp;
flat in mat3 vBasis;
#endif

layout(location = 0) out vec4 outColor;

float pulse(float x, float width, float aa) {
  return smoothstep(-aa, aa, x) * (1. - smoothstep(width - aa, width + aa, x));
}

#if !defined(STATIC) && !defined(VEHICLE)
/* Paintwork on the player's car, worked out from the shape of the body so it needs no texture. */
vec3 livery(vec3 base, vec3 N) {
  vec3 p = vLocal;
  float side = abs(dot(N, vBasis[0])), second = 0., dark = 0.;
  if (uLivery.w < 1.5) {
    /* Black roof and three slashes over the rear wheel. */
    dark = smoothstep(-.006, .006, p.y - 1.075);
    float u = p.z - (p.y - .5) * .8, aa = fwidth(u);
    second = pulse(u - .72, .15, aa) + pulse(u - 1.0, .07, aa) + pulse(u - 1.17, .03, aa);
    second *= smoothstep(.35, .5, side) * step(p.y, .93);
    /* The end plates of the wing match. */
    second += step(1.95, p.z) * step(.84, abs(p.x)) * step(1.05, p.y);
  } else {
    /* Twin stripes from nose to tail, over a dark sill with a pinstripe. */
    float x = abs(p.x), aa = fwidth(x), y = fwidth(p.y);
    second = (pulse(x - .185, .10, aa) + pulse(x - .325, .012, aa)) * (1. - smoothstep(.5, .7, side));
    dark = 1. - smoothstep(-y, y, p.y - .40);
    second = max(second * (1. - dark), pulse(p.y - .43, .010, y) * smoothstep(.5, .7, side));
  }
  return mix(mix(base, vec3(.010, .011, .013), dark), uLivery.rgb, clamp(second, 0., 1.));
}
#endif

#ifdef HERO
/* Two long lamps hung over the car and a card along the near side, for the showroom. */
vec3 studio(vec3 R) {
  vec3 up = cross(uHeadRight, uHeadDir), at = vWorld - uHeadPos;
  vec3 r = vec3(dot(R, uHeadRight), dot(R, up), dot(R, uHeadDir)), p = vec3(dot(at, uHeadRight), dot(at, up), dot(at, uHeadDir) + 2.15);
  vec2 q = p.xz + r.xz * (3.2 - p.y) / max(r.y, .02);
  float tubes = smoothstep(.46, .30, abs(abs(q.x) - 1.55)) * smoothstep(4.6, 3.6, abs(q.y)) * step(.02, r.y);
  vec2 k = vec2(p.y, p.z) + r.yz * (4.2 - abs(p.x)) / max(abs(r.x), .02);
  float card = smoothstep(.20, .10, abs(k.x - 1.05)) * smoothstep(4.4, 1.2, abs(k.y)) * step(.02, abs(r.x));
  // The far edge of the floor: a thin bright line along the flanks, black below it.
  float skyline = exp(-abs(r.y - .07) * 26.) + .16 * exp(-abs(r.y - .16) * 7.);
  return vec3(1.02, 1.05, 1.12) * tubes * 3.4 + (r.x < 0. ? uStrip * .42 : vec3(.56, .72, .95)) * card + vec3(.62, .60, .66) * skyline;
}
#endif

/* Lit rooms behind glass, traced as a box behind each window so they shift with the viewpoint. */
vec3 rooms(vec2 uv, vec2 bay, vec3 eye, float seed, float lit, float dist, out float glassy) {
  vec2 grid = uv / bay;
  vec2 cell = floor(grid), f = fract(grid);
  float blurX = clamp(fwidth(grid.x), .001, .5), blurY = clamp(fwidth(grid.y), .001, .5);
  float open = pulse(f.x - .06, .88, blurX) * pulse(f.y - .22, .66, blurY);
  float area = .88 * .66;
  float smear = smoothstep(.22, .5, max(blurX, blurY));
  open = mix(open, area, smear);
  glassy = open;
  float floorLit = step(1. - lit * .75, hash(vec2(cell.y, seed * 61.)));
  float roomId = hash(cell + seed * 37.);
  float on = max(step(1. - lit * .55, roomId), floorLit * step(.18, roomId));
  float average = mix(lit * .62, on, 1. - smear);
  float dim = hash(cell * 2.3 + seed * 5.);
  vec3 warm = mix(vec3(1.26, .80, .42), vec3(.88, 1.0, 1.10), step(.68, hash(vec2(cell.y, floor(cell.x / 5.)) * 1.7 + seed * 11.)));
  warm *= mix(.18 + 1.45 * dim * dim, 1., smear * .6);
  vec3 room = vec3(.55);
  if (dist < 260. && on > 0. && open > 0.) {
    vec3 ray = vec3(eye.xy, -max(eye.z, .06));
    vec3 p = vec3(f - .5, 0.);
    vec3 inv = 1. / ray;
    vec3 k = abs(inv) * vec3(.5, .5, 1.4) - inv * p;
    float hit = min(min(k.x, k.y), abs(1.4 * inv.z));
    vec3 q = p + ray * hit;
    float back = step(1.39, -q.z), top = step(.49, q.y);
    room = vec3(.42 + .32 * back + 1.5 * top * step(.3, abs(fract(q.x * 2.) - .5) * 2.));
    float desk = step(q.y, -.18) * step(.35, hash(cell * 3.3 + floor(q.x * 5.)));
    room *= 1. - .6 * desk;
    room *= .7 + .3 * hash(cell + floor((q.xy + .5) * vec2(6., 4.)));
  }
  return warm * room * average * open;
}

/*
 * Whole suites behind a wall of windows, in one pass and on no extra geometry. A ray from the eye goes through the
 * glass into a room one to three bays wide, picks up its furniture on the way, and ends on whichever surface it meets.
 * `pane` is the glass within a bay: left, bottom, width, height, as shares of the bay. A shop has goods on its walls.
 */
vec3 suites(vec2 uv, vec2 bay, vec4 pane, vec3 eye, float seed, float lit, float dist, bool shop, out float glassy) {
  vec2 grid = uv / bay, cell = floor(grid), f = grid - cell;
  vec2 blur = clamp(fwidth(grid), .001, .5);
  float smear = smoothstep(.22, .5, max(blur.x, blur.y));
  float open = mix(pulse(f.x - pane.x, pane.z, blur.x) * pulse(f.y - pane.y, pane.w, blur.y), pane.z * pane.w, smear);
  glassy = open;

  float storey, wide, shift, suite;
  float id = tenant(cell, seed, storey, wide, shift, suite);
  float on = step(1. - lit, mix(id, storey, .35));
  float average = mix(lit * .8, on, 1. - smear);
  // Mostly tungsten and warm office tubes, some neutral. Few rooms are fully lit this late.
  float dim = fract(id * 57.31 + storey * 3.7);
  vec3 tone = id > .84 ? vec3(.86, 1.0, 1.12) : id > .70 ? vec3(1.18, .90, .56) : vec3(1.22, .66, .29);
  tone *= mix(.16 + 1.5 * dim * dim, 1., smear * .6);
  vec3 room = vec3(.40);
  if (dist < 230. && on > 0. && open > 0.) {
    vec3 size = vec3(wide * bay.x, bay.y, 4.5 + 5. * hash(vec2(id, 3.)));
    vec3 p = vec3((grid.x + shift - suite * wide) * bay.x, f.y * bay.y, 0.);
    vec3 ray = vec3(eye.xy, max(eye.z, .05));
    vec3 far = (step(0., ray) * size - p) / (ray + vec3(1e-4));
    float hit = min(far.x, min(far.y, far.z));
    vec3 q = p + ray * hit;
    float deep = q.z / size.z;
    if (hit == far.y) {
      /* Ceiling panels in rows, or the floor. */
      vec2 tile = fract(q.xz / vec2(1.8, 2.4));
      room = ray.y > 0. ? vec3(.42 + 2.6 * step(.30, tile.x) * step(tile.x, .74) * step(.34, tile.y) * step(tile.y, .62)) : vec3(.20, .17, .15);
    } else {
      room = vec3(hit == far.z ? .62 : .40);
      /* Pictures, doors and shelves on the walls. */
      vec2 w = hit == far.z ? q.xy : vec2(q.z, q.y), panel = floor(w / vec2(1.6, bay.y));
      float h = hash(panel + id * 91.);
      vec2 m = fract(w / vec2(1.6, bay.y));
      room *= 1. - .55 * step(.45, h) * step(.16, m.x) * step(m.x, .84) * step(.30 * step(.7, h), m.y) * step(m.y, .62);
      if (shop && fract(id * 7.3) > .45) {
        /* Shelves of goods up to head height, each with a lit edge, and a dim wall above. */
        vec2 shelf = w / vec2(.34, .62), item = floor(shelf);
        float good = hash(item + id * 47.), rack = step(w.y, 2.9), stood = step(fract(shelf.y), .25 + .6 * good) * step(.12, fract(shelf.x));
        vec3 wrap = vec3(hash(item + 2.1), hash(item + 5.7), hash(item + 9.2));
        room = rack * mix(vec3(.09), .12 + .62 * mix(vec3(good * good), wrap, .22 + .4 * fract(id * 31.)), stood);
        room += rack * .55 * step(.92, fract(shelf.y)) + (1. - rack) * vec3(.14);
      }
    }
    room *= 1.15 - .55 * deep;
    /* Desks, plants and people at two depths, dark against the room. */
    for (int k = 0; k < 2; k++) {
      float z = 1.1 + 2.2 * float(k) + id, t = z / ray.z;
      if (t > hit) break;
      vec2 at = (p + ray * t).xy;
      float slot = floor(at.x / 1.15), what = hash(vec2(slot, id * 53. + float(k)));
      float along = abs(fract(at.x / 1.15) - .5), tall = what < .34 ? .78 : what < .55 ? 1.25 - along : what > .90 ? 1.72 - 2.6 * along * along : 0.;
      float reach = what > .90 ? .20 : .46;
      room *= 1. - .78 * step(at.y, tall) * step(along, reach) * (1. - .35 * float(k));
    }
    /* Blinds let down to different heights. */
    float blind = hash(cell * 1.3 + seed * 19.);
    if (!shop && blind > .55 && f.y > 1.75 - blind) room = vec3(.50 + .12 * step(.5, fract(uv.y * 9.)));
  }
  float service = step(.89, storey) * (shop ? 0. : 1.);
  float lights = mix(.58, 1.25, fract(seed * 23.));
  return tone * room * average * open * lights * (1. - service * .87);
}

vec3 facade(int kind, vec3 N, vec3 V, float dist, inout vec3 base, inout float rough, float seed) {
  vec3 up = vec3(0., 1., 0.);
  vec3 side = normalize(cross(up, N) + 1e-4);
  vec3 eye = vec3(-dot(V, side), -dot(V, up), dot(V, N));
  float glassy = 0.;
  vec3 glow;
  if (kind == FX_FACADE_OFFICE) {
    glow = rooms(vUv, vec2(3., 3.8), eye, seed, .46, dist, glassy) * .85;
    base = mix(base * 1.5, vec3(.01), glassy);
  } else if (kind == FX_FACADE_GLASS) {
    glow = rooms(vUv, vec2(1.5, 3.8), eye, seed, .34, dist, glassy) * .70;
  } else if (kind == FX_FACADE_LOFT) {
    glow = rooms(vUv, vec2(2.6, 3.9), eye, seed, .30, dist, glassy) * .80;
    float course = texture(uNoise, vUv * vec2(.9, 3.6)).g;
    base = mix(base * (.7 + .7 * course), vec3(.008), glassy);
  } else if (kind == FX_FACADE_HALL) {
    glow = rooms(vUv, vec2(4., 4.6), eye, seed, .95, dist, glassy) * 1.15;
  } else if (kind == FX_FACADE_DEEP) {
    /* Punched windows in stone, with a sill of shadow under each. */
    glow = suites(vUv, vec2(2.4, 3.9), vec4(.20, .24, .60, .56), eye, seed, .40, dist, false, glassy) * .95;
    float course = texture(uNoise, vUv * vec2(.05, .9)).g, stain = texture(uNoise, vec2(vUv.x * .21 + seed, vUv.y * .016)).r;
    base = mix(base * (.55 + .55 * course) * (.55 + .8 * stain), vec3(.008), glassy);
  } else if (kind == FX_FACADE_CURTAIN) {
    glow = suites(vUv, vec2(1.6, 3.9), vec4(.05, .17, .90, .80), eye, seed, .36, dist, false, glassy) * .85;
    base *= .52 + .55 * glassy;
  } else if (kind == FX_SHOPFRONT) {
    glow = suites(vUv, vec2(4., 5.4), vec4(.02, .09, .96, .72), eye, seed, .80, dist, true, glassy) * 1.35;
    glow += shopBand(vUv, seed);
  } else {
    glow = rooms(vUv, vec2(3., 3.8), eye, seed, .42, dist, glassy) * .95;
  }
  rough = mix(rough, .05, glassy);
  return glow;
}

#if !defined(STATIC) && !defined(CABIN)
/* Drops of mixed size, scattered. xy points from the middle of the drop, z is its cover. */
vec3 beads(vec2 p) {
  vec2 cell = floor(p);
  float size = hash(cell + 9.), r = .06 + .34 * size * size;
  vec2 centre = r + (1. - 2. * r) * vec2(hash(cell), hash(cell + 5.));
  vec2 d = (p - cell - centre) / r;
  float on = step(.34, hash(cell + 3.)) * smoothstep(1., .75, length(d));
  return vec3(d * on, on);
}
#endif

#ifdef CABIN
/* Wide-angle mirror. The roof probe supplies real buildings and overhead
 * lights. Project the lane tape and nearby traffic missing from the probe. */
vec3 rearView() {
  float side = abs(vLocal.x) > .5 ? sign(vLocal.x) : 0.;
  vec2 q = vUv * (1. + .14 * dot(vUv, vUv));
  vec2 look = q * (side == 0. ? vec2(.84, .22) : vec2(.68, .35));
  look += vec2(side * .32 - uRear.z, -.036);
  vec3 ray = normalize(vBasis * vec3(look, -1.));
  vec4 reflected = textureLod(uDistrict, ray, .4);
  vec3 col = reflected.rgb + uFogLow * .045 + skyColor(ray) * smoothstep(.7, 1., reflected.a);
  float h = 1.13 - abs(side) * .21;
  if (look.y < -.005) {
    float back = h / -look.y;
    float across = look.x * back + side;
    float lane = uRear.y + across / 3.7;
    float stripe = 1. - smoothstep(.017, .026 + back * .0006, abs(fract(lane + .5) - .5));
    float dash = 1. - smoothstep(.21, .29, abs(fract((uRear.x - back) / 12.) - .5));
    vec3 road = uFogLow * .24 + uLampColor * (.015 + .025 * uRear.w);
    road += textureLod(uDistrict, reflect(ray, vBasis[1]), 3.).rgb * .29;
    road += stripe * (abs(lane) < .1 ? vec3(.9,.45,.04) : vec3(.52) * dash);
    col = mix(col, road, smoothstep(.005, .038, -look.y));
  }
  for (int i = 5; i >= 0; i--) {
    vec4 car = uBehind[i];
    if (car.w == 0.) continue;
    vec2 p = look * car.y + vec2(side - car.x, h);
    float x = abs(p.x), width = abs(car.z);
    if (x > width + 1.5 || p.y > car.w + 1.) continue;
    float body = 1. - smoothstep(.46, .53, x / width);
    col *= 1. - .83 * body * smoothstep(.04,.19,p.y) * (1. - smoothstep(.76,1.,p.y / car.w));
    vec2 delta = vec2(x - width * .37, p.y - min(1., car.w * .42));
    vec3 lamp = car.z > 0. ? vec3(.72,.88,1.) : vec3(1.,.035,.012);
    float spot = dot(delta, delta * vec2(.54,1.));
    float bloom = .028 + .000004 * sq(car.y);
    col += lamp * (2.8 * exp(-spot / bloom) + .065 / (.08 + spot));
    col += lamp * .23 * exp(-9. * sq(delta.x) - .21 * abs(p.y)) * (1. - smoothstep(-.5,.05,p.y));
  }
  float edge = smoothstep(.36,.54,max(abs(vUv.x),abs(vUv.y)));
  return col * vec3(.80, .92, .98) * (1. - .62 * edge) + vec3(.004, .006, .008);
}

/* The screen layout and digits live on a 1024-unit sheet. Only uniforms change as we drive. */
vec3 digit(float n, vec2 p, vec2 footprint) {
  vec2 origin = vec2((mod(n, 5.) + .5) * 200., 800. + floor(n / 5.) * 192.);
  return textureLod(uCluster, (origin + p) / 1024., log2(max(1., max(footprint.x, footprint.y))) - .45).rgb;
}

vec3 cluster(vec2 p) {
  vec2 footprint = fwidth(p);
  if (uTurn != 0.) {
    vec2 delta = (p - vec2(867., 57.)) * vec2(uTurn, 1.);
    float arrow = abs(delta.x + abs(delta.y) - 16.);
    float edge = max(abs(delta.y) - 32., arrow - 12.);
    if (edge < 5.) return vec3(2.1, 1.09, .18) * (1. - smoothstep(-4., 5., edge));
  }
  float speed = uGauges.x;
  float count = 1. + step(10., speed) + step(100., speed);
  vec2 q = p - vec2(512., 211.);
  float column = q.x / 108. + count * .5;
  if (column >= 0. && column < count && q.y > -146. && q.y < 18.) {
    float place = count - 1. - floor(column);
    float scale = place > 1.5 ? 100. : place > .5 ? 10. : 1.;
    return digit(mod(floor(speed / scale), 10.), vec2((fract(column) - .5) * 108., q.y), footprint);
  }
  vec2 gear = (p - vec2(112., 166.)) * (186. / 130.);
  if (abs(gear.x) < 62. && gear.y > -155. && gear.y < 18.) return digit(uGauges.y, gear, footprint * (186. / 130.));
  vec3 c = textureLod(uCluster, p / 1024., log2(max(1., max(footprint.x, footprint.y))) - .55).rgb;
  if (p.y > 257. && p.x > 50. + (uGauges.z + .5) * (924. / 43.)) {
    c = mix(vec3(.001, .0015, .002), vec3(.0075, .011, .015), smoothstep(.01, .8, max(c.r, max(c.g, c.b))));
  }
  if (p.x >= 774. && p.x < 774. + 188. * abs(uGauges.w) && p.y >= 128. && p.y < 154.)
    c = uGauges.w < 0. ? vec3(1.) : uAccent;
  return c;
}

vec3 radio(vec2 p) {
  vec3 c = texture(uCluster, p / 1024., -.55).rgb;
  float d = length(p - uRadio.xy);
  c = mix(c, vec3(1.), 1. - smoothstep(10., 12., d));
  if (p.x >= 480. && p.x < 960. && p.y > 570. && p.y < 612.) {
    float i = floor((p.x - 480.) / 15.);
    float h = 6. + 34. * abs(sin(uRadio.z * (2.1 + mod(i, 5.) * .4) + i * 1.3) * sin(i * .7 + uRadio.z));
    if (mod(p.x, 15.) < 9. && p.y >= 612. - h) c = i * 12. < uRadio.w * 32. ? vec3(1.) : uAccent;
  }
  return c;
}
#endif

void main() {
#ifdef CABIN
  if (vCabin == 1.) {
    outColor = vec4(rearView(), 0.);
    return;
  }
#endif
  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;

#ifdef GLAZING
  float facingGlass = max(0., dot(N, V));
  float fresnelGlass = .095 + .82 * pow(1. - facingGlass, 5.);
  vec3 image = environment(vWorld, reflect(-V, N), .082);
  vec2 pane = abs(dot(N, vBasis[0])) > .6 ? vLocal.zy : vLocal.xy;
  vec3 drops = beads(pane * 75.);
  // Privacy glass behind the doors.
  float tint = .47 + .27 * smoothstep(1.14, 1.27, vLocal.y) + .33 * smoothstep(.62, .9, vLocal.z);
  float fog = fogAmount(dist);
  float opacity = gl_FrontFacing ? mix(tint, .97, fresnelGlass) : .30;
  vec3 reflected = image * fresnelGlass * (gl_FrontFacing ? 1. : .16);
  reflected += vec3(.004, .007, .009) + image * .085 * drops.z * uStorm;
  outColor = vec4(mix(reflected, skyColor(-V) * opacity, fog), opacity);
  return;
#endif
#ifdef DISTANT
  vec3 shell = vFx == FX_PAINT ? vColor.rgb * vTint.rgb : vColor.rgb;
  outColor = vec4(mix(shell * (.18 + .35 * max(0., N.y)), skyColor(-V), fogAmount(dist)), 0.);
  return;
#endif
  vec3 base = vColor.rgb;
  float rough = vColor.a, metal = vEmit.a;
  vec3 glow = vec3(0.);
  float gloss = 0., retro = 0., lamps = vLight;
  vec3 near = vec3(0.);
  float seed = vTint.y;

  switch (vFx) {
    case FX_PAINT:
#ifndef STATIC
      base *= vTint.rgb;
#endif
#if !defined(STATIC) && !defined(VEHICLE)
      if (uLivery.w > .5) base = livery(base, N);
      // Pigment laid in films: teal head on, through violet, to copper at the edge.
      if (int(vTint.w) == 4) {
        float turn = clamp(dot(N, V), 0., 1.) + .10 * (texture(uNoise, vLocal.zy * .13).r - .5);
        base = mix(mix(vec3(.52, .20, .03), vec3(.30, .03, .42), smoothstep(.16, .48, turn)), vec3(.01, .30, .36), smoothstep(.50, .92, turn));
      }
#endif
      gloss = 1.;
      break;
    case FX_GLOSS: gloss = 1.; break;
#if !defined(STATIC) && !defined(VEHICLE)
    case FX_UPHOLSTERY: {
      vec3 facet = abs(transpose(vBasis) * N);
      vec2 leather = facet.y > .6 ? vLocal.xz : facet.x > .6 ? vLocal.zy : vLocal.xy;
      float pebble = texture(uNoise, leather * 19.).a;
      float weave = sin(leather.x * 740.) * sin(leather.y * 780.) * exp(-dist * 1.1);
      float cut = abs(uLivery.w);
      vec3 trim = cut < .5 ? vec3(.97, .96, 1.1) : cut < 1.5 ? vec3(.55, .97, 1.28) : vec3(1.64, 1.2, .77);
      base *= trim * (.62 + .62 * pebble + .16 * weave);
      rough = cut < .5 ? .64 : cut < 1.5 ? .88 : .42;
#ifdef CABIN
      base *= .85;
#else
      glow = base * .27;
#endif
      break;
    }
#endif
    case FX_TURN_L: glow = vEmit.rgb * vState.y; break;
    case FX_TURN_R: glow = vEmit.rgb * vState.z; break;
#ifdef CABIN
    case FX_STRIP: glow = uStrip * .11; break;
    case FX_SCREEN_CLUSTER: glow = cluster(vec2(vUv.x * 1024., 320. - vUv.y * 320.)) * 1.4; gloss = .25; break;
    case FX_SCREEN_CENTER: glow = radio(vec2(vUv.x * 1024., 640. - vUv.y * 320.)) * .95; gloss = .25; break;
#else
#if !defined(STATIC) && !defined(VEHICLE)
    case FX_TYRE: {
      float angle = atan(vLocal.z, vLocal.y);
      float radius = length(vLocal.yz);
      float groove = smoothstep(.34, .48, abs(fract(angle * 13.37 + abs(vLocal.x) * 5.) - .5));
      float sidewall = 1. - smoothstep(.318, .345, radius);
      float ribs = smoothstep(.55, .96, sin(radius * 1100.)) * sidewall;
      base *= mix(1.65 - groove, 2.2 + .82 * ribs, sidewall);
      rough = .54 + .28 * groove;
      break;
    }
    case FX_ROTOR: {
      float r = length(vLocal.yz), a = atan(vLocal.z, vLocal.y);
      float perforation = length(vec2(fract(a * 5.73 + floor(r * 64.) * .18) - .5, fract(r * 64.) - .5));
      base *= (.81 + .17 * sin(r * 2100.)) * smoothstep(.09, .21, perforation);
      glow = base * .15;
      break;
    }
#endif
    case FX_RETRO: retro = 1.; break;
    case FX_CONCRETE: {
      /* Board marks, panel tone and rain running down the face. */
      vec2 p = vUv + seed * 13.;
      float panel = texture(uNoise, p * vec2(.021, .05)).r;
      float stain = texture(uNoise, vec2(p.x * .23, p.y * .018)).g;
      base *= (.62 + .7 * panel) * (.72 + .5 * stain) * (.9 + .2 * texture(uNoise, p * .6).a);
      rough = mix(rough, .28, smoothstep(.45, .7, stain));
#ifdef STATIC
      if (vLocal.y < 1.3) {
        // Barriers: splashed dirt at the foot, tyre scuffs at hub height and a sealed joint between castings.
        float splash = 1. - smoothstep(.02, .34 + .3 * panel, vLocal.y);
        float scuff = smoothstep(.60, .82, texture(uNoise, vec2(vUv.x * .034 + seed, vLocal.y * 1.7)).b)
                    * smoothstep(.16, .30, vLocal.y) * (1. - smoothstep(.52, .70, vLocal.y));
        float seam = 1. - smoothstep(.012, .012 + 1.4 * fwidth(vLocal.z), abs(mod(vLocal.z, 5.) - 2.5));
        base *= (1. - .55 * splash) * (1. - .62 * scuff) * (1. - .7 * seam);
        rough = mix(rough, .24, .6 * splash);
      }
#endif
      break;
    }
    case FX_HEAD: glow = vEmit.rgb * vState.w; break;
    case FX_TAIL: glow = vEmit.rgb * (1.18 + 1.78 * vState.x) * vState.w; break;
    case FX_BRAKE: glow = vEmit.rgb * (vState.x + .035); break;
    case FX_WEATHERED:
    case FX_STACK: {
      vec2 p = vLocal.zy + vLocal.x * vec2(.92, .13) + seed * 14.;
      float oxide = texture(uNoise, p * vec2(.16, .042)).g;
      float pits = texture(uNoise, p * .42).a;
      float rust = smoothstep(.56, .84, .82 * oxide + .26 * pits);
      base = mix(base * (.72 + .5 * pits), vec3(.205, .066, .024), rust);
      metal *= 1. - .82 * rust;
      rough += .32 * rust;
      if (vFx == FX_STACK) {
        vec3 delta = vLocal - vec3(1., 98., 0.);
        near = vec3(3., .58, .10) * (1. + .17 * sin(uTime * 12. + seed * 70.)) / (1. + dot(delta,delta) * .0013);
      }
      break;
    }
    case FX_FLARE: {
      float turbulence = texture(uNoise, vLocal.xy * .095 - vec2(.08,.17) * uTime + seed).g;
      float core = smoothstep(94., 110., vLocal.y + (turbulence - .55) * 9.);
      glow = mix(vec3(21., 8.3, 1.54), vec3(3.1, .28, .016), core) * (.35 + 1.23 * turbulence) * (.22 + .78 * abs(dot(N, V)));
      break;
    }
    case FX_ON: {
      glow = vEmit.rgb;
#ifdef STATIC
      // Faceted diffusers sit behind a dark metal rim.
      if (vEmit.r > 7.) {
        if (vTint.x == 1. && vEmit.b < 4.) glow = vec3(9.6, 10.6, 11.4);
        float flutes = .74 + .26 * cos(vUv.x * 82.);
        glow *= mix(.27 * flutes, .45, smoothstep(12., 55., dist)) * (.52 + .48 * abs(dot(N,V)));
      }
#endif
      break;
    }
    case FX_BEACON: glow = vEmit.rgb * (.25 + 1.2 * pow(.5 + .5 * sin(uTime * 2.1 + seed * 6.28), 4.)); break;
    case FX_STROBE: glow = vEmit.rgb * step(.92, fract(uTime * 1.9 - vTint.x * .125)); break;
    case FX_STRIP: glow = uStrip * .053; break;
    case FX_SIGN: {
      vec4 rect = uSignRects[int(vTint.x + .5)];
      vec3 face = texture(uSigns, rect.xy + vec2(clamp(vUv.x, .003, .997), clamp(vUv.y, .003, .997)) * rect.zw).rgb;
      if (!gl_FrontFacing) face = vec3(.05);
      glow = face * (.62 + .10 * vLight);
      base = face * .5;
      retro = .5;
      break;
    }
    case FX_PLATE: {
      vec4 rect = uSignRects[PLATE];
      base = texture(uSigns, rect.xy + vUv * rect.zw).rgb * .7;
      glow = base * .20;
      break;
    }
    case FX_SIGNAL: {
      /* Lane-use signal drawn as an LED matrix: 0 green arrow, 1 red X, 2 amber merge arrow. */
      vec2 p = vUv * 2. - 1.;
      float shape;
      vec3 led;
      if (vTint.x < .5) {
        float shaft = step(abs(p.x), .17) * step(-.15, p.y) * step(p.y, .72);
        float headShape = step(-.74, p.y) * step(p.y, .02) * step(abs(p.x), (p.y + .74) * .92);
        shape = max(shaft, headShape);
        led = vec3(.10, 5.6, 1.35);
      } else if (vTint.x < 1.5) {
        shape = step(min(abs(p.x - p.y), abs(p.x + p.y)), .24) * step(max(abs(p.x), abs(p.y)), .74);
        led = vec3(7.6, .16, .10);
      } else {
        float d = p.x + p.y;
        shape = max(step(abs(p.x - p.y), .24) * step(abs(d), .95), step(p.x, -.30) * step(p.y, -.05) * step(-.74, min(p.x, p.y)) * step(p.x + p.y, -.55));
        led = vec3(6.4, 2.7, .12);
      }
      vec2 dots = fract(vUv * 22.) - .5;
      float matrix = mix(smoothstep(.46, .22, length(dots)) * 1.7, 1., smoothstep(12., 60., dist));
      glow = led * shape * matrix * 1.25;
      break;
    }
    case FX_ARROW: {
      /* Chasing chevrons: variant 0 points left, 1 right. */
      float x = (vUv.x * 2. - 1.) * (vTint.x > .5 ? 1. : -1.), y = abs(vUv.y * 2. - 1.);
      float along = (x + 1.) * 1.7 + y * .9;
      float chevron = step(abs(fract(along) - .5), .2) * step(y, .78) * step(floor(along), floor(fract(uTime * .8) * 5.));
      vec2 dots = fract(vUv * vec2(24., 12.)) - .5;
      glow = vec3(8.5, 3.6, .15) * chevron * mix(smoothstep(.45, .2, length(dots)) * 1.6, 1., smoothstep(20., 80., dist));
      break;
    }
    case FX_LED: {
      vec4 rect = uSignRects[int(vTint.x + .5)];
      vec3 face = texture(uSigns, rect.xy + clamp(vUv, .003, .997) * rect.zw).rgb;
      vec2 dots = fract(vUv * vec2(168., 60.)) - .5;
      float matrix = mix(smoothstep(.5, .2, length(dots)) * 1.6, 1., smoothstep(20., 70., dist));
      glow = face * face * 2.4 * matrix * (.92 + .08 * step(.5, fract(vUv.y * 3. - uTime * .7)));
      break;
    }
    case FX_NEON: {
      vec4 rect = uSignRects[int(vTint.x + .5)];
      vec3 face = texture(uSigns, rect.xy + clamp(vUv, .003, .997) * rect.zw).rgb;
      glow = face * (.4 + 3.4 * face) * (.93 + .07 * sin(uTime * 41. + seed * 60.));
      break;
    }
#ifdef STATIC
    case FX_TUBE: {
      glow = tubeLight(vTint.x + seed);
      break;
    }
    case FX_TUNNEL: {
      /* Walls and steel are lit by the four tubes along the ceiling, worked out here because they are so close. */
      vec3 n = normalize(gl_FrontFacing ? vLocalNormal : -vLocalNormal);
      float sum = 0.;
      for (int i = 0; i < 4; i++) {
        vec2 to = vec2(TUBES[i], TUBE_H) - vLocal.xy;
        float r2 = dot(to, to) + .12;
        sum += (max(dot(n.xy, to), 0.) + .30 * abs(n.z) * sqrt(r2)) / r2;
      }
      float fixture = 1. / (1. + sq((vLocal.z + 6.) * .42));
      vec3 localLight = tubeLight(vTint.x + seed) * .2;
      near = localLight * sum * 3.7 * fixture;
      // Grazing bounce under the deck. Cross beams cast narrow bands of shade.
      float bay = abs(mod(vLocal.z, 4.) - 2.);
      float pool = 1. / (1. + sq((abs(vLocal.x - 7.4) - 3.7) * .76));
      near *= .70 + .30 * smoothstep(.22, 1.1, bay);
      near += localLight * fixture * pool * smoothstep(4.6, 6., vLocal.y)
        * (.22 + .88 * smoothstep(.15, 1.35, bay));
      lamps = 0.;
      vec2 p = vec2(vLocal.z + vLocal.x, vLocal.y) + seed * 7.;
      float stain = texture(uNoise, vec2(p.x * .19, p.y * .03)).g, grime = texture(uNoise, p * .35).a;
      float seep = smoothstep(.42, .72, stain + .22 * (grime - .5)) * smoothstep(.25, 4.3, vLocal.y);
      base *= mix(vec3(1.), vec3(.44, .36, .29), seep);
      base *= (.45 + .75 * stain) * (.75 + .4 * grime) * (.55 + .45 * smoothstep(-.2, 1.6, vLocal.y));
      float rib = smoothstep(.12, .28, bay);
      base *= (.56 + .44 * rib) * (1. + .38 * smoothstep(.72, .88, grime) * seep);
      rough = mix(rough, .22, smoothstep(.5, .75, stain));
      break;
    }
#endif
    case FX_FACADE_DEEP: case FX_FACADE_CURTAIN: case FX_SHOPFRONT:
      /* Street lamps only reach the lower storeys of anything this tall. */
      lamps *= exp(-max(vLocal.y - 6., 0.) * .06);
    case FX_FACADE_OFFICE: case FX_FACADE_GLASS: case FX_FACADE_LOFT: case FX_FACADE_TOWER: case FX_FACADE_HALL:
      glow = facade(vFx, N, V, dist, base, rough, seed);
      gloss = .8;
      break;
    case FX_WINDOW_CABIN: {
      float bay = fract(vUv.x / 1.9);
      float people = step(.45, hash(vec2(floor(vUv.x / .62), seed * 9.))) * step(length(vec2(fract(vUv.x / .62) - .5, (vUv.y - .32) * .9)), .30);
      glow = mix(vec3(1.54, 1.24, .84), vec3(.73, 1.25, 1.56), step(.5, seed)) * step(.06, bay) * (1. - .82 * people) * (.75 + .5 * smoothstep(.2, 1., vUv.y));
      gloss = .6;
      break;
    }
#endif
  }

#if !defined(STATIC) && !defined(CABIN)
  if (vFx == FX_HEAD || vFx == FX_TAIL || vFx == FX_BRAKE) {
    // Prismatic return facets over a row of individual emitters.
    vec2 cell = fract(vLocal.xy * vec2(88., 142.)) - .5;
    float optics = .42 + 1.27 * exp(-dot(cell, cell) * 11.) + .19 * cos(46. * vLocal.x);
    glow *= mix(optics, 1., smoothstep(4., 13., dist));
    gloss = .85;
  }
  float soil = 0.;
  if (vFx == FX_PAINT) {
    vec2 skin = vec2(vLocal.z + .78 * vLocal.x, vLocal.y) + vTint.w;
    float spray = texture(uNoise, skin * vec2(.18, .46)).g;
    float grit = texture(uNoise, skin * vec2(.75, .28)).a;
    soil = (1. - smoothstep(.18, .58, vLocal.y + .19 * (spray - .5))) * (.25 + .64 * grit);
#ifdef VEHICLE
    if (vTint.w >= 1.) {
      // Dirt collects under each sheet joint. A shallow pressed rib rolls
      // the moving highlight between the physical uprights of the trailer.
      float panel = (10.68 - vLocal.z) / .44556;
      float sheet = step(1.33,vLocal.y) * step(vLocal.y,3.94) * step(1.27,abs(vLocal.x));
      float joint = abs(fract(panel + .5) - .5);
      float bead = 1. - smoothstep(.042,.09,joint);
      N = normalize(N + vBasis[2] * (.105 * sin(panel * 6.283) * sheet));
      float streak = texture(uNoise, vec2(vLocal.z * .67, vLocal.y * .024)).g;
      base *= 1. - sheet * (.36 * bead + .21 * streak + .15 * (1. - smoothstep(1.35,1.94,vLocal.y)));
      gloss *= .66;
      rough = .38;
    }
    soil *= .65 + .54 * fract(vTint.w);
    float drip = texture(uNoise, skin * vec2(1.3, .031)).g;
    soil += .34 * smoothstep(.51, .89, drip) * fract(vTint.w);
#else
    soil *= .46;
#endif
    base = mix(base, vec3(.084, .074, .062), soil);
    gloss -= .62 * soil;
  }
#endif
  /* Diffuse light: street lamps from above, storm sky, the player's beams. */
  vec3 diffuse = base * (1. - metal * .85);
  float sky = .5 + .5 * N.y;
  vec3 lit = ambient(N.y);
#ifdef STATIC
  lit += uLampColor * lamps * (.34 + .66 * max(N.y, 0.)) + near;
#else
  vec3 lampDir = normalize(vBasis * vec3(vLamp.x, vLamp.y, vLamp.z));
  lit += uLampColor * vLight * (.10 + .90 * max(dot(N, lampDir), 0.));
#endif
#ifdef CABIN
  /* The ambient strip runs along both doors and round the dash. Everything near it takes its colour. */
  float k = min(abs(vLocal.x) / .8, 1.);
  float dash = length(vec2(vLocal.y - .72, vLocal.z + .69 - .05 * k * k - .15 * pow(k, 3.4)));
  float door = length(vec2(vLocal.y - .73, abs(vLocal.x) - .80)) + max(-.47 - vLocal.z, 0.);
  float gap = min(dash, door);
  lit += uStrip * (.17 / (1. + sq(gap / .030)) + .008 / (1. + sq(gap / .22)));
  // Most of the light in here falls through the windscreen, onto whatever faces up and forward.
  float skyward = smoothstep(-.1, .9, dot(N, vBasis[1] * .8 + vBasis[2] * .6));
  if (vCabin == 3.) lit = lit * (1.4 + 2.6 * skyward) + vec3(.22, .25, .28) * smoothstep(.1, .9, dot(N, vBasis[2] * .75 + vBasis[1] * .5));
  else {
    lit *= .55 + 2.1 * skyward * smoothstep(.55, -.75, vLocal.z);
    // The instruments light the top of the dash around them.
    vec3 screen = vLocal - vec3(-.36, .79, -.46);
    lit += vec3(.62, .70, .78) * .0022 / (dot(screen, screen) + .012);
  }
#endif
#ifdef HERO
  // Light falls from above on show, so panels darken as they turn under.
  lit += uShow * (vec3(.86, .92, 1.02) * (.13 + .87 * sq(max(.18 + .82 * N.y, 0.))) + uStrip * .05 * max(dot(N, -uHeadRight), 0.));
#endif
  vec3 color = diffuse * lit;

#ifndef CABIN
  vec3 beam = vWorld - uHeadPos;
  float reach = dot(beam, uHeadDir);
  if (uHeadPower > 0. && reach > .5 && reach < 260.) {
    float head = headlights(dot(beam, cross(uHeadRight, uHeadDir)), reach, dot(beam, uHeadRight));
    vec3 toLamp = -beam / max(length(beam), .01);
    color += diffuse * head * max(dot(N, toLamp), 0.) * 1.5 + base * retro * head * 1.1;
  }
#endif
  /* Everything is soaked, so even matte surfaces carry a thin reflective film on top. */
  float film = max(gloss, .30 * smoothstep(-.1, .7, N.y) + .10);
  float facing = clamp(dot(N, V), .02, 1.);
  vec3 mirror = mix(vec3(.045), base, metal) + .11 * step(.9, gloss);
  mirror += (1. - mirror) * sq(sq(1. - facing)) * (1. - facing);
  vec3 R = reflect(-V, N);
  float coat = mix(rough, .06, gloss * .8);
#ifdef CABIN
  // Interior trim stays close to the probe. Sample the coat
  // directly and reuse the reflection for the folded windscreen pillar.
  vec3 reflected = uFogLow * (.18 + .82 * sky);
  if (vCabin == 2. || gloss > .1 || metal > .2) reflected = textureLod(uDistrict, R, 4. * coat).rgb;
  vec3 seen = reflected * .14;
  if (vCabin == 2.) {
    // The folded seam runs parallel to the windscreen pillar.
    float along = vLocal.y + 1.8 * vLocal.z;
    float edge = abs(vLocal.x) - .60 + .22 * vLocal.z;
    float seam = 1. - smoothstep(.0008, .0022, abs(edge - .014));
    float cloth = texture(uNoise, vec2(edge, along) * 23.).a;
    color += (.004 + .012 * cloth) * (uFogLow * 3. + uLampColor * (.10 + vLight)) + reflected * (.018 + .10 * sq(1. - facing));
    color *= 1. - .7 * seam;
  }
#else
  vec3 skyImage = skyColor(R);
  vec3 seen = mix(uFogLow * .18, skyImage, smoothstep(-.16, .05, R.y));
#ifdef STATIC
  if (vFx == FX_CONCRETE || metal > .4) {
    float edge = sq(1. - facing);
    film += .35 * uStorm * edge;
    seen += uLampColor * lamps * edge * (.22 + .54 * (1. - rough));
  }
#endif
  if (dist < 110. && (gloss > .1 || metal > .2)) {
    seen = mix(environment(vWorld, R, coat, skyImage), seen, smoothstep(68., 110., dist));
  }
#endif
#ifdef HERO
  vec2 pass = vLocal.x < 0. ? uGlint.xy : uGlint.zw;
  if (pass.x < .3) seen += vec3(1.5, 1.6, 1.8) * pass.y * pass.y * exp(-sq((vLocal.z + 2.6 - pass.x * 22.) * 1.5)) * smoothstep(.25, .8, dot(N, vBasis[0]) * sign(vLocal.x)) * 3.;
  if (uShow > 0.) seen += studio(R) * uShow;
#endif
#if !defined(STATIC) && !defined(CABIN)
  if (vFx == FX_PAINT) {
    // A broad tinted metallic layer below a narrow, neutral dielectric coat.
    vec3 flake = dist < 68. ? textureLod(uDistrict, R, 3.65).rgb : seen;
    float coatF = .18 + .80 * sq(sq(1. - facing)) * (1. - facing);
#ifdef HERO
    // Lit signs and windows outrun what the probe stores. The coat gives them back their edge.
    seen *= 1. + 1.5 * smoothstep(.10, .9, max(seen.r, max(seen.g, seen.b)));
    // City glow catches the shoulders and roof from behind and lifts the car off a black road.
    seen += (uFogLow * 1.1 + uLampColor * .10 * min(vLight, 1.)) * sq(1. - facing) * smoothstep(-.25, .55, N.y) * (1. - uShow);
#endif
    float sparkle = texture(uNoise, (vLocal.xy + vLocal.z * vec2(.81, .51)) * 3.9).a;
    color += flake * (base * .68 + .055) * (1. + .65 * (sparkle - .5));
    // Resolve the nearest luminaire below the probe's angular resolution.
    vec3 L = vBasis * (vLamp.xyz - vLocal * vec3(1., 1., -1.));
    float lobe = 1. / (1. + 62. * (1. - dot(R, normalize(L))));
    float power = min(vLight, 1.5) / (1. + .0028 * dot(L, L));
    seen += uLampColor * power * (7. * lobe * lobe + .86 * lobe);
#ifndef VEHICLE
    // The row of lamps down the road draws one line along the body, and each lamp runs down it as it passes.
    vec3 r = R * vBasis;
    float reachAcross = length(r.xy);
    float rowOf = dot(r.xy / max(reachAcross, .001), normalize(vLamp.xy + vec2(0., .001)));
    float run = r.z / max(reachAcross, .06) * length(vLamp.xy) - vLamp.z;
    float bulb = abs(mod(run + 26., 52.) - 26.);
    float row = 1.5 / (1. + 700. * (1. - rowOf)) + .10 / (1. + 40. * (1. - rowOf));
    seen += uLampColor * min(vLight + .25, 1.4) * row * (.34 + 5.2 / (1. + bulb * bulb * .11)) * exp(-abs(run) * .013);
#endif
    if (uFlash > 0.) {
      float wire = abs(dot(R.xz, vec2(uCell.z, -uCell.x)));
      seen += uFlash * vec3(.7,.88,1.3) * (1. + 9. * exp(-wire * 31.)) * smoothstep(.48,.93,dot(R,uCell));
    }
#ifdef HERO
    int finish = int(vTint.w);
    if (finish == 5) {
      // Pearl: white that turns cool, then rose, as the panel rolls away.
      vec3 flop = mix(vec3(.42, .62, 1.), vec3(1., .52, .74), smoothstep(.25, .75, 1. - facing + .25 * N.y));
      color = mix(color, color * flop * 1.25, .55 * smoothstep(.95, .35, facing));
      color += flake * flop * .22;
    } else if (finish == 6) {
      // Candy: clear colour over silver. Deep where the light crosses more of it, burning where it faces you.
      vec3 hue = base / max(.001, max(base.r, max(base.g, base.b)));
      // The silver is under the colour, so its shine comes back tinted. Only the coat's own highlights stay white.
      color = color * mix(hue, vec3(1.), .25 * smoothstep(.1, .9, facing)) + (flake * 1.6 + uShow * .07) * base * (1. + 2.2 * sq(facing));
      coatF -= .09;
    } else if (finish == 1 || finish == 4) {
      // Coarse flakes, each a small mirror that catches one lamp at a time.
      vec2 chip = (abs(N.y) > .6 ? vLocal.xz : vLocal.zy) * 340.;
      float glint = hash(floor(chip)), near2 = 1. - smoothstep(.25, .8, fwidth(chip.x));
      color += (min(seen, 1.) + flake + uLampColor * vLight * .4) * (base + .012) * near2 * 7. * smoothstep(.90, 1., glint) * sq(facing);
      color += flake * base * 1.4;
    } else if (finish == 2) {
      // Matte: the coat scatters, so nothing in it has an edge.
      coatF *= .10;
      color += flake * (.05 + .20 * sq(1. - facing)) + base * uShow * .5;
    } else if (finish == 3) {
      color += seen * base * 1.05;
      color -= diffuse * lit * .7;
    }
#endif
    color += seen * coatF * (1. - .83 * soil);
  } else {
    color += seen * mirror * mix(film, 1., metal);
  }
  color += base * (.095 + .065 * metal);
  if (vFx == FX_PAINT) color += .010 * uLampColor * smoothstep(.04, .64, N.y) * min(1., vLight);
  if (vFx != FX_TYRE && vFx != FX_ROTOR && metal < .6)
    color *= .44 + .56 * smoothstep(.06, .32, vLocal.y);
#else
  color += seen * mirror * mix(film, 1., metal);
#endif
#if !defined(STATIC) && !defined(CABIN)
  /* Beads of water stand on the bodywork, each with a bright side towards the lamps. */
  if (gloss > .9 && dist < 9.) {
    vec2 skin = abs(N.y) > .6 ? vLocal.xz : abs(N.x) > .6 ? vLocal.zy : vLocal.xy;
    vec3 water = beads(skin * 47.) + beads(skin * 118. + 7.3) * .7;
    float fine = (1. - smoothstep(.10, .40, fwidth(skin.x) * 118.)) * (1. - dist / 9.) * smoothstep(-.3, .4, N.y);
    color = mix(color, color * .72, water.z * fine);
    color += (seen * .30 + uLampColor * vLight * .05) * smoothstep(.15, .9, dot(water.xy, vec2(.55, -.83))) * fine;
  }
#endif
#ifdef VEHICLE
  if (vFx == FX_HEAD || vFx == FX_TAIL || vFx == FX_BRAKE || vFx == FX_ON) glow *= mix(.46,.85,smoothstep(14.,105.,dist));
  if (vFx == FX_TYRE) color += vec3(.006, .0065, .007) * smoothstep(.04,.39,vLocal.y);
#endif
  color += glow;
#ifdef CABIN
  outColor = vec4(color, 0.);
#else
  float haze = fogAmount(dist);
#ifdef STATIC
  haze = max(haze * (1. - vTint.z), smoothstep(5200., 7400., dist));
  if (vWorld.y > 70.) haze = max(haze, cloudBase(vWorld.y, vWorld.xz) * smoothstep(60., 260., dist));
#endif
  if (haze > .012) color = mix(color, skyColor(-V), haze);
  outColor = vec4(color, 0.);
#endif
}
