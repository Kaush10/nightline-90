uniform highp samplerCube uDistrict;
uniform highp sampler2D uDepth;
uniform sampler2D uBlur;
uniform vec4 uFilm[48]; // 192 swept sectors
uniform sampler2D uDrops;
in vec3 vDir;
in vec3 vPane;
flat in vec3 vGlassNormal;
uniform vec4 uGlass[5];
#define uFlow uGlass[0].w
#define uWiperA uGlass[3]
#define uWiperB uGlass[4]
#include digits
uniform vec4 uHud;  // straight ahead is zero: right, up, size of one sheet unit, brightness
uniform mat3 uAhead; // the car's right, up and forward

/* Read the last pass of the blade, in metres of glass. The unswept edges retain their own film, and `smear` is what the rubber leaves close behind it. */
void blade(vec2 g, vec4 w, inout float wet, inout float ridge, inout float smear) {
  vec2 d = g - w.xy;
  float r = length(d);
  if (d.y <= 0. || d.x <= 0. || r > 1.03 * w.z || r < .06 * w.z) return;
  float angle = atan(d.y, d.x) / w.w;
  int sectors = uFilm.length() * 4, bin = min(int(angle * float(sectors)), sectors - 1);
  float film = uFilm[bin / 4][bin % 4], beyond = max(r - w.z, (angle - 1.) * w.w * r);
  if (beyond > 0.) {
    // Every stroke sheds its water in a line round the edge of the fan.
    ridge = max(ridge, .8 * smoothstep(.05, .30, uWater.y - film) * smoothstep(0., .002, beyond) * (1. - smoothstep(.003, .010, beyond)));
    return;
  }
  wet = min(wet, film);
  // The rubber pushes a bead of water along in front of it. Behind it the film is gone.
  float edge = abs((angle - uWater.x) * w.w * r);
  ridge = max(ridge, smoothstep(.02, .12, film) * smoothstep(0., .25, uWater.w) * smoothstep(.004, .012, edge) * (1. - smoothstep(.030, .046, edge)));
  smear = max(smear, smoothstep(.02, .12, uWater.y - film) * (1. - smoothstep(0., .22, film)) * (.35 + .65 * hash(vec2(floor(r * 260.), w.z))));
}

vec3 beads(vec2 uv, float wet) {
  vec4 sampleDrop = textureLod(uDrops, uv, 0.);
  float mask = sampleDrop.b * smoothstep(sampleDrop.a, sampleDrop.a + .11, wet);
  return vec3(sampleDrop.rg * 2. - 1., 1.) * mask;
}

/* Speed, gear and revs thrown on the glass and focused far down the road, so they move with the car and not the head. */
vec3 projection(vec3 ray) {
  vec3 r = ray * uAhead;
  vec2 q = (vec2(r.x, -r.y) / r.z - vec2(uHud.x, -uHud.y)) / uHud.z;
  vec2 footprint = fwidth(q);
  if (abs(q.x) > 260. || abs(q.y) > 190.) return vec3(0.);
  vec3 c = number(uGauges.x, q, footprint).rgb;
  vec2 gear = (q - vec2(-222., 0.)) / .52, bar = vec2(q.x + 190., q.y - 46. - q.x * q.x * .00042);
  float i = floor(bar.x / 11.9), lit = step(i * 1.344, uGauges.z), aa = footprint.y;
  if (uForce.z > 1.5) {
    // Motors: what they give runs right from a mark, and what they take back runs left of it in green.
    float x = (q.x + 80.) / (q.x < -80. ? 110. : 270.);
    float inside = smoothstep(-aa, aa, bar.y) * (1. - smoothstep(20. - aa, 20. + aa, bar.y)) * step(abs(x), 1.);
    float on = step(0., x * uForce.y) * step(abs(x), abs(uForce.y));
    c += (x < 0. ? vec3(.10, 1., .42) : mix(uInk, vec3(1., .62, .20), smoothstep(.55, 1., x))) * inside * mix(.14, 1.2, on);
    c += uInk * (1. - smoothstep(1.4, 1.4 + footprint.x * 1.5, abs(q.x + 80.))) * step(-7., bar.y) * step(bar.y, 27.);
  } else if (abs(gear.x) < 62. && gear.y > -155. && gear.y < 18.) c += digit(uGauges.y, gear, footprint / .52) * .8;
  if (uForce.z == 1.) {
    // Pull: a bead inside two rings, one g and two.
    vec2 g = q - vec2(211., -36.);
    float r = length(g), fine = aa * 1.4;
    c += uInk * (.75 * (1. - smoothstep(1.6, 1.6 + fine, abs(r - 46.))) + .30 * (1. - smoothstep(1.2, 1.2 + fine, abs(r - 23.))));
    c += uInk * .22 * step(r, 46.) * (1. - smoothstep(.8, .8 + fine, min(abs(g.x), abs(g.y))));
    vec2 pull = vec2(uForce.x, -uForce.y) * 23.;
    c += vec3(1., .42, .10) * 1.6 * (1. - smoothstep(8., 8. + fine, length(g - pull / max(1., length(pull) / 46.))));
  }
  // Revs: a shallow arc of ticks that fills from the left and ends in red.
  if (uForce.z < 1.5 && bar.x >= 0. && i < 32.) {
    float tick = step(fract(bar.x / 11.9), .60) * smoothstep(-aa, aa, bar.y) * (1. - smoothstep(20. - aa, 20. + aa, bar.y));
    c += (i > 27. ? vec3(1., .10, .04) : uInk) * tick * mix(.10, .85, lit);
  }
  // Boost: a hairline that empties as it burns, in the driver's colour while it does.
  float left = step(0., bar.x) * step(bar.x, 380. * abs(uGauges.w));
  c += (uGauges.w < 0. ? uStrip * .12 : uInk * .7) * left * (1. - smoothstep(2.5, 2.5 + aa * 1.5, abs(bar.y - 32.)));
  // The image has an edge, and a combiner lights up a little inside it.
  return c + uInk * .010 * (1. - smoothstep(200., 260., abs(q.x))) * (1. - smoothstep(120., 190., abs(q.y)));
}

