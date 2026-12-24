precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomGain;
uniform float uExposure;
uniform float uRush;
uniform float uShock;
uniform float uFadeOut;
uniform float uTime;
uniform float uAspect;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/* ACES filmic curve (Hill's fit of the RRT and ODT). */
vec3 aces(vec3 c) {
  const mat3 into = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 back = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  c = into * c;
  c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
  return clamp(back * c, 0., 1.);
}

void main() {
  vec2 fromCentre = vUv - vec2(.5, .46);
  float edge = dot(fromCentre, fromCentre) * 4.;
  vec3 c;
  float amount = uRush * smoothstep(.10, 1.3, edge) * .040 + uShock * .02;
  if (amount > .0004) {
    /* Radial smear towards the screen edge as speed builds. */
    float jitter = hash(gl_FragCoord.xy + fract(uTime) * 61.);
    c = vec3(0.);
    for (int i = 0; i < 6; i++) c += texture(uScene, vUv - fromCentre * amount * (float(i) + jitter) / 6.).rgb;
    c /= 6.;
    vec2 split = fromCentre * amount * .16;
    c.r = mix(c.r, texture(uScene, vUv + split).r, .5);
    c.b = mix(c.b, texture(uScene, vUv - split).b, .5);
  } else c = texture(uScene, vUv).rgb;
  c += texture(uBloom, vUv).rgb * uBloomGain;
  c *= uExposure * (1. - .40 * smoothstep(.35, 1.9, edge * mix(1., uAspect * .6, .3)));
  c = aces(c);
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c));
  c += (hash(gl_FragCoord.xy + fract(uTime * 7.) * 97.) - .5) * (.018 + 1. / 255.);
  outColor = vec4(c * uFadeOut, 1.);
}
