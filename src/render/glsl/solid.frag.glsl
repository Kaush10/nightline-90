#include common

#include reflection
#include headlight
uniform sampler2D uSigns;
uniform vec4 uSignRects[SIGNS];
#ifdef CABIN
#include digits
uniform vec4 uDash[4];
#define uRear uDash[0]
#define uRadio uDash[1]
#define uNeedles uDash[2].xy
#define uTurn uDash[2].z
#define uDivider uDash[2].w
#define uEdges uDash[3].xyz // of the road, left and right of the car, and how it bends
#define uSplit uDash[3].w
uniform vec3 uAccent;
uniform vec4 uBehind[12]; // two to a car: across, nearest and furthest end, width, then height, lamps, signals, beacon
uniform vec3 uNeedle;
uniform vec3 uSpeedAt; // middle, baseline and size of each live reading on the sheet
uniform vec3 uGearAt;
uniform vec3 uTurnAt;
uniform vec2 uBars; // top and bottom of the rev bars
uniform vec2 uBand; // left and foot of the spectrum
uniform vec3 uDials;
uniform float uRed; // where the red begins, 0 to 1
#endif
#ifdef STATIC
const float TUBES[4] = float[4](TUBE_LIST);
#endif
#if !defined(STATIC) && !defined(VEHICLE)
uniform vec4 uHero[7];
#define uGlint uHero[1]
#define uLivery uHero[4]
#define uTrim uHero[5].xyz
#define uShow uHero[5].w
#define uStitch uHero[6].xyz
#define uHeat uHero[6].w
// How squarely the car is under that lamp, and how much the light swings from lamp to lamp
uniform vec4 uLamp[2];
#define uPass uLamp[1].x
#ifdef CABIN
#define uHeader uLamp[1].zw // top edge of the windshield: up and back
#else
#define uGap uLamp[1].z
#endif
#endif
#if !defined(STATIC) && !defined(VEHICLE) && !defined(CABIN)
#define HERO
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
  } else if (uLivery.w > 2.5) {
    /* A wedge that starts at the front wheel and climbs to the tail lamps, with a hairline of the body colour let into it. */
    float line = p.y - .30 - .125 * (p.z + 2.1), aa = fwidth(line);
    second = (1. - smoothstep(-aa, aa, line)) * (1. - pulse(line + .055, .018, aa)) * smoothstep(.3, .45, side);
    dark = (1. - smoothstep(-aa, aa, p.y - .27)) * smoothstep(.3, .45, side);
    second *= 1. - dark;
  } else {
    /* Twin stripes from nose to tail, over a dark sill with a pinstripe. */
    float x = abs(p.x), aa = max(fwidth(x), 1e-4), y = max(fwidth(p.y), 1e-4);
    second = (pulse(x - .185, .10, aa) + pulse(x - .325, .012, aa)) * (1. - smoothstep(.5, .7, side));
    dark = 1. - smoothstep(-y, y, p.y - .40);
    second = max(second * (1. - dark), pulse(p.y - .43, .010, y) * smoothstep(.5, .7, side));
  }
  return mix(mix(base, vec3(.010, .011, .013), dark), uLivery.rgb, clamp(second, 0., 1.));
}
#endif

