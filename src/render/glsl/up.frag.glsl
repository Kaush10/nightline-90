precision highp float;
uniform sampler2D uSource;
uniform vec4 uDown[1];
#define uTexel uDown[0].xy
in vec2 vUv;
layout(location = 0) out vec4 outColor;
void main() {
  /* Pair the four source texels per axis touched by the bilinear 1:2:1 tent.
     At phase f their weights are (1-f, 2-f, 1+f, f) / 4. Each pair is one tap,
     placed between its texels by their share of the pair and weighted by its sum. */
  vec2 p = vUv / uTexel - .5, f = fract(p), centre = floor(p) + .5;
  vec2 near = 3. - 2. * f, far = 1. + 2. * f;
  vec2 lo = (centre - 1. + (2. - f) / near) * uTexel;
  vec2 hi = (centre + 1. + f / far) * uTexel;
  vec3 c = (texture(uSource, lo).rgb * near.x + texture(uSource, vec2(hi.x, lo.y)).rgb * far.x) * near.y
         + (texture(uSource, vec2(lo.x, hi.y)).rgb * near.x + texture(uSource, hi).rgb * far.x) * far.y;
  outColor = vec4(c * (2.23 / 16.), 1.);
}
