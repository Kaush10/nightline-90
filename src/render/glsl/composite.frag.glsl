#include common
#ifdef WINDSHIELD
#include glass
#endif
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomGain;
uniform float uExposure;
uniform float uRush;
uniform float uShock;
uniform vec4 uPost[1];
#define uImpact uPost[0].xyz
uniform float uFadeOut;
uniform float uAspect;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

/* ACES filmic curve (Hill's fit of the RRT and ODT). */
vec3 aces(vec3 c) {
  const mat3 into = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 back = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  c = into * c;
  c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
  return clamp(back * c, 0., 1.);
}

// Resolve short edges in linear light. Follow the tangent on high-contrast
// diagonals, retaining fine strokes and stationary horizontal instruments.
vec3 resolve(vec2 uv, vec2 pixel) {
  vec3 c = texture(uScene, uv).rgb;
  if (uOutputScale > 1.) {
    // Reconstruct detail along the more continuous axis. Limit the correction
    // at emissive edges so a lamp never draws a dark outline on the asphalt.
    vec3 l = texture(uScene, uv - vec2(pixel.x, 0.)).rgb;
    vec3 r = texture(uScene, uv + vec2(pixel.x, 0.)).rgb;
    vec3 t = texture(uScene, uv + vec2(0., pixel.y)).rgb;
    vec3 b = texture(uScene, uv - vec2(0., pixel.y)).rgb;
    vec3 weights = vec3(.25, .65, .10);
    float dx = dot(abs(r - l), weights), dy = dot(abs(t - b), weights);
    vec3 low = .5 * mix(l + r, t + b, (dx + .01) / (dx + dy + .02));
    vec3 limit = c * .18 + .001;
    c += clamp(.46 * (c - low), -limit, limit);
  } else {
    float luma = dot(c, vec3(.25, .65, .10));
    vec2 gradient = vec2(dFdx(luma), dFdy(luma));
    float strength = dot(gradient, gradient);
    if (strength >= .045 * (luma + .035) * (luma + .035)) {
      vec2 tangent = vec2(-gradient.y, gradient.x) * inversesqrt(strength) * pixel;
      vec3 pair = texture(uScene, uv + tangent * .67).rgb + texture(uScene, uv - tangent * .67).rgb;
      c = mix(c, pair * .5, .56);
    }
  }
  return c;
}

void main() {
  vec2 fromCentre = vUv - vec2(.5, .46);
  float edge = dot(fromCentre, fromCentre) * 4.;
  vec3 c;
  vec2 uv = vUv;
#ifdef WINDSHIELD
  float transmission;
  vec3 flare;
  windshield(uv, transmission, flare);
#endif
  float amount = uRush * smoothstep(.10, 1.3, edge) * .040 + uShock * .02;
  vec2 spread = fromCentre * amount;
  float grain = hash(gl_FragCoord.xy + fract(uTime * 7.) * 97.);
  vec2 pixels = spread / uInvSize;
  float span2 = dot(pixels, pixels);
  if (span2 > 25.) {
    /* Radial smear towards the screen edge as speed builds. Ordered steps, so the taps blend instead of sparkling. */
    float step4 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    c = vec3(0.);
    for (int i = 0; i < 4; i++) c += texture(uScene, uv - spread * ((float(i) + step4) * .25)).rgb;
    c *= .25;
  } else if (span2 > 1.) {
    c = (texture(uScene, uv - spread * .25).rgb + texture(uScene, uv - spread * .75).rgb) * .5;
  } else c = resolve(uv - spread * .5, uInvSize);
  if (uImpact.z > .004) {
    // Red and blue part from where the smear left them, or speed would pull them further still.
    vec2 at = uv - spread * .5, split = (uImpact.xy * .55 + fromCentre) * uImpact.z * .008;
    vec2 fringe = vec2(texture(uScene, at + split).r, texture(uScene, at - split).b) - texture(uScene, at).rb;
    c.rb = max(c.rb + fringe, 0.);
  }
  c += texture(uBloom, uv).rgb * uBloomGain;
#ifdef WINDSHIELD
  c = c * transmission + flare;
#endif
  c *= uExposure * (1. - .40 * smoothstep(.35, 1.9, edge * mix(1., uAspect * .6, .3)));
  // Compress bright sources by a common factor to preserve lamp colour through the shoulder.
  float peak = max(c.r, max(c.g, c.b));
  float excess = max(peak - 1.15, 0.);
  c *= (peak - excess + excess / (1. + .105 * excess)) / max(peak, .00001);
  c = aces(c);
  // Print stock: cool in the shadows, warm where the lamps are.
  float tone = dot(c, vec3(.25, .65, .10));
  c *= mix(vec3(.90, .985, 1.13), vec3(1.025, 1., .955), smoothstep(.0, .22, tone));
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c));
  c += (grain - .5) * (.018 + 1. / 255.);
  outColor = vec4(c * uFadeOut, 1.);
}