#ifdef HERO
/* Two long lamps hung over the car and a card along either side, for the showroom. */
vec3 studio(vec3 R) {
  vec3 up = cross(uHeadRight, uHeadDir), at = vWorld - uHeadPos;
  vec3 r = vec3(dot(R, uHeadRight), dot(R, up), dot(R, uHeadDir)), p = vec3(dot(at, uHeadRight), dot(at, up), dot(at, uHeadDir) + 2.15);
  vec2 q = p.xz + r.xz * (3.2 - p.y) / max(r.y, .02);
  float tubes = (1. - smoothstep(.30, .46, abs(abs(q.x) - 1.55))) * (1. - smoothstep(3.6, 4.6, abs(q.y))) * step(.02, r.y);
  vec2 k = vec2(p.y, p.z) + r.yz * (4.2 - abs(p.x)) / max(abs(r.x), .02);
  float card = (1. - smoothstep(.10, .20, abs(k.x - 1.05))) * (1. - smoothstep(1.2, 4.4, abs(k.y))) * step(.02, abs(r.x));
  // The far edge of the floor. Any narrower and it breaks up from one facet of the bodywork to the next.
  float skyline = .45 * exp(-abs(r.y - .16) * 7.);
  // The near card takes a hint of the accent, at the brightness of the other one.
  vec3 cool = vec3(.56, .72, .95), accent = uStrip / max(uStrip.r, max(uStrip.g, uStrip.b));
  return vec3(1.02, 1.05, 1.12) * tubes * 3.4 + (r.x < 0. ? mix(cool, accent, .3) : cool) * card + vec3(.62, .60, .66) * skyline;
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

#ifdef STATIC
/* What a model's own lamps throw on it, in its own frame. `n` runs right, up and forward, like vLocalNormal. Lamps let into it add to `glow`. */
vec3 ownLight(int model, vec3 n, inout vec3 glow) {
  vec3 p = vLocal, light = vec3(0.);
  float h = max(p.y, 0.);
  switch (model) {
    case LIT_TERMINAL:
      // Uplights at the foot of each arch, twelve bays of 13.3 m, and a cool wash along the crown.
      light = vec3(2.6, 1.75, .92) * exp(-h * .085) * (.35 + .65 * abs(n.x)) * (.45 + .55 * sq(cos(p.z * .2356)))
           + vec3(.9, 1.25, 1.6) * smoothstep(14., 20., h) * (.25 + .75 * max(n.y, 0.));
      break;
    case LIT_TOWER:
      // Floods on the roof of the base climb the shaft, and the cab spills down its neck.
      light = vec3(2.5, 3.2, 3.85) * smoothstep(9., 13., h) * exp(-max(h - 10., 0.) * .035) * (1. - smoothstep(56., 58., h))
             * (.30 + .70 * max(dot(n.xz, normalize(p.xz * vec2(1., -1.) + .01)), 0.))
           + vec3(4., 2.4, 1.1) * exp(-abs(h - 58.) * .22);
      break;
    case LIT_HANGAR:
      // Four floods under the eave wash the doors and the frames beside them.
      light = vec3(3.2, 3.4, 3.5) * smoothstep(27., 31., -p.x) * exp(-abs(17.5 - h) * .13) * (.5 + .5 * max(-n.x, 0.));
      break;
    case LIT_JET:
      // Logo lamps on the tailplane light the fin, and the wet field throws the landing lights back at the belly.
      light = vec3(8.3, 8.6, 9.3) * smoothstep(8.6, 9.6, h) * step(16., p.z) / (1. + .02 * sq(h - 9.)) + vec3(.8, .9, 1.) * max(-n.y, 0.);
      break;
    case LIT_TRAIN:
      // Light from the windows on the sill under them and round the shoulder of the roof.
      light = vec3(1.54, 1.24, .84) * (.9 * exp(-sq((h - 1.55) * 1.3)) + .3 * smoothstep(2.9, 3.4, h));
      break;
    case LIT_FLYOVER:
      // What the wet lanes far below throw back up at the hull and the piers, in pools.
      light = SODIUM * .26 * (.35 + 1.3 * smoothstep(.35, .65, textureLod(uNoise, vWorld.xz * .009, 2.).r)) * smoothstep(-.6, .9, -n.y) * step(p.y, -.02);
      break;
    case LIT_DECO: {
      // Floods on every setback climb the limestone above it, and the lantern lights the last one.
      float up = h - (h > 168. ? 168. : h > 142. ? 142. : h > 104. ? 104. : h > 58. ? 58. : -99.);
      light = vec3(2.5, 1.75, .95) * exp(-up * .085) * (1. - max(n.y, 0.));
      break;
    }
    case LIT_CORN: {
      float turn = atan(p.z, p.x - 20.);
      // Under each turn of the parking ramp a ring of lamps lights the deck, the columns and the core.
      float rise = fract((h - .47746 * turn) / 3.);
      vec3 ramp = vec3(2.1, 1.42, .72) * (.3 + .7 * sq(cos(turn * 6.))) * smoothstep(.15, .95, rise) * (1. - .86 * smoothstep(16.6, 16.7, length(p.xz - vec2(20., 0.))));
      // Further up, a balcony in three is lit from the room behind it.
      float room = step(.64, hash(vec2(floor(turn * 2.5465), floor((h - 59.6) / 2.9)) + 3.));
      light = h < 54. ? ramp : vec3(1.5, 1., .55) * room * (.25 + .75 * max(-n.y, 0.));
      break;
    }
    case LIT_OVERPASS: {
      // Wall packs on the pier caps rake the soffit and the piers. The lamps along the trench only reach the parapets.
      vec3 to = vec3((p.x < -9.5 ? -16. : -3.) - p.x, 4.6 - p.y, 5. - abs(p.z));
      float r2 = dot(to, to), outward = n.z * -sign(p.z);
      light = SODIUM * ((1. - smoothstep(6.8, 7.9, h)) * 1.6 / (1. + r2 * .045) * (.30 + .70 * max(dot(vec3(n.xy, outward), to), 0.) * inversesqrt(r2 + .5))
                     + .16 * smoothstep(6.5, 6.9, abs(p.z)) * smoothstep(5.6, 7.4, h) * (.35 + .65 * exp(-abs(p.x - 19.7) * .10)));
      break;
    }
    case LIT_TOLL: {
      // The strips wash the ribs they run round, brightest on the side they are let into, and fade down the hangers.
      // The ribs follow cos(t)^.62 and sin(t)^.72. Undo both powers to recover the unit circle.
      float arch = sqrt(pow(abs(p.x) / 16.35, 2. / .62) + pow(max(h - .9, 0.) / 9.2, 2. / .72));
      light = vec3(.16, 1.9, 2.4) * exp(-9. * abs(arch - 1.)) * (.3 + .7 * max(n.z * -sign(p.z), 0.));
      // An illuminator over every lane catches the frame, the antennas and the catwalk.
      float lane = mod(p.x + 13.88, 3.7) - 1.85;
      light += vec3(1.9, 2.1, 2.4) * exp(-1.5 * abs(h - 6.45)) / (1. + 1.3 * lane * lane) * step(abs(p.x), 15.6);
      break;
    }
    case LIT_OASIS: {
      // Fold the bridge down its length, so both sides of it are one.
      float across = abs(p.z), outward = n.z * -sign(p.z);
      vec3 warm = vec3(1.5, .96, .46);
      if (h < 8.03) {
        // Four lamps on the heads of the middle piers, the strip along the lip of the keel, and the glass of the stair towers.
        vec3 to = vec3(clamp(p.x, -9., -3.) - p.x, 6.1 - h, 5.2 - across);
        float r2 = dot(to, to), lip = length(vec2(h - 7.9, across - 9.7));
        light = vec3(1.7, 1.55, 1.25) / (1. + r2 * .10) * (.3 + .7 * max(dot(vec3(n.xy, outward), to), 0.) * inversesqrt(r2 + .5));
        light += warm * 1.1 * exp(-.75 * lip);
        light += warm * .5 * exp(-.2 * max(34.6 - abs(p.x + 6.), 0.)) * (.35 + .65 * max(n.x * sign(p.x + 6.), 0.));
        if (n.y < -.9 && h > 6.) {
          // Two rows of slots across the soffit, a lamp over each lane. Far off they are finer than a pixel.
          float gap = abs(across - OASIS_SLOT), lane = abs(mod(p.x, 3.7) - 1.85), far = dot(uCam - vWorld, uCam - vWorld);
          float aa = far * uPixel / max(abs(uCam.y - vWorld.y), .2);
          glow += vec3(7.2, 6.4, 5.) * (1. - smoothstep(max(.08 - aa, 0.), .08 + aa, gap)) * min(1., .16 / aa) * (1. - smoothstep(1.3, 1.36, lane));
          light += vec3(1.15, 1., .76) / (1. + 3.2 * gap * gap) * (1. - .55 * smoothstep(1.1, 1.85, lane));
        }
      } else if (h < 13.7) {
        // Downlights under the eave, one to every other bay, rake the truss, and the dining hall lights the eave from below.
        float bay = mod(p.x + 1., 10.) - 5.;
        light = vec3(2.3, 2.1, 1.7) * exp(-.6 * max(12.9 - h, 0.) - .2 * bay * bay) + warm * .45 * max(-n.y, 0.);
      }
      break;
    }
    case LIT_WATER: {
      // Four floods in the grass, aimed up at the bowl. Fold the tower into one quarter of it.
      vec3 to = vec3(5.8 - abs(p.x), .9 - h, 5.8 - abs(p.z)), face = vec3(n.x * sign(p.x), n.y, -n.z * sign(p.z));
      float r2 = dot(to, to), k = inversesqrt(r2 + .5), beam = max(dot(to, vec3(.22, -.951, .22)) * k, 0.);
      light = vec3(1.9, 2.15, 2.5) * beam * beam * max(dot(face, to) * k, 0.) / (1. + r2 * .0022);
      break;
    }
    // A barrel with a flare burning at its foot, and one in a taper, whose lamp takes its turn in the wave.
    case LIT_FLARE:
      light = vec3(2.8, .34, .08) * (.85 + .15 * sin(uTime * 23. + vTint.y * 40.)) * exp(-2.6 * h);
      break;
    case LIT_TAPER: {
      float beat = fract(uTime * WORKS_WAVE + 1. - vTint.y), lit = pow(max(1. - beat / WORKS_BLINK, 0.), 1.5);
      glow *= .16 + 1.6 * lit;
      light = vec3(2.4, .94, .06) * lit * exp(-2.2 * max(1.05 - h, 0.));
      break;
    }
    case LIT_FOOTBRIDGE: {
      // The strip under each handrail, which follows the camber of the deck.
      float rail = 7.7 - .55 * sq((2. * p.x + 15.) / 65.);
      light = vec3(2., 1.45, .92) * exp(-1.3 * length(vec2(h - rail, abs(p.z) - 1.64)));
      break;
    }
  }
  return light;
}
#endif

#ifdef STATIC
/* The dining hall of the Oasis, one room from end to end. From the road it is the boards over the counters at the back, then more and
 * more of the ceiling, behind whoever sits at the glass. `uv` is metres along it and up from its floor. */
vec3 dining(vec2 uv, vec3 eye, float dist) {
  vec3 ray = vec3(eye.xy, max(eye.z, .05));
  // The glass measures 4.835 m along its slope (4.75 m up and .9 m out).
  float roof = (4.835 - uv.y) / max(ray.y, .001), back = 7. / ray.z, ground = uv.y / max(-ray.y, .001), hit = min(roof, min(back, ground));
  vec3 q = vec3(uv, 0.) + ray * hit, room = vec3(.34, .20, .10);
  float close = 1. - smoothstep(90., 220., dist);
  if (hit == roof) {
    // Timber slats, and a long lamp over every row of tables.
    float lamp = step(abs(mod(q.z, 2.3) - 1.15), .16) * step(abs(mod(q.x, 2.5) - 1.25), .95);
    room = vec3(.36, .19, .085) * (1. - .4 * close * step(.6, fract(q.x * 3.))) * (1.25 - .12 * q.z) + vec3(3., 2.2, 1.35) * lamp;
  } else if (hit == back) {
    // A counter to every seven metres, each with a board of its own colour above it.
    float shop = floor(q.x / 7.), at = fract(q.x / 7.), hue = hash(vec2(shop, 4.));
    vec3 tint = hue > .7 ? vec3(1.9, .30, .22) : hue > .45 ? vec3(.24, 1.25, 1.45) : hue > .2 ? vec3(1.9, 1.15, .30) : vec3(1.7, .34, 1.05);
    float board = step(.08, at) * step(at, .92) * step(2.5, q.y) * step(q.y, 3.6);
    // Four panels to a board: a lit picture over lines of type.
    float menu = step(.05, fract((at - .08) * 4.762)) * (q.y > 3.05 ? 1. : .35 + .5 * step(.5, fract(q.y * 9.)));
    room = mix(vec3(.44, .26, .12) * (.45 + .55 * smoothstep(0., 2.4, q.y)), tint * mix(.7, menu, close), board);
  }
  // Tables, diners and people on their feet, dark against the light.
  for (int k = 0; k < 2; k++) {
    float z = 1.1 + 2.6 * float(k), t = z / ray.z;
    if (t > hit) break;
    vec2 at = uv + ray.xy * t;
    float slot = floor(at.x / .9), who = hash(vec2(slot, float(k) + 7.)), stands = step(.86, who);
    vec2 p = vec2((fract(at.x / .9) - .5) * .9 + .16 * fract(who * 31.) - .08, at.y - 1.24 - .42 * stands - .1 * fract(who * 17.));
    float head = length(p * vec2(1.2, .95)) - .11, body = length(vec2(p.x, max(abs(p.y + .68) - .36, 0.))) - .21;
    float someone = step(.42, who) * step(min(head, body), 0.), table = step(at.y, .76) * step(.2, who);
    room *= 1. - max(someone, table) * (.86 - .3 * float(k));
  }
  return room;
}
#endif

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
    bool oasis = vTint.x == float(LIT_OASIS);
    glow = rooms(vUv + vec2(0., oasis ? 1.2 : 0.), vec2(4., 4.6), eye, seed, oasis ? 1.6 : .95, dist, glassy) * 1.15;
#ifdef STATIC
    if (oasis) {
      // Open all night. The stair towers light every landing, and the long leaning windows look into the dining hall.
      glow = glow.g * vec3(.87, .56, .29);
      if (vUv.y > 8. && vUv.y < 13. && abs(abs(vLocal.z) - 9.45) < .6 && abs(vLocalNormal.z) > .5) {
        glow = dining(vUv - vec2(0., 8.05), eye, dist);
        glassy = 1.;
        base = vec3(.008);
      }
    }
#endif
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

#ifndef STATIC
/* A place on the surface under it, laid flat. It goes by how the panel faces on the car: read edge on, all its grain smears into lines. */
vec2 flatten(vec3 N) {
  vec3 facet = abs(N * vBasis);
  return facet.y > .6 ? vLocal.xz : facet.x > .6 ? vLocal.zy : vLocal.xy;
}
#endif

#if !defined(STATIC) && !defined(CABIN)
/* Drops of mixed size, scattered. xy points from the middle of the drop, z is its cover. */
vec3 beads(vec2 p) {
  vec2 cell = floor(p);
  float size = hash(cell + 9.), r = .06 + .34 * size * size;
  vec2 centre = r + (1. - 2. * r) * vec2(hash(cell), hash(cell + 5.));
  vec2 d = (p - cell - centre) / r;
  float on = step(.34, hash(cell + 3.)) * (1. - smoothstep(.75, 1., length(d)));
  return vec3(d * on, on);
}
#endif

#ifdef CABIN
/* A soft glow for a lamp seen `d` metres off centre. `far` is how far away it is, and `edge` fades it out before the car's own patch of the mirror ends. */
float glare(vec2 d, float far, float edge) {
  float spot = dot(d, d * vec2(.6, 1.));
  return 2.6 * exp(-spot / (.011 + .000011 * far * far)) + edge * .024 / (.05 + spot);
}

// First positive intersection of slope * back - .5 * curvature * back² with an edge.
float wallHit(float edge, float slope) {
  float disc = slope * slope - 2. * uEdges.z * edge;
  if (disc < 0.) return 10000.;
  float speed = sign(edge) * slope + sqrt(disc);
  return speed > 0. ? 2. * abs(edge) / speed : 10000.;
}

bool divided(float back) {
  return uSplit > 0. ? back < uSplit : back > -uSplit;
}

/* Wide-angle mirror. The roof probe supplies real buildings and overhead
 * lights. Project the road and the traffic on it, which the probe leaves out. */
vec3 rearView() {
  float side = abs(vLocal.x) > .5 ? sign(vLocal.x) : 0.;
  // The left lens is a mirrored copy of the right one, with U still increasing outwards.
  vec2 uv = vUv;
  if (side < 0.) uv.x = -uv.x;
  vec2 q = uv * (1. + .14 * dot(uv, uv));
  vec2 look = q * (side == 0. ? vec2(.84, .22) : vec2(.68, .35));
  look += vec2(side * .32 - uRear.z, -.036);
  vec3 ray = normalize(vBasis * vec3(look, -1.));
  vec4 image = textureLod(uDistrict, ray, .4);
  // The probe lights every surface a little, so none is lost. In here only what shines should show, and as much sky as the probe itself faded into.
  vec3 col = image.rgb * image.rgb / (image.rgb + .07) + skyColor(ray) * .55 * probeFade(image.a * 200.);
  vec3 dim = uFogLow * .16 + uLampColor * (.012 + .034 * min(vLight, 1.5) + .05 * uRear.w);
  float h = 1.13 - abs(side) * .21;
  // The wall along the edge of the road, whichever side of it this is.
  float slant = look.x < 0. ? min(look.x, -.0001) : max(look.x, .0001);
  float wall = min(wallHit(uEdges.x - side, look.x), wallHit(uEdges.y - side, look.x));
  float divider = abs(uDivider) - uRear.y * 3.7;
  if (uDivider != 0.) {
    float split = wallHit(divider - side, look.x);
    if (divided(split)) wall = min(wall, split);
  }
  float top = h + look.y * wall;
  col = mix(col, dim * (.8 + .5 * smoothstep(.70, .80, top)), smoothstep(.02, .05, top) * (1. - smoothstep(.82, .86, top)) * step(.01, wall) * exp(-wall * .012));
  if (look.y < -.005) {
    float back = h / -look.y;
    float across = look.x * back + side - .5 * uEdges.z * back * back;
    float lane = uRear.y + across / 3.7;
    float line = 1. - smoothstep(.017, .026 + back * .0006, abs(fract(lane + .5) - .5));
    float dash = 1. - smoothstep(.21, .29, abs(fract((uRear.x - back) / 12.) - .5));
    vec2 edges = uEdges.xy;
    if (uDivider != 0. && divided(back)) {
      if (uDivider < 0.) edges.x = divider;
      else edges.y = divider;
    }
    float inside = step(edges.x + .6, across) * step(across, edges.y - .6);
    vec3 road = dim * .8 + textureLod(uDistrict, reflect(ray, vBasis[1]), 3.).rgb * .24;
    road += line * inside * (abs(lane) < .1 ? vec3(.9,.45,.04) : vec3(.52) * (across > edges.y - 3.6 ? 1. : dash));
    if (back < wall && across > edges.x && across < edges.y) col = mix(col, road, smoothstep(.005, .030, -look.y));
  }
  for (int i = 5; i >= 0; i--) {
    vec4 car = uBehind[2 * i], how = uBehind[2 * i + 1];
    if (car.w == 0. || (top < .86 && car.y > wall)) continue;
    float middle = car.x - side, near = max(.6, car.y), half_ = car.w * .5, tall = how.x, blur = .0024 * near;
    bool heavy = tall > 2.2;
    // Down the flank on our side of it, where one shows.
    if (abs(middle) > half_) for (int k = heavy ? 1 : 0; k < 2; k++) {
      // On a car the doors come first, then the windows, leaning in from the doors to the roof as the windscreen does.
      bool windows = !heavy && k == 1;
      float lean = windows ? .27 * smoothstep(.56, 1., (h + look.y * (middle - sign(middle) * half_ * .86) / slant) / tall) : 0.;
      float gone = (middle - sign(middle) * half_ * (1. - lean)) / slant, up = h + look.y * gone;
      // Each starts a little under the end that faces us, and the doors go up behind the glass, so nothing shows between them.
      if (gone < near - .5 || gone > car.z - (windows ? .7 : 0.) || (top < .86 && gone > wall)) continue;
      float low = windows ? .56 * tall : .16, high = heavy || windows ? tall : .66 * tall;
      vec3 skin = dim * (windows ? .4 : 1.1);
      if (heavy) {
        // Sheets between posts over a dark undercarriage, with a row of amber lamps along the seam.
        float along = car.z - gone, load = smoothstep(1.06, 1.14, up), post = abs(fract(along * .82) - .5);
        skin = dim * mix(.35, 1.25 + .5 * up / tall - .35 * smoothstep(.40, .46, post) * exp(-gone * .05), load);
        skin += vec3(1., .42, .04) * .8 * exp(-(sq(up - 1.1) * 260. + sq((fract(along / 3.2) - .5) * 3.2) * 60.));
      }
      col = mix(col, skin, smoothstep(low, low + .1, up) * (1. - smoothstep(high - .05, high, up)));
    }
    if (car.y <= 0.) continue; // The nose has passed us. Only its flank can still show.
    vec2 p = look * near + vec2(-middle, h);
    float x = abs(p.x), over = p.y / tall;
    if (x > half_ + 1.5 || p.y > tall + 1.) continue;
    // The end facing us: a cabin over a body, or a cab as wide as its load.
    float wide = heavy ? half_ : half_ * (1. - .27 * smoothstep(.56, 1., over));
    float body = (1. - smoothstep(-1., 1., (x - wide) / blur)) * smoothstep(.12, .24, p.y) * (1. - smoothstep(-1., 0., (p.y - tall) / (blur + .03 * tall)));
    float screen = (1. - smoothstep(.84, .88, x / wide)) * smoothstep(heavy ? .40 : .58, heavy ? .42 : .62, over) * (1. - smoothstep(heavy ? .66 : .90, heavy ? .68 : .94, over));
    col = mix(col, dim * (heavy ? 1.5 : .9) * (1. - .7 * screen), body);
    float edge = (1. - smoothstep(half_ + .3, half_ + 1.5, x)) * (1. - smoothstep(tall, tall + 1., p.y));
    vec2 lamp = vec2(x - half_ * .74, p.y - min(1., tall * .42));
    vec3 hue = how.y > 0. ? vec3(.72, .88, 1.) * how.y : vec3(1., .035, .012) * -how.y;
    col += hue * glare(lamp, near, edge);
    // Its lamps run down the wet road towards us.
    col += hue * .23 * exp(-9. * sq(lamp.x) - .21 * abs(p.y)) * (1. - smoothstep(-.5, .05, p.y)) * edge;
    float blink = how.z == 2. ? 1. : how.z == 0. ? 0. : step(0., p.x * how.z);
    if (blink > 0.) col += vec3(1., .40, .03) * .9 * glare(vec2(x - half_ * .97, lamp.y), near, edge);
    // Five small lamps along the brow of a truck.
    if (heavy) col += (how.y > 0. ? vec3(1., .42, .04) : vec3(1., .04, .015)) * .7 * exp(-(sq(p.y - tall + .1) + sq(x < .15 ? x : x < .8 ? x - .3 : x - half_ + .12)) / (.004 + .000006 * near * near));
    if (how.w > 0.) {
      col += vec3(1., .03, .02) * 1.8 * max(how.w - 2., 0.) * glare(vec2(p.x + .33, p.y - tall) * vec2(.7, 1.), near, edge);
      col += vec3(.03, .14, 1.) * 1.8 * max(2. - how.w, 0.) * glare(vec2(p.x - .33, p.y - tall) * vec2(.7, 1.), near, edge);
    }
  }
  if (side == 0.) {
    // Through the back window: the lining above it, a pillar at either end, and the shelf.
    vec2 frame = abs(uv - vec2(0., .015)) - vec2(.482 - .05 * (uv.y + .5), .42);
    float rim = length(max(frame + .06, 0.)) + min(max(frame.x, frame.y) + .06, 0.) - .06;
    col = mix(col, dim * .22, .92 * smoothstep(-.012, .014, rim));
  } else {
    // The car's own flank down the near side.
    float flank = uv.x * side + .425 + .05 * uv.y;
    col = mix(col, vTint.rgb * dim * (2. + 2. * smoothstep(-.05, .0, flank)), 1. - smoothstep(-.004, .010, flank));
  }
  float edge = smoothstep(.40, .54, max(abs(uv.x), abs(uv.y)));
  return col * mix(vec3(.80, .90, .96), vec3(.92, .90, .86), uRear.w) * (1. - .5 * edge) + vec3(.003, .004, .005);
}

/* A tapered needle on a dark hub. `t` runs from the first mark to the last, three quarters of the way round. */
void needle(vec2 p, vec2 centre, float r, float t, float aa, inout vec3 c) {
  vec2 d = p - centre;
  float a = 2.356 + 4.712 * t, k = r / 150.;
  if (dot(d, d) > r * r) return;
  vec2 way = vec2(cos(a), sin(a));
  float along = dot(d, way), across = abs(d.x * way.y - d.y * way.x);
  float half_ = mix(5.2, 1.7, clamp(along / (125. * k), 0., 1.)) * k;
  c *= 1. - .6 * (1. - smoothstep(half_, half_ + 9. * k, across)) * step(0., along) * step(along, 125. * k);
  float blade = (1. - smoothstep(half_ - aa * .4, half_ + aa * .4, across)) * smoothstep(-34. * k, -32. * k, along) * (1. - smoothstep(122. * k, 126. * k, along));
  c = mix(c, uNeedle * 1.7, blade);
  float hub = length(d) / k;
  c = mix(c, mix(vec3(.05), vec3(.012), smoothstep(13., 20., hub)), 1. - smoothstep(20., 22., hub));
}

vec3 cluster(vec2 p) {
  vec2 footprint = fwidth(p);
  if (uTurn != 0.) {
    vec2 delta = (p - uTurnAt.xy) / uTurnAt.z * vec2(uTurn, 1.);
    float arrow = abs(delta.x + abs(delta.y) - 16.);
    float edge = max(abs(delta.y) - 32., arrow - 12.);
    if (edge < 5.) return vec3(2.1, 1.09, .18) * (1. - smoothstep(-4., 5., edge));
  }
  if (uSpeedAt.z > 0.) {
    vec4 speed = number(uGauges.x, (p - uSpeedAt.xy) / uSpeedAt.z, footprint / uSpeedAt.z);
    if (speed.a > 0. && max(speed.r, max(speed.g, speed.b)) > .02) return speed.rgb;
  }
  vec2 gear = (p - uGearAt.xy) / max(uGearAt.z, .01);
  if (uGearAt.z > 0. && abs(gear.x) < 62. && gear.y > -155. && gear.y < 18.) {
    vec3 lit = digit(uGauges.y, gear, footprint / uGearAt.z);
    if (max(lit.r, max(lit.g, lit.b)) > .02) return lit;
  }
  vec3 c = textureLod(uCluster, p / 1024., log2(max(1., max(footprint.x, footprint.y))) - .55).rgb;
  if (p.y > uBars.x && p.y < uBars.y && p.x > 50. + (uGauges.z + .5) * (924. / 43.))
    c = mix(vec3(.001, .0015, .002), vec3(.0075, .011, .015), smoothstep(.01, .8, max(c.r, max(c.g, c.b))));
  if (uGearAt.z == 0.) {
    float revs = uNeedles.y, aa = footprint.x + footprint.y;
    needle(p, vec2(170., 160.), 150., clamp(uNeedles.x, 0., 1.02), aa, c);
    needle(p, vec2(500., 160.), 150., revs, aa, c);
    needle(p, vec2(740., 84.), 70., abs(uGauges.w), aa, c);
    needle(p, vec2(900., 84.), 70., .52, aa, c);
    needle(p, vec2(740., 236.), 70., .24 + .5 * revs, aa, c);
    needle(p, vec2(900., 236.), 70., .60 + .05 * revs, aa, c);
  } else if (uSpeedAt.z == 1. && p.x >= 706. && p.x < 706. + 188. * abs(uGauges.w) && p.y >= 200. && p.y < 224.)
    // Burning, it runs white-hot at the end that is being used up.
    c = uGauges.w < 0. ? mix(uAccent * 1.5, vec3(1.6), smoothstep(-52., 0., p.x - 706. + 188. * uGauges.w)) : uAccent;
  return c;
}

vec3 radio(vec2 p) {
  vec3 c = texture(uCluster, p / 1024., -.55).rgb;
  float d = length(p - uRadio.xy);
  c = mix(c, vec3(1.), 1. - smoothstep(10., 12., d));
  vec2 at = p - uBand;
  if (at.x >= 0. && at.x < 480. && at.y > -42. && at.y < 0.) {
    float i = floor(at.x / 15.);
    float h = 6. + 34. * abs(sin(uRadio.z * (2.1 + mod(i, 5.) * .4) + i * 1.3) * sin(i * .7 + uRadio.z));
    if (mod(at.x, 15.) < 9. && at.y >= -h) c = i * 12. < uRadio.w * 32. ? vec3(1.) : uAccent;
  }
  return c;
}
#endif

void main() {
#ifdef CABIN
  if (vFx == FX_MIRROR) {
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
  float grazing = 1. - clamp(dot(N, V), 0., 1.);
  float fresnelGlass = .095 + .82 * sq(sq(grazing)) * grazing;
  vec3 image = environment(vWorld, reflect(-V, N), .082);
  vec2 pane = abs(dot(N, vBasis[0])) > .6 ? vLocal.zy : vLocal.xy;
  vec3 drops = beads(pane * 75.);
  // Privacy glass behind the doors.
  float tint = .47 + .27 * smoothstep(1.14, 1.27, vLocal.y) + .33 * smoothstep(.62, .9, vLocal.z);
  float fog = fogAmount(dist);
  float opacity = gl_FrontFacing ? mix(min(tint, 1.), .97, fresnelGlass) : .30;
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
#ifdef VEHICLE
      if (vTint.w < 0.) {
        // Patrol car: a dark blue band down either side, over a gold line.
        float flank = smoothstep(.55, .70, abs(dot(N, vBasis[0]))), y = vLocal.y;
        base = mix(base, vec3(.008, .022, .11), flank * smoothstep(.71, .73, y) * (1. - smoothstep(.91, .93, y)));
        base = mix(base, vec3(.55, .32, .05), flank * smoothstep(.655, .665, y) * (1. - smoothstep(.685, .695, y)));
      }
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
    case FX_UPHOLSTERY: case FX_GRIP: case FX_LINER: case FX_PLASTIC: {
      vec2 hide = flatten(N);
      float pebble = texture(uNoise, hide * 19.).a;
      if (vFx == FX_LINER) {
        base *= .75 + .5 * texture(uNoise, hide * 23.).a;
        break;
      }
      if (vFx == FX_PLASTIC) {
        base *= .72 + .56 * texture(uNoise, hide * 31.).a;
        break;
      }
      base *= uTrim * (.62 + .76 * pebble);
      rough = .5 + .3 * pebble;
      break;
    }
    case FX_STITCH: base = uStitch; break;
    case FX_WOOD: {
      // Rings cut lengthwise under lacquer.
      vec2 p = vec2(vLocal.x + .3 * vLocal.z, vLocal.y * 5. + vLocal.z);
      float drift = texture(uNoise, p * vec2(.7, .35)).r;
      float ring = fract(p.y * 7. + drift * 5.), pore = texture(uNoise, vec2(p.x * 1.6, p.y * 9.)).a;
      base *= (.55 + .9 * smoothstep(0., .8, ring) * (1. - smoothstep(.86, 1., ring))) * (.7 + .6 * pore);
      gloss = .7;
      break;
    }
    case FX_CARBON: {
      // Two-by-two twill under lacquer. Each tow catches the light on its own side.
      vec2 p = flatten(N) * 220.;
      vec2 tow = floor(p), f = fract(p) - .5;
      float over = step(1.5, mod(tow.x + tow.y, 4.)), near2 = 1. - smoothstep(.35, 1.1, fwidth(p.x) + fwidth(p.y));
      float shine = mix(1., (over > .5 ? 1.55 - 2.6 * f.x * f.x : .52 + 1.2 * f.y * f.y), near2);
      base *= shine * .85;
      gloss = .7;
      break;
    }
    case FX_BRUSHED: {
      float grain2 = texture(uNoise, vec2(vLocal.x * .6 + vLocal.z * .6, vLocal.y * 34. + vLocal.z * 7.)).a;
      base *= .62 + .7 * grain2;
      rough = .26 + .3 * grain2;
      break;
    }
    case FX_MIRROR: gloss = 1.; break;
#endif
    case FX_TURN_L: glow = vEmit.rgb * vState.y; break;
    case FX_TURN_R: glow = vEmit.rgb * vState.z; break;
#ifdef CABIN
    case FX_STRIP: glow = uStrip * .085; break;
    case FX_SHIFT: {
      // Lamps come on one by one, green to red, on the way up to the red line, and all flash past it.
      float revs = uGauges.z / 43., on = step(uRed - .30 * (1. - vUv.x), revs) * (revs > uRed ? step(.5, fract(uTime * 9.)) : 1.);
      vec3 hue = vUv.x < .45 ? vec3(.05, 1.6, .22) : vUv.x < .75 ? vec3(1.9, .80, .05) : vec3(2.4, .08, .05);
      glow = hue * mix(.018, 1.5, on);
      gloss = .8;
      break;
    }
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
      // Iron comes up through dull red to orange, hottest where the pads sweep.
      float band = smoothstep(.112, .14, r) * (1. - smoothstep(.20, .217, r));
      glow = base * .15 + vec3(3.6, .52, .05) * uHeat * uHeat * uHeat * band * (.8 + .4 * perforation);
      break;
    }
#endif
    case FX_RETRO: retro = 1.; break;
#ifdef STATIC
    case FX_PYLON:
      // The strips up either face wash the concrete beside them, and the road lights the foot.
      near = vec3(.10, 1.05, 1.35) * exp(-abs(abs(vLocal.x) - 26.) * .8) * step(3.4, abs(vLocal.z)) * step(4., vLocal.y);
      near += SODIUM * .6 * exp(-max(vLocal.y - 1., 0.) * .06);
#endif
    case FX_CONCRETE: {
      /* Board marks, panel tone and rain running down the face. */
      vec2 p = vUv + seed * 13.;
      float panel = texture(uNoise, p * vec2(.021, .05)).r;
      float stain = texture(uNoise, vec2(p.x * .23, p.y * .018)).g;
      base *= (.62 + .7 * panel) * (.72 + .5 * stain) * (.9 + .2 * texture(uNoise, p * .6).a);
      rough = mix(rough, .28, smoothstep(.45, .7, stain));
#ifdef STATIC
      // Sample across the full face before selecting the strip at the foot.
      float rubber = texture(uNoise, vec2(vUv.x * .034 + seed, vLocal.y * 1.7)).b;
      float streak = texture(uNoise, vec2(p.x * 1.3, vLocal.y * .05)).r;
      float joint = fwidth(vLocal.z);
      if (vTint.x >= float(LIT_WALL)) {
        /* A wall raked by the row of lamps between it and the road. Where the next one stands comes in the variant. */
        bool trench = vTint.x >= float(LIT_TRENCH);
        // How far out they are, how high, and how far apart.
        vec3 row = trench ? vec3(2.55, 8.88, 36.) : vec3(8.7, 12.8, 52.), lampColor = trench ? SODIUM : uLampColor;
        float next = trench ? 6. * (vTint.x - float(LIT_TRENCH)) : 2. * (vTint.x - float(LIT_WALL)), halfway = row.z * .5;
        vec3 n = gl_FrontFacing ? vLocalNormal : -vLocalNormal;
        vec3 to = vec3(-row.x - vLocal.x, row.y - vLocal.y, halfway - mod(halfway - vLocal.z - next, row.z));
        // Far off the ribs are finer than a pixel, so the wall goes back to being flat.
        vec2 face = mix(n.xz, vec2(-1., 0.), smoothstep(30., 90., dist));
        float r2 = dot(to, to);
        near = lampColor * (trench ? 48. : 260.) * (.25 * length(to.xz) + .75 * max(dot(face, to.xz), 0.)) * max(to.y, 0.) / (r2 * r2 + 30.) * smoothstep(.02, .22, vLight);
        lamps *= .45;
        // Rain comes over the coping and runs down in dark threads.
        float damp = smoothstep(.50, .66, streak) * smoothstep(.1, .5, vLocal.y);
        base *= 1. - .42 * damp;
        rough = mix(rough, .24, damp);
        if (n.x < -.5) {
          // The threads mirror the row of lamps, drawn out down the wall by the ripples in them.
          vec3 along = cross(N, vec3(0., 1., 0.));
          float path = row.x / max(dot(N, V), .02);
          float past = to.z + path * dot(along, V);
          past -= row.z * floor(past / row.z + .5);
          float mirrored = exp(-sq(past / (.5 + .05 * path)) - sq((to.y + path * V.y) / (1.2 + .12 * path)));
          glow = lampColor * mirrored * damp * (.12 + .88 * sq(sq(1. - max(dot(N, V), 0.)))) * smoothstep(.02, .22, vLight) * 1.6;
        }
      } else if (vLocal.y > -.05 && vLocal.y < 1.3) {
        // Barriers: splashed dirt at the foot, tyre scuffs at hub height and a sealed joint between castings.
        float splash = 1. - smoothstep(.02, .34 + .3 * panel, vLocal.y);
        float scuff = smoothstep(.60, .82, rubber)
                    * smoothstep(.16, .30, vLocal.y) * (1. - smoothstep(.52, .70, vLocal.y));
        float seam = 1. - smoothstep(.012, .013 + 1.4 * joint, abs(mod(vLocal.z, 5.) - 2.5));
        // Rain runs off the coping in dark wet threads, and they shine.
        float drip = smoothstep(.50, .66, streak) * smoothstep(.10, .5, vLocal.y);
        base *= (1. - .55 * splash) * (1. - .62 * scuff) * (1. - .7 * seam) * (1. - .42 * drip);
        rough = mix(rough, .24, max(.6 * splash, drip));
      }
#endif
      break;
    }
    case FX_HEAD: glow = vEmit.rgb * vState.w; break;
    case FX_TAIL: glow = vEmit.rgb * (1.18 + (vLocal.y > 3. ? 0. : 1.78 * vState.x)) * vState.w; break;
    case FX_BRAKE: glow = vEmit.rgb * (vState.x + .035); break;
    case FX_WEATHERED:
    case FX_STACK: {
      vec2 p = vLocal.zy + vLocal.x * vec2(.92, .13) + seed * 14.;
      float oxide = texture(uNoise, p * vec2(.16, .042)).g;
      float pits = texture(uNoise, p * .42).a;
      float rust = smoothstep(.56, .84, .82 * oxide + .26 * pits);
      base = mix(base * (.72 + .5 * pits), vec3(.115, .050, .028), rust);
      metal *= 1. - .82 * rust;
      rough += .32 * rust;
#ifdef STATIC
      // Lit by its own works: the flare over a stack, the floods along a crane's boom, the lamps hung under each portal of a truss.
      vec3 face = gl_FrontFacing ? vLocalNormal : -vLocalNormal;
      face.z = -face.z;
      if (vFx == FX_STACK) {
        vec3 to = vec3(1., 98., 0.) - vLocal;
        float r2 = dot(to, to);
        near = vec3(3., .92, .24) * (1. + .17 * sin(uTime * 12. + seed * 70.)) / (1. + r2 * .0013) * (.18 + 1.3 * max(dot(face, to), 0.) * inversesqrt(r2 + 1.));
        // The gallery lamps, each storey brightest over its own floor.
        near += vec3(.60, .33, .13) * step(15., vLocal.y) * (1. - smoothstep(44., 51., vLocal.y)) * exp(-3. * fract((vLocal.y - 15.) / 6.));
      } else {
        bool bridge = vTint.w == TRUSS_LENGTH;
        vec3 to = bridge ? vec3((vLocal.x > 0. ? 15. : -15.) - vLocal.x, 12. - vLocal.y, 16. - mod(vLocal.z + 16., 32.))
                         : vec3(0., 44.4 - vLocal.y, (vLocal.z > 0. ? 11. : -11.) - vLocal.z);
        float r2 = dot(to, to);
        near = SODIUM * (bridge ? 7. / (1. + r2 * .06) : 1.9 / (1. + r2 * .0035)) * (.28 + .72 * max(dot(face, to), 0.) * inversesqrt(r2 + .5)) * smoothstep(-5., 1.5, to.y);
      }
#endif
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
        if (vTint.x == 1. && vTint.w != TRUSS_LENGTH && vEmit.b < 4.) glow = vec3(9.6, 10.6, 11.4);
        float flutes = .74 + .26 * cos(vUv.x * 82.);
        glow *= mix(.27 * flutes, .45, smoothstep(12., 55., dist)) * (.52 + .48 * abs(dot(N,V)));
      } else glow = lens(glow);
#endif
      break;
    }
    case FX_BEACON: glow = vEmit.rgb * (.25 + 1.2 * sq(sq(.5 + .5 * sin(uTime * 2.1 + seed * 6.28)))); break;
    case FX_STROBE:
      glow = vEmit.rgb * (vTint.x < 0. ? flasher((-1. - vTint.x) / 19.)
                         : step(.92, fract(uTime * 1.9 - (vTint.x == 1. ? .125 : 0.))));
      break;
    case FX_STRIP: glow = uStrip * .053; break;
    case FX_SIGN: {
      vec4 rect = uSignRects[int(vTint.x + .5)];
      vec3 face = texture(uSigns, rect.xy + vec2(clamp(vUv.x, .003, .997), clamp(vUv.y, .003, .997)) * rect.zw).rgb;
      if (!gl_FrontFacing) face = vec3(.05);
      glow = face * (.62 + .10 * vLight);
#ifdef STATIC
      // Three floods on a rail under each big panel. Every one lights the part above it, and less of it further up.
      if (vLocal.z > .04) {
        vec3 beside = vLocal.x + vec3(2.1, 0., -2.1), pool = exp(-beside * beside * .55 / (1. + max(vLocal.y, 0.)));
        glow = face * (.46 + .36 * (pool.x + pool.y + pool.z) * exp(-.42 * vLocal.y) + .10 * vLight);
      }
#endif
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
      float matrix = mix((1. - smoothstep(.22, .46, length(dots))) * 1.7, 1., smoothstep(12., 60., dist));
      glow = led * shape * matrix * 1.25;
      break;
    }
    case FX_ARROW: {
      /* Chasing chevrons: variant 0 points left, 1 right. */
      float x = (vUv.x * 2. - 1.) * (vTint.x > .5 ? 1. : -1.), y = abs(vUv.y * 2. - 1.);
      float along = (x + 1.) * 1.7 + y * .9;
      float chevron = step(abs(fract(along) - .5), .2) * step(y, .78) * step(floor(along), floor(fract(uTime * .8) * 5.));
      vec2 dots = fract(vUv * vec2(24., 12.)) - .5;
      glow = vec3(8.5, 3.6, .15) * chevron * mix((1. - smoothstep(.2, .45, length(dots))) * 1.6, 1., smoothstep(20., 80., dist));
      break;
    }
    case FX_LED: {
      // A train's variant is no sign. Its board shows the first one, for Chicago.
      int board = int(vTint.x + .5);
      vec4 rect = uSignRects[board < SIGNS ? board : 0];
      vec3 face = texture(uSigns, rect.xy + clamp(vUv, .003, .997) * rect.zw).rgb;
      vec2 dots = fract(vUv * vec2(168., 60.)) - .5;
      float matrix = mix((1. - smoothstep(.2, .5, length(dots))) * 1.6, 1., smoothstep(20., 70., dist));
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
      glow = tubeLight(vTint.x);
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
      vec3 localLight = tubeLight(vTint.x) * .2;
      near = localLight * sum * 4.5 * fixture;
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
      // Water comes through the joints overhead and runs down in threads: soot black, with lime along the edges.
      float upright = 1. - abs(n.y);
      if (upright == 0.) break;
      float thread = texture(uNoise, vec2(p.x * .83, p.y * .021)).r;
      float run = upright * smoothstep(0., 1.5, vLocal.y - 5.2 * (1. - smoothstep(.30, .62, thread)));
      float damp = smoothstep(.47, .60, thread) * run;
      base *= 1. - .66 * damp;
      base += vec3(.085, .080, .066) * smoothstep(.40, .46, thread) * (1. - smoothstep(.46, .52, thread)) * run * grime;
      base *= 1. - .55 * upright * (1. - smoothstep(-.1, 1.1, vLocal.y + .8 * (grime - .5)));
      // The wet threads mirror the tubes overhead, one for every bay.
      if (damp > .01) {
        vec3 ray = reflect(-V, N);
        if (ray.y < .02 || vLocal.y >= TUBE_H) break;
        float climb = (TUBE_H - vLocal.y) / ray.y;
        vec2 hit = vLocal.xz + climb * vec2(n.x * dot(ray, N), -n.x * dot(ray, cross(vec3(0., 1., 0.), N)));
        float source = vTint.x + floor(-hit.y / BAY_LENGTH);
        if (source < 0. || source >= BAYS) break;
        float line = 9.;
        for (int i = 0; i < 4; i++) line = min(line, abs(hit.x - TUBES[i]));
        float bright = exp(-sq(line * .9)) * (1. - smoothstep(1., 2.6, abs(mod(hit.y, BAY_LENGTH) - .5 * BAY_LENGTH)));
        glow = tubeLight(source) * damp * bright * (.05 + .95 * sq(sq(1. - max(dot(N, V), 0.))));
      }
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
      float shine = .75 + .5 * smoothstep(.2, 1., vUv.y);
#ifdef STATIC
      if (int(vTint.x) == LIT_TRAIN) {
        // Close enough to the road to make out heads and shoulders, one to a seat and a different crowd in every car.
        float seat = vLocal.z / .62 + sign(vLocal.x) * 7., who = hash(vec2(floor(seat), floor(seed * 100.)));
        float aa = .02 + dist * .0006, stood = step(.86, who);
        vec2 p = vec2((fract(seat) - .5 + .3 * fract(who * 31.) - .15) * .62, vLocal.y - 2.12 - .14 * fract(who * 17.) - .30 * stood);
        float head = length(p * vec2(1.2, .95)) - .10, shoulders = length(vec2(p.x, max(abs(p.y + .54) - .26, 0.) * 1.1)) - .22;
        people = step(.40, who) * (1. - smoothstep(-aa, aa, min(head, shoulders)));
        // The light is in the ceiling.
        shine = .5 + .7 * smoothstep(1.95, 2.65, vLocal.y);
      }
#endif
      glow = mix(vec3(1.54, 1.24, .84), vec3(.73, 1.25, 1.56), step(.5, seed)) * step(.06, bay) * (1. - .82 * people) * shine;
      gloss = .6;
      break;
    }
#endif
  }

