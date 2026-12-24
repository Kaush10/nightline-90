#include common

uniform sampler2D uScene;
uniform sampler2D uBlur;
uniform mat4 uUnproject;
/* Windshield in world space: lower-left corner, unit axes across and up the glass, size in metres. */
uniform vec3 uGlassOrigin;
uniform vec3 uGlassX;
uniform vec3 uGlassY;
/* Wiper pivots on the glass (x, y), blade length and sweep angle; and where the stroke is, 0 to 1. */
uniform vec4 uWiperA;
uniform vec4 uWiperB;
uniform float uStroke;
uniform float uStrokeTime;
uniform float uSpeed;
/* 1 in the storm, 0 when nothing has fallen on the glass for a while. */
uniform float uSoaked;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

/* Seconds since a blade last crossed this spot, or a long time where it never does. */
float dryTime(vec2 g, vec4 w) {
  vec2 d = g - w.xy;
  float r2 = dot(d, d);
  if (d.y < 0. || r2 > sq(w.z) || r2 < sq(w.z * .16)) return 99.;
  float phi = atan(d.y, d.x);
  if (phi > w.w) return 99.;
  float u = acos(1. - 2. * phi / w.w) / 6.2831853;
  return min(fract(uStroke - u), fract(uStroke - 1. + u)) * uStrokeTime;
}

/* Beads in a jittered grid. xy is the lens slope, z how much bead covers the point. */
vec3 beads(vec2 g, float cell, vec2 stretch, float cover, float t) {
  vec2 q = g / (cell * stretch);
  vec2 id = floor(q);
  vec4 seed = fract(id.xyxy * vec4(.1031, .1030, .0973, .1099));
  seed += dot(seed, seed.wzxy + 33.33);
  vec4 jitter = fract((seed.xxyz + seed.yzzw) * seed.zywx);
  float r = jitter.x;
  if (r > cover) return vec3(0.);
  float grow = fract(r * 9. + t * (.10 + .16 * r));
  vec2 centre = .5 + (jitter.yz - .5) * .56;
  vec2 d = fract(q) - centre;
  float radius = (.13 + .30 * jitter.w) * smoothstep(0., .16, grow) * (1. - smoothstep(.9, 1., grow));
  float k = length(d * vec2(1., .82 + .25 * r)) / max(radius, .001);
  float on = 1. - smoothstep(.82, 1., k);
  return vec3(d / max(radius, .001) * on * k, on);
}

void main() {
  vec4 far = uUnproject * vec4(vUv * 2. - 1., 1., 1.);
  vec3 dir = far.xyz - far.w * uCam;
  vec3 n = cross(uGlassX, uGlassY);
  vec3 hit = uCam + dir * dot(uGlassOrigin - uCam, n) / dot(dir, n) - uGlassOrigin;
  vec2 g = vec2(dot(hit, uGlassX), dot(hit, uGlassY));

  float age = min(dryTime(g, uWiperA), dryTime(g, uWiperB));
  float wet = (age > 50. ? 1. : smoothstep(.05, 2.4, age) * .55) * (.18 + .82 * uSoaked);
  /* Airflow drags beads up the glass as speed builds. */
  if (wet < .001) {
    outColor = vec4(texture(uScene, vUv).rgb, 0.);
    return;
  }
  vec2 flow = g - vec2(0., uTime * uSpeed * .010);
  vec2 stretch = vec2(1., 1. + uSpeed * .020);
  float t = uTime;
  vec3 big = beads(flow, .030, stretch, wet * .60, t);
  vec3 mid = beads(flow + 3.3, .0145, stretch, wet * .85, t * 1.2);
  vec3 small = beads(g + 7.1, .0062, vec2(1.), wet * .95, t * .7);
  vec3 lens = big + mid * (1. - big.z) + small * (1. - big.z) * (1. - mid.z);

  vec2 offset = -lens.xy * vec2(.050, .075) * lens.z;
  vec3 clear = texture(uScene, vUv + offset).rgb;
  vec3 soft = texture(uBlur, vUv + offset * .5).rgb;
  float haze = wet * (age > 50. ? .46 : .10);
  vec3 c = mix(clear, clear * .78 + soft * .80 + uFogLow * .14, haze);
  float rim = lens.z * smoothstep(.35, 1., length(lens.xy));
  c *= 1. - .34 * rim;
  c += soft * lens.z * .30 + lens.z * smoothstep(.55, .95, -lens.y + lens.x * .3) * (soft * .8 + uFogLow * .35);
  outColor = vec4(c, 0.);
}
