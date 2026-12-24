#include common

uniform vec3 uLampColor;
/* spacing between street lamps, distance to the opposite row, strength of the opposite row */
uniform vec3 uLampRow;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform float uHeadPower;
uniform sampler2D uSigns;
uniform vec4 uSignRects[SIGNS];
uniform vec3 uStrip;
#ifdef CABIN
uniform sampler2D uCluster;
uniform vec4 uGauges; /* speed, gear, lit bars, signed boost */
uniform vec4 uRadio;  /* map position, clock, combo */
uniform vec3 uAccent;
#endif
uniform float uFade;

in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec3 vLocal;
in float vLight;
flat in vec4 vColor;
flat in vec4 vEmit;
flat in int vFx;
flat in vec4 vState;
flat in vec4 vTint;
flat in vec4 vLamp;
flat in mat3 vBasis;

layout(location = 0) out vec4 outColor;

/* What a wet or glossy surface sees: sky above, dark road below, and the street lamps sliding by. */
vec3 surroundings(vec3 R, float rough, float gloss) {
  vec3 sky = skyColor(vec3(R.x, max(R.y, .02), R.z));
  vec3 c = mix(uFogLow * .30, sky, smoothstep(-.10, .06, R.y));
  /* Traffic, windows and lamps down the road blur into one bright line at the horizon. */
  c += uLampColor * gloss * .75 * exp(-sq((R.y - .035) / .055));
  if (vLamp.w > .001) {
    vec3 local = vec3(dot(R, vBasis[0]), dot(R, vBasis[1]), dot(R, vBasis[2]));
    if (local.y > .04) {
      float k = vLamp.y / local.y;
      vec2 hit = local.xz * k;
      float along = mod(hit.y - vLamp.z + uLampRow.x * .5, uLampRow.x) - uLampRow.x * .5;
      float near = hit.x - vLamp.x, far = near + sign(vLamp.x) * uLampRow.y;
      float blur = .55 + rough * 9. + k * .02;
      float spotA = exp(-(near * near + along * along * .32) / (blur * blur));
      float spotB = exp(-(far * far + along * along * .32) / (blur * blur * 1.6)) * uLampRow.z;
      c += uLampColor * (spotA + spotB) * vLamp.w * mix(3.2, 26., gloss) / (1. + rough * 14.) * exp(-k * .012);
    }
  }
  return c;
}

