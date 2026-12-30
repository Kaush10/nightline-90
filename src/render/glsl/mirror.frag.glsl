#include common
/* What the wet road mirrors: the last picture, traced from the road plane at a quarter of its size and
 * drawn out along the view the way standing water draws out a light. Alpha tells the road how much was found. */
uniform sampler2D uSoft;
uniform highp sampler2D uDepth;
uniform vec4 uMirror[2];
#define uRoadUp uMirror[0].xyz
#define uLens uMirror[1].xy
/* From the lens to the world, and the cars in it. */
uniform mat3 uAxes;
uniform vec4 uMovers[2 * MOVERS];
in vec2 vUv;
layout(location = 0) out vec4 outColor;
/* One over the distance to the image, that times the velocity of a car in x and z, and the weight of all three. */
layout(location = 1) out vec4 outImage;

const float NEAR = .12, FAR = 9200.;

float depthAt(vec2 uv) {
  float d = textureLod(uDepth, uv, 0.).r;
  // The cabin keeps the near quarter of the range to itself.
  return d <= .25 ? 0. : NEAR * FAR / (FAR - d * (FAR - NEAR));
}
/* Coloured lamps are eased down for the eye. The water gets back what `lens` took. */
vec3 lamplight(vec3 c) {
  float most = max(c.r, max(c.g, c.b)), pure = smoothstep(.6, .9, 1. - min(c.r, min(c.g, c.b)) / max(most, .001));
  return c * min(1. + 3. * pure * smoothstep(.85, 1.35, most), 5. / max(most, .001));
}
/* In x and z, of whatever stands `height` over the road at `p`. */
vec2 velocityAt(vec3 p, float height) {
  vec2 at = (uAxes * p).xz;
  for (int i = 0; i < 2 * MOVERS; i += 2) {
    vec4 car = uMovers[i], more = uMovers[i + 1];
    if (more.x == 0.) break;
    vec2 off = at - car.xy;
    if (height < more.y && abs(dot(off, car.zw)) < 1. && abs(dot(off, vec2(-car.w, car.z))) < more.x) return more.zw;
  }
  return vec2(0.);
}
vec2 project(vec3 p) { return .5 + .5 * p.xy / (-p.z * uLens); }

void main() {
  // A quarter-size pixel is centred between depth texels. Stand on the one that is read, or rounding tilts the road from row to row.
  highp ivec2 grid = textureSize(uDepth, 0);
  highp ivec2 texel = ivec2(gl_FragCoord.xy * 2.) * grid / (2 * textureSize(uSoft, 0));
  vec2 here = (vec2(min(texel, grid - 1)) + .5) / vec2(grid);
  float z = depthAt(here);
  outColor = outImage = vec4(0.);
  vec3 p = vec3((here * 2. - 1.) * uLens, -1.) * z;
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  // Derivatives need both sides of a silhouette. Reject vertical surfaces
  // before their colours can bleed into newly exposed road in the next frame.
  if (z == 0. || z > 420. || dot(n, uRoadUp) < .94) return;
  vec3 eye = normalize(p), ray = reflect(eye, n);
  if (dot(ray, n) <= 0.) return;

  float t = .32 + z * .02, back = 0., found = 0., near = 0.;
  vec2 at = vUv, velocity = vec2(0.);
  for (int i = 0; i < 15; i++) {
    vec3 q = p + ray * t;
    if (q.z > -NEAR) break;
    at = project(q);
    if (any(greaterThan(abs(at - .5), vec2(.5)))) break;
    float behind = -q.z - depthAt(at);
    if (behind > 0. && behind < (t - back) * 1.3 + 1.2) {
      float lo = back, hi = t;
      for (int k = 0; k < 4; k++) {
        float mid = .5 * (lo + hi);
        vec3 m = p + ray * mid;
        if (-m.z > depthAt(project(m))) hi = mid; else lo = mid;
      }
      t = hi;
      at = project(p + ray * t);
      // A depth step across a foreground car can straddle the ray without
      // intersecting it. Fade back to the local probe at that edge.
      float gap = -p.z - ray.z * t - depthAt(at);
      found = 1. - smoothstep(.4, 1.6 + .02 * z, gap);
      break;
    }
    back = t;
    t *= 1.62;
  }
  if (found > 0.) {
    near = 1. / (z * (1. + t / length(p)));
    velocity = velocityAt(p + ray * t, t * dot(ray, n));
  }
  if (found == 0. && ray.z < -.02) {
    // Nothing in the way: the clouds and the far bank, at infinity.
    at = project(ray);
    t = 4000.;
    found = step(420., depthAt(clamp(at, 0., 1.)));
  }
  vec2 rim = smoothstep(vec2(0.), vec2(.07, .10), min(at, 1. - at));
  found *= rim.x * rim.y;
  if (found <= .004) return;
  // Reflections stay sharp at the foot of whatever casts them and stretch with distance.
  float reach = .115 * t / (t + z);
  vec3 sum = vec3(0.);
  float total = 0.;
  for (int i = 0; i < 9; i++) {
    float o = float(i) / 4. - 1.;
    vec2 tap = vec2(at.x, at.y + o * reach);
    if (tap.y <= 0. || tap.y >= 1.) continue;
    // The road must never mirror itself: last frame's reflections would feed the next and burn out.
    float depth = depthAt(tap), clear = dot(vec3((tap * 2. - 1.) * uLens, -1.) * depth - p, n);
    float w = exp(-o * o * 2.1) * smoothstep(.04, .30, clear - depth * .002);
    sum += lamplight(textureLod(uSoft, tap, 0.).rgb) * w;
    total += w;
  }
  // Premultiply before bilinear filtering and mip generation.
  if (total > .01) {
    float coverage = found * min(1., total * .6);
    outColor = vec4(sum * (coverage / total), coverage);
    // The brighter of two things that meet in a texel is the one the eye follows.
    float most = max(outColor.r, max(outColor.g, outColor.b));
    outImage = vec4(near, near * velocity, 1.) * (most * most + .01 * coverage);
  }
}
