precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uGain;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
void main() {
  /* Pair the four source texels per axis touched by the bilinear 1:2:1 tent.
     At phase f their weights are (1-f, 2-f, 1+f, f) / 4. */
  vec2 p = vUv / uTexel - .5;
  vec2 lo = (p - .5 * fract(p)) * uTexel;
  vec2 hi = lo + 1.5 * uTexel;
  vec3 c = texture(uSource, lo).rgb + texture(uSource, hi).rgb
         + texture(uSource, vec2(lo.x, hi.y)).rgb + texture(uSource, vec2(hi.x, lo.y)).rgb;
  outColor = vec4(c * (.25 * uGain), 1.);
}