float pulse(float x, float width, float aa) {
  return smoothstep(-aa, aa, x) * (1. - smoothstep(width - aa, width + aa, x));
}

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
  vec3 warm = mix(vec3(1.05, .74, .42), vec3(.78, .92, 1.05), step(.62, hash(cell * 1.7 + seed * 11.)));
  vec3 room = vec3(.55);
  if (dist < 320.) {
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
/* The screen layout and digits live on a 1024-unit sheet. Only uniforms change as we drive. */
vec3 digit(float n, vec2 p) {
  vec2 origin = vec2((mod(n, 5.) + .5) * 200., 800. + floor(n / 5.) * 192.);
  return texture(uCluster, (origin + p) / 1024.).rgb;
}

vec3 cluster(vec2 p) {
  float speed = uGauges.x;
  float count = 1. + step(10., speed) + step(100., speed);
  vec2 q = p - vec2(512., 211.);
  float column = q.x / 108. + count * .5;
  if (column >= 0. && column < count && q.y > -155. && q.y < 18.) {
    float place = count - 1. - floor(column);
    float scale = place > 1.5 ? 100. : place > .5 ? 10. : 1.;
    return digit(mod(floor(speed / scale), 10.), vec2((fract(column) - .5) * 108., q.y));
  }
  vec2 gear = (p - vec2(86., 166.)) * (186. / 84.);
  if (abs(gear.x) < 62. && gear.y > -155. && gear.y < 18.) return digit(uGauges.y, gear);
  vec3 c = texture(uCluster, p / 1024.).rgb;
  if (p.y > 257. && p.x > 50. + (uGauges.z + .5) * (924. / 43.)) {
    c = mix(vec3(.001, .0015, .002), vec3(.0075, .011, .015), smoothstep(.01, .8, max(c.r, max(c.g, c.b))));
  }
  if (p.x >= 774. && p.x < 774. + 188. * abs(uGauges.w) && p.y >= 128. && p.y < 154.)
    c = uGauges.w < 0. ? vec3(1.) : uAccent;
  return c;
}

vec3 radio(vec2 p) {
  vec3 c = texture(uCluster, p / 1024.).rgb;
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
  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;

  vec3 base = vColor.rgb;
  float rough = vColor.a, metal = vEmit.a;
  vec3 glow = vec3(0.);
  float gloss = 0., retro = 0.;
  float seed = vTint.y;

  switch (vFx) {
    case FX_PAINT:
#ifndef STATIC
      base *= vTint.rgb;
#endif
      gloss = 1.;
      break;
    case FX_GLOSS: gloss = 1.; break;
    case FX_RETRO: retro = 1.; break;
    case FX_CONCRETE: {
      /* Board marks, panel tone and rain running down the face. */
      vec2 p = vUv + seed * 13.;
      float panel = texture(uNoise, p * vec2(.021, .05)).r;
      float stain = texture(uNoise, vec2(p.x * .23, p.y * .018)).g;
      base *= (.62 + .7 * panel) * (.72 + .5 * stain) * (.9 + .2 * texture(uNoise, p * .6).a);
      rough = mix(rough, .28, smoothstep(.45, .7, stain));
      break;
    }
    case FX_HEAD: glow = vEmit.rgb * vState.w; break;
    case FX_TAIL: glow = vEmit.rgb * (.62 + 1.15 * vState.x) * vState.w; break;
    case FX_BRAKE: glow = vEmit.rgb * (vState.x + .035); break;
    case FX_TURN_L: glow = vEmit.rgb * vState.y * step(.5, fract(uTime * 1.55 + vTint.w)); break;
    case FX_TURN_R: glow = vEmit.rgb * vState.z * step(.5, fract(uTime * 1.55 + vTint.w)); break;
    case FX_ON: glow = vEmit.rgb; break;
    case FX_BEACON: glow = vEmit.rgb * (.25 + 1.2 * pow(.5 + .5 * sin(uTime * 2.1 + seed * 6.28), 4.)); break;
    case FX_STROBE: glow = vEmit.rgb * step(.92, fract(uTime * 1.9 - vTint.x * .125)); break;
    case FX_STRIP: glow = uStrip; break;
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
    case FX_FACADE_OFFICE: case FX_FACADE_GLASS: case FX_FACADE_LOFT: case FX_FACADE_TOWER: case FX_FACADE_HALL:
      glow = facade(vFx, N, V, dist, base, rough, seed);
      gloss = .8;
      break;
    case FX_WINDOW_CABIN: {
      float bay = fract(vUv.x / 1.9);
      float people = step(.45, hash(vec2(floor(vUv.x / .62), seed * 9.))) * step(length(vec2(fract(vUv.x / .62) - .5, (vUv.y - .32) * .9)), .30);
      glow = vec3(1.25, 1.12, .92) * step(.06, bay) * (1. - .82 * people) * (.75 + .5 * smoothstep(.2, 1., vUv.y));
      gloss = .6;
      break;
    }
#ifdef CABIN
    case FX_SCREEN_CLUSTER: glow = cluster(vec2(vUv.x * 1024., 320. - vUv.y * 320.)) * 1.15; gloss = .25; break;
    case FX_SCREEN_CENTER: glow = radio(vec2(vUv.x * 1024., 640. - vUv.y * 320.)) * .95; gloss = .25; break;
#endif
  }

  /* Diffuse light: street lamps from above, storm sky, the player's beams. */
  vec3 diffuse = base * (1. - metal * .85);
  float sky = .5 + .5 * N.y;
  vec3 lit = uFogLow * (.55 + 1.5 * sky);
#ifdef STATIC
  lit += uLampColor * vLight * (.34 + .66 * max(N.y, 0.));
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
  lit += uStrip * (.95 / (1. + sq(gap / .035)) + .07 / (1. + sq(gap / .30)));
#endif
  vec3 color = diffuse * lit;

  vec3 beam = vWorld - uHeadPos;
  float reach = dot(beam, uHeadDir);
  if (uHeadPower > 0. && reach > .5) {
    float radial = length(beam - uHeadDir * reach);
    float cone = exp(-sq(radial / (1.1 + reach * .17)));
    float head = uHeadPower * cone * exp(-reach * .020) * (16. / (9. + reach * .7));
    vec3 toLamp = -beam / max(length(beam), .01);
    color += diffuse * head * max(dot(N, toLamp), 0.) * 1.5 + base * retro * head * 1.1;
  }

  /* Everything is soaked, so even matte surfaces carry a thin reflective film on top. */
  float film = max(gloss, .30 * smoothstep(-.1, .7, N.y) + .10);
  float facing = clamp(dot(N, V), .02, 1.);
  vec3 mirror = mix(vec3(.045), base, metal) + .17 * step(.9, gloss);
  mirror += (1. - mirror) * pow(1. - facing, 5.);
  vec3 R = reflect(-V, N);
  float coat = mix(rough, .06, gloss * .8);
  vec3 seen = surroundings(R, coat, gloss);
#ifdef CABIN
  /* The roof keeps nearly all of that out. */
  seen *= .10;
#endif
  color += seen * mirror * mix(film, 1., metal);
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
  color += glow;
  outColor = vec4(mix(applyFog(color, vWorld), color, uFade), 0.);
}