#if !defined(STATIC) && !defined(CABIN)
  if (vFx == FX_HEAD || vFx == FX_TAIL || vFx == FX_BRAKE || vFx == FX_TURN_L || vFx == FX_TURN_R) {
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
      float streak = texture(uNoise, vec2((vLocal.z + vLocal.x) * .67, vLocal.y * .024)).g;
      base *= 1. - sheet * (.36 * bead + .21 * streak + .15 * (1. - smoothstep(1.35,1.94,vLocal.y)));
      // The doors ride in the truck's own spray, so the road dries on them from the sill up.
      base *= 1. - step(.7, -dot(N, vBasis[2])) * (.34 * streak + .42 * (1. - smoothstep(.8, 2.7, vLocal.y)));
      gloss *= .66;
      rough = .38;
    }
    // Tall flat panels are never waxed. Polished, they would hold up a hard picture of whatever is behind us.
    float tall = smoothstep(1.95, 2.4, vLocal.y);
    gloss *= 1. - .5 * tall;
    rough = mix(rough, .6, tall);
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
#ifdef STATIC
  // Their lamps shine on the road as well, so the baked light already holds a share of them.
  if (vTint.x == float(LIT_TOLL) || vTint.x == float(LIT_OASIS)) lamps *= .3;
  if (vTint.x >= float(LIT_TERMINAL)) near += ownLight(int(vTint.x), gl_FrontFacing ? vLocalNormal : -vLocalNormal, glow);
