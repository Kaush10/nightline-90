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
uniform sampler2D uCluster;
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
vec3 surroundings(vec3 R, float rough) {
  vec3 sky = skyColor(vec3(R.x, max(R.y, .02), R.z));
  vec3 c = mix(uFogLow * .30, sky, smoothstep(-.10, .06, R.y));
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
      c += uLampColor * (spotA + spotB) * vLamp.w * 3.2 / (1. + rough * 14.) * exp(-k * .012);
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
    glow = rooms(vUv, vec2(1.55, 3.9), eye, seed, .34, dist, glassy) * .70;
  } else if (kind == FX_FACADE_LOFT) {
    glow = rooms(vUv, vec2(2.6, 3.9), eye, seed, .30, dist, glassy) * .80;
    float course = texture(uNoise, vUv * vec2(.9, 3.6)).g;
    base = mix(base * (.7 + .7 * course), vec3(.008), glassy);
  } else if (kind == FX_FACADE_HALL) {
    glow = rooms(vUv, vec2(4., 4.6), eye, seed, .95, dist, glassy) * 1.15;
  } else {
    glow = rooms(vUv, vec2(3.2, 3.9), eye, seed, .42, dist, glassy) * .95;
  }
  rough = mix(rough, .05, glassy);
  return glow;
}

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
    case FX_SCREEN_CLUSTER: glow = texture(uCluster, vec2(vUv.x, vUv.y * .5 + .5)).rgb * 1.15; gloss = .25; break;
    case FX_SCREEN_CENTER: glow = texture(uCluster, vec2(vUv.x, vUv.y * .5)).rgb * .95; gloss = .25; break;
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
  float fresnel = .04 + .96 * pow(1. - facing, 5.);
  vec3 R = reflect(-V, N);
  float coat = mix(rough, .06, gloss * .8);
  vec3 seen = surroundings(R, coat);
  color += seen * mix(fresnel * film, 1., metal * (1. - rough * .6)) * mix(vec3(1.), base, metal);
#ifndef STATIC
  /* Beads of water on the bodywork sparkle under the lamps. */
  if (gloss > .5 && dist < 26.) {
    vec2 bead = (abs(N.y) > .6 ? vLocal.xz : abs(N.x) > .6 ? vLocal.zy : vLocal.xy) * 34.;
    vec2 cell = floor(bead);
    float drop = smoothstep(.34, .10, length(fract(bead) - .5 - (vec2(hash(cell), hash(cell + 5.)) - .5) * .5)) * step(.52, hash(cell + 9.));
    color += drop * (seen * .55 + uLampColor * vLight * .05) * (1. - dist / 26.) * smoothstep(-.2, .5, N.y);
  }
#endif
  color += glow;
  outColor = vec4(mix(applyFog(color, vWorld), color, uFade), 0.);
}
