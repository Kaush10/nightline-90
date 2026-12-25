uniform highp samplerCube uDistrict;
uniform highp sampler2D uDepth;
uniform sampler2D uBlur;
uniform vec4 uFilm[48]; // 192 swept sectors
uniform sampler2D uDrops;
in vec3 vDir;
in vec3 vPane;
flat in vec3 vGlassNormal;
uniform vec4 uWiperA;
uniform vec4 uWiperB;
uniform vec4 uWater; // sweep, outside film, truck wash, motor speed
uniform float uFlow;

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

void windshield(inout vec2 uv, out float transmission, out vec3 flare) {
  transmission = 1.;
  flare = vec3(0.);
  if (textureLod(uDepth, uv, 0.).r <= .25) return;
  vec3 n = vGlassNormal, ray = normalize(vDir);
  vec3 ghost = textureLod(uDistrict, reflect(ray, n), 2.).rgb * (.017 + .034 * sq(1. - abs(dot(ray,n))));
  if (uWater.y < .002) {
    flare = ghost;
    return;
  }
  vec2 g = vPane.xy / vPane.z;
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
  vec3 soft = textureLod(uBlur, uv + offset * .6, 0.).rgb;
  uv += offset;
  float rim = dot(lens.xy, lens.xy);
  float glint = max(0., dot(lens.xy, vec2(.42, -.88)));
  float haze = wet * (.04 + .18 * uWater.z);
  transmission = (1. - haze) * (1. - .63 * rim);
  flare = soft * haze * (1. - .63 * rim) + ghost * (1. + 3. * rim);
  flare += (soft + uFogLow) * (.11 * lens.z + .48 * ridge + 1.95 * glint * glint);
}