#endif
  /* Diffuse light: street lamps from above, storm sky, the player's beams. */
  vec3 diffuse = base * (1. - metal * .85);
  float sky = .5 + .5 * N.y;
  vec3 lit = ambient(N.y);
#ifdef STATIC
  lit += uLampColor * lamps * (.34 + .66 * max(N.y, 0.)) + near;
  // Reflective sheeting sends less back the further it turns away, which is what makes a barrel look round.
  if (vTint.x >= float(LIT_FLARE) && vTint.x <= float(LIT_BARREL)) lit *= mix(1., .2 + .95 * sq(max(dot(N, V), 0.)), retro);
#else
  vec3 lampDir = normalize(vLamp.xyz);
#ifndef VEHICLE
  // Between lamps the light comes from the whole row of them, straight overhead.
  lampDir = normalize(mix(vec3(0., 1., 0.), lampDir, uPass));
#endif
  lit += uLampColor * vLight * (.10 + .90 * max(dot(N, vBasis * lampDir), 0.));
#endif
#ifdef VEHICLE
  // Its own lamps come back off the wet road and up the panels at either end.
  float aft = -dot(N, vBasis[2]);
  lit += (vec3(1., .045, .03) * (.7 + .8 * vState.x) * max(aft, 0.) + vec3(.30, .36, .45) * max(-aft, 0.)) * exp(-1.5 * vLocal.y) * (1. - .8 * retro);
