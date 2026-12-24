precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uGain;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 c = texture(uSource, vUv).rgb * 4.;
  c += (texture(uSource, vUv + vec2(uTexel.x, 0.)).rgb + texture(uSource, vUv - vec2(uTexel.x, 0.)).rgb
      + texture(uSource, vUv + vec2(0., uTexel.y)).rgb + texture(uSource, vUv - vec2(0., uTexel.y)).rgb) * 2.;
  c += texture(uSource, vUv + uTexel).rgb + texture(uSource, vUv - uTexel).rgb
     + texture(uSource, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(uSource, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  outColor = vec4(c / 16. * uGain, 1.);
}
