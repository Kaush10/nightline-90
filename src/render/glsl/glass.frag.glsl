#include common
#include reflection

uniform sampler2D uScene;
uniform sampler2D uBlur;
uniform vec4 uFilm[48]; // 192 swept sectors
uniform sampler2D uDrops;
uniform mat4 uUnproject;
uniform vec3 uGlassOrigin;
uniform vec3 uGlassX;
uniform vec3 uGlassY;
uniform vec4 uWiperA;
uniform vec4 uWiperB;
uniform vec4 uWater; // sweep, outside film, truck wash, motor speed
uniform float uFlow;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

/* Read the last pass of the blade. The unswept edges retain their own film. */
void blade(vec2 g, vec4 w, inout float wet, inout float ridge) {
  vec2 d = g - w.xy;
  float r2 = dot(d, d);
  if (d.y <= 0. || d.x <= 0. || r2 > sq(w.z) || r2 < sq(.06 * w.z)) return;
  float angle = atan(d.y, d.x) / w.w;
  if (angle >= 1.) return;
  int bin = int(angle * float(uFilm.length() * 4));
  wet = min(wet, uFilm[bin / 4][bin % 4]);
  float gap = abs(angle - uWater.x) * sqrt(r2);
  ridge = max(ridge, 1. - smoothstep(.005, .014, gap));
}

vec3 beads(vec2 uv, float wet) {
  vec4 sampleDrop = textureLod(uDrops, uv, 0.);
  float mask = sampleDrop.b * smoothstep(sampleDrop.a, sampleDrop.a + .11, wet);
  return vec3(sampleDrop.rg * 2. - 1., 1.) * mask;
}

void main() {
  vec4 far = uUnproject * vec4(vUv * 2. - 1., 1., 1.);
  vec3 dir = far.xyz - far.w * uCam;
  vec3 n = cross(uGlassX, uGlassY);
  vec3 hit = dir * (dot(uGlassOrigin - uCam, n) / dot(dir, n)) - (uGlassOrigin - uCam);
  vec2 g = vec2(dot(hit, uGlassX), dot(hit, uGlassY));
  vec3 ray = normalize(dir);
  vec3 ghost = textureLod(uDistrict, reflect(ray, n), 2.).rgb * (.017 + .034 * sq(1. - abs(dot(ray,n))));
  if (uWater.y < .002) {
    outColor = vec4(texture(uScene, vUv).rgb + ghost, 0.);
    return;
  }
  float wet = uWater.y, ridge = 0.;
  blade(g, uWiperA, wet, ridge);
  blade(g, uWiperB, wet, ridge);
  ridge *= uWater.y * uWater.w;
  // Surface tension pins fine beads. Airflow draws the larger drops into trails.
  vec3 fine = beads(g * vec2(2.13, 1.87), wet);
  vec2 flow = vec2(g.x - .06 * g.y, g.y - uFlow);
  vec3 large = beads(flow * vec2(1.26, .87), wet * (.75 + uWater.z * .36));
  vec3 lens = large + fine * (1. - large.z);
  vec2 offset = -lens.xy * vec2(.019, .028) + vec2(.001,.003) * ridge;
  vec3 clear = texture(uScene, vUv + offset).rgb;
  vec3 soft = texture(uBlur, vUv + offset * .6).rgb;
  float rim = dot(lens.xy, lens.xy);
  float glint = max(0., dot(lens.xy, vec2(.42, -.88)));
  float haze = wet * (.07 + .26 * uWater.z);
  vec3 c = mix(clear, soft, haze) * (1. - .45 * rim);
  c += (soft + uFogLow) * (.17 * lens.z + .40 * ridge + 1.35 * glint * glint);
  outColor = vec4(c + ghost * (1. + 3. * rim), 0.);
}
