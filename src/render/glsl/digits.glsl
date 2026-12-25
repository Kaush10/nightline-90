uniform sampler2D uCluster;
uniform vec4 uGauges; /* speed, gear, lit bars, signed boost */
uniform vec3 uInk;

/* Loose digits sit under the two screens on a 1024-unit sheet, 200 apart in two rows. */
vec3 digit(float n, vec2 p, vec2 footprint) {
  vec2 origin = vec2((mod(n, 5.) + .5) * 200., 800. + floor(n / 5.) * 192.);
  return uInk * textureLod(uCluster, (origin + p) / 1024., log2(max(1., max(footprint.x, footprint.y))) - .45).rgb;
}

/* A whole number, centred, standing on y = 0. Alpha says whether this is its ground. */
vec4 number(float n, vec2 q, vec2 footprint) {
  float count = 1. + step(10., n) + step(100., n), column = q.x / 108. + count * .5;
  if (column < 0. || column >= count || q.y < -146. || q.y > 18.) return vec4(0.);
  float place = count - 1. - floor(column);
  float scale = place > 1.5 ? 100. : place > .5 ? 10. : 1.;
  return vec4(digit(mod(floor(n / scale), 10.), vec2((fract(column) - .5) * 108., q.y), footprint), 1.);
}