/* The view through the wet glass: `uv` bends behind the water, and `glow` is the lamplight scattered there. False on the cabin itself. */
bool windshield(inout vec2 uv, out float transmission, out vec3 flare, out vec3 glow) {
  transmission = 1.;
  flare = vec3(0.);
  bool cabin = textureLod(uDepth, uv, 0.).r <= .25;
  if (cabin || uWater.y < .002) glow = textureLod(uBloom, uv, 0.).rgb;
  vec3 n = vGlassNormal, ray = normalize(vDir);
  vec3 ghost = uHud.w > 0. ? projection(ray) * uHud.w : vec3(0.);
  if (cabin) return false;
  ghost += (textureLod(uDistrict, reflect(ray, n), 2.).rgb + uFlash * vec3(.44, .62, 1.)) * (.017 + .034 * sq(1. - abs(dot(ray,n))));
  if (uWater.y < .002) {
    flare = ghost;
    return true;
  }
  vec2 g = vPane.xy / vPane.z;
  float wet = uWater.y, ridge = 0., smear = 0.;
  blade(g, uWiperA, wet, ridge, smear);
  blade(g, uWiperB, wet, ridge, smear);
  // Where the fans overlap, one blade clears away the other's line.
  ridge *= uWater.y * smoothstep(.02, .20, wet);
  // Surface tension pins fine beads. Airflow draws the larger drops into trails that fan away from the middle of the glass.
  vec3 fine = beads(g * vec2(2.13, 1.87), wet);
  vec2 flow = vec2(g.x - (g.x - .7) * g.y * .4, g.y * .58 - uFlow);
  vec3 large = beads(flow * vec2(1.26, .87), wet * (.75 + uWater.z * .36));
  vec3 lens = large + fine * (1. - large.z);
  // A fine bead is a few pixels wide. Bent as far as by a large drop, the picture in it is shreds of signs and paint from far off.
  vec2 offset = -mix(large.xy, lens.xy, .35) * vec2(.019, .028) + vec2(.001,.003) * ridge;
  vec3 soft = textureLod(uBlur, uv + offset * .6, 0.).rgb;
  float rim = dot(lens.xy, lens.xy);
  // Each bead burns on the side that faces a lamp, in that lamp's colour.
  glow = textureLod(uBloom, uv + lens.xy * vec2(.045, .07), 0.).rgb;
  float glint = max(0., dot(lens.xy, vec2(.42, -.88)));
  uv += offset;
  float haze = wet * (.04 + .18 * uWater.z) + .035 * smear;
  transmission = (1. - haze) * (1. - .55 * rim);
  flare = soft * haze * (1. - .55 * rim) + ghost;
  flare += (soft + uFogLow) * (.11 * lens.z + .48 * ridge + 1.3 * glint * glint) + min(glow, vec3(3.)) * (1.5 * rim + .45 * ridge);
  // Lightning catches the water like the sky it comes from, and beacons, an arrow board or a trap's flash like a lamp.
  flare += uFlash * vec3(.44, .62, 1.) * (.05 * rim + .25 * ridge + .30 * glint * glint);
  if (uSpill.w > 0.) {
    vec3 at = uGlass[0].xyz + uGlass[1].xyz * g.x + uGlass[2].xyz * g.y, to = normalize(uSpillAt.xyz - at);
    float side = max(0., dot(lens.xy, vec2(dot(to, uGlass[1].xyz), dot(to, uGlass[2].xyz))));
    vec3 event = spillLight(at, -n);
    // A beacon ten metres off is as plain on the glass as a flash right above it.
    flare += event / (.2 + .5 * max(event.r, max(event.g, event.b))) * (.05 * rim + .25 * ridge + .40 * side * side);
  }
  return true;
}