#endif
#ifndef CABIN
  if (uSpill.w > 0.) lit += spillLight(vWorld, N);
#endif
#if !defined(STATIC) && !defined(VEHICLE)
  // How buried a point is comes baked with the mesh. Parts whose texture coordinates mean something else are never buried.
  bool mapped = vFx == FX_GLOSS && metal == 0. || vFx == FX_PLATE || vFx == FX_MIRROR || vFx == FX_STRIP || vFx == FX_SHIFT || vFx == FX_SCREEN_CLUSTER || vFx == FX_SCREEN_CENTER;
  float open = mapped ? 1. : 1. - vUv.x;
  lit *= open * (.35 + .65 * open);
#endif
#ifdef CABIN
  // Most of the light in here falls through the windshield, onto whatever faces up and forward.
  // The steering wheel turns in a frame of its own, so place everything in the car's.
  vec3 up = cross(uHeadRight, uHeadDir), from = vWorld - uHeadPos;
  vec3 at = vec3(dot(from, uHeadRight), dot(from, up) + .66, -dot(from, uHeadDir) - 2.15);
  float skyward = smoothstep(-.2, .9, dot(N, up * .8 + uHeadDir * .6));
  lit *= 1.1 + 3.2 * skyward * (1. - smoothstep(-.75, .55, at.z));
  // The lamp the car is going under shines in below the top edge of the windshield. As it climbs overhead the edge of its light runs forward along the dash and out over the hood.
  vec3 toward = vec3(vLamp.xy, -vLamp.z) - at;
  float lip = at.z + toward.z * (uHeader.x - at.y) / max(toward.y, .5) - uHeader.y;
  // From the side it comes in over the sill, onto the pillars and the doors.
  vec2 sill = at.yz + toward.yz * max(.70 - at.x * sign(toward.x), 0.) / max(abs(toward.x), .01);
  float inside = max(1. - smoothstep(-.10, .10, lip), smoothstep(.80, .90, sill.x) * (1. - smoothstep(1.10, 1.20, sill.x)) * (1. - smoothstep(.55, .75, abs(sill.y))));
  lit += uLampColor * vLight * uPass * inside * 2.6 * max(.24 + .76 * dot(N, vBasis * normalize(vec3(toward.xy, -toward.z))), 0.);
  // Eyes used to the dark: enough off the glass and the liner to make out every surface.
  lit += (uFogLow * 1.8 + vec3(.044, .049, .060)) * (.55 + .45 * dot(N, up * .5 - uHeadDir * .85)) * open;
  // Very little of it reaches the footwells.
  lit *= .22 + .78 * smoothstep(.18, .62, at.y);
  // The instruments light whatever faces them, and the driver's side of the wheel picks up the most.
  vec3 screen = uDials - at;
  float spread = dot(screen, screen);
  lit += uInk * .0075 / (spread + .018) * open;
  if (vFx == FX_GRIP) lit += .16 * smoothstep(.1, .9, dot(N, up * .5 - uHeadDir * .75));
  // What the ambient strips throw on everything near them was baked with the mesh.
  if (!mapped) lit += uStrip * .17 * vUv.y;
  if (uSpill.w > 0.) lit += spillLight(vWorld, N) * .22 * open;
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
    // Tape and plates send the light back the way it came, and the camera is never far from the headlights. Right in front of them it levels off, so a plate stays readable.
    float facingUs = max(dot(N, toLamp), 0.), back = head * (1.1 + 6. * smoothstep(.75, .98, dot(V, toLamp))) * smoothstep(.1, .5, facingUs);
    color += (diffuse * 1.5 * head + base * retro * back / (1. + .5 * back)) * facingUs * beamTint();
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
  // Interior trim stays close to the probe, so sample the coat directly.
  vec3 reflected = uFogLow * (.18 + .82 * sky);
  if (gloss > .1 || metal > .2) reflected = textureLod(uDistrict, R, 4. * coat).rgb;
  vec3 seen = reflected * (.14 + .40 * metal) * open;
  if (vFx == FX_LINER) color += .010 * (uFogLow * 3. + uLampColor * (.10 + vLight)) * open + reflected * .10 * sq(1. - facing) * open;
#else
  vec3 skyImage = skyColor(R);
  vec3 seen = mix(uFogLow * .18, skyImage, smoothstep(-.16, .05, R.y));
#ifdef STATIC
  if (vFx == FX_CONCRETE || vFx == FX_PYLON || metal > .4) {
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
    if (uSpill.w > 0.) {
      vec3 to = uSpillAt.xyz - vWorld;
      float glint = 1. / (1. + 62. * (1. - dot(R, normalize(to))));
      seen += uSpill.rgb * (5. * glint * glint + .8 * glint) / (1. + .3 * uSpillAt.w * dot(to, to));
    }
#ifdef VEHICLE
    seen += uLampColor * power * (7. * lobe * lobe + .86 * lobe);
#else
    seen += uLampColor * power * uPass * (8. * lobe * lobe + .9 * lobe);
    // The flake scatters it into a broad band that runs up the hood, over the roof and down the tail.
    float band = sq(sq(max(dot(N, normalize(normalize(L) + V)), 0.)));
    color += uLampColor * power * uPass * sq(sq(band)) * (.10 + base / (base + .5));
    // The row of lamps down the road draws one line along the body, and each lamp runs down it as it passes.
    vec3 r = R * vBasis;
    float reachAcross = length(r.xy);
    float rowOf = dot(r.xy / max(reachAcross, .001), normalize(vec2(uLamp[1].w, 1.)));
    float reachAlong = r.z / max(reachAcross, .06) * mix(10., length(vLamp.xy), uPass), run = reachAlong - vLamp.z;
    float bulb = abs(mod(run + .5 * uGap, uGap) - .5 * uGap);
    float row = 1.5 / (1. + 700. * (1. - rowOf)) + .10 / (1. + 40. * (1. - rowOf));
    seen += uLampColor * min(vLight + .25, 1.4) * row * (.34 + mix(1.4, 5.2 / (1. + bulb * bulb * .11), uPass)) * exp(-abs(reachAlong) * .013);
#endif
    if (uFlash > 0.) {
      float wire = abs(dot(R.xz, vec2(uCell.z, -uCell.x)));
      seen += uFlash * vec3(.7,.88,1.3) * (1. + 9. * uBolt * exp(-wire * 31.)) * smoothstep(.48,.93,dot(R,uCell));
    }
#ifdef HERO
    int finish = int(vTint.w);
    if (finish == 5) {
      // Pearl: white that turns cool, then rose, as the panel rolls away.
      vec3 flop = mix(vec3(.42, .62, 1.), vec3(1., .52, .74), smoothstep(.25, .75, 1. - facing + .25 * N.y));
      color = mix(color, color * flop * 1.25, .55 * (1. - smoothstep(.35, .95, facing)));
      color += flake * flop * .22;
    } else if (finish == 6) {
      // Candy: clear colour over silver. Deep where the light crosses more of it, burning where it faces you.
      vec3 hue = base / max(.001, max(base.r, max(base.g, base.b)));
      // The silver is under the colour, so its shine comes back tinted. Only the coat's own highlights stay white.
      color = color * mix(hue, vec3(1.), .25 * smoothstep(.1, .9, facing)) + (flake * 1.6 + uShow * .07) * base * (1. + 2.2 * sq(facing));
      coatF -= .09;
    } else if (finish == 1 || finish == 4) {
      // Coarse flakes, each a small mirror that catches one lamp at a time.
      vec2 chip = flatten(N) * 340.;
      float glint = hash(floor(chip)), near2 = 1. - smoothstep(.25, .8, fwidth(chip.x));
      // Showroom lamps are broad enough to light every chip under them, which reads as salt.
      color += (min(seen, 1.) + flake + uLampColor * vLight * .4) * (base + .012) * near2 * 7. * smoothstep(.90, 1., glint) * sq(facing) * (1. - .75 * uShow);
      color += flake * base * 1.4;
    } else if (finish == 2) {
      // Matte: the coat scatters, so nothing in it has an edge.
      coatF *= .10;
      color += flake * (.05 + .20 * sq(1. - facing)) + base * uShow * .5;
    } else if (finish == 3) {
      color += seen * base * 1.05;
      color -= diffuse * lit * .7;
    } else if (finish == 7) {
      // Bare steel, brushed along the panel. The grain smears every reflection, so sheets show their light in broad bands.
      float grain = texture(uNoise, vec2(vLocal.z * .22 + vLocal.x * .35, vLocal.y * 21. + vLocal.x * 9.)).a - .5;
      vec3 band = textureLod(uDistrict, normalize(R + vBasis[1] * grain * .5), 2.6).rgb;
      color = color * .30 + (band * 1.9 + flake * .8) * base * (1. + 1.1 * grain) * (.55 + .75 * sq(1. - facing) + .35 * max(N.y, 0.));
      color += min(seen, 2.5) * base * (.42 + .5 * grain);
      coatF *= .16;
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
  vec2 skin = flatten(N);
  float across = fwidth(skin.x);
  if (gloss > .9 && dist < 9.) {
    // On an upright panel the big ones sag, and the chase cameras are close enough to see them.
    float level = smoothstep(.2, .6, N.y);
    vec3 water = beads(skin * vec2(47., abs(N.y) > .6 ? 47. : 31.)) * (1. - smoothstep(.10, .40, across * mix(47., 118., level)));
    water += beads(skin * 118. + 7.3) * .7 * (1. - smoothstep(.10, .40, across * 118.));
    float shown = (1. - dist / 9.) * smoothstep(-.6, .4, N.y);
    color = mix(color, color * .72, water.z * shown);
    color += (seen * .30 + uLampColor * vLight * mix(.16, .05, level)) * smoothstep(.15, .9, dot(water.xy, vec2(.55, -.83))) * shown;
  }
#endif
#ifdef VEHICLE
  if (vFx == FX_HEAD || vFx == FX_TAIL || vFx == FX_BRAKE || vFx == FX_ON) glow *= mix(.46,.85,smoothstep(14.,105.,dist));
  glow = lens(glow);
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
