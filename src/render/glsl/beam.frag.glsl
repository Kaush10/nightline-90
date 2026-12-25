#include common
in vec3 vAt;
layout(location = 0) out vec4 outColor;
void main() {
  // Drivers look along the beam, so add up slices across it, closer together near the lamps.
  vec3 ray = normalize(vAt), lamps = uHeadPos - uCam, up = cross(uHeadRight, uHeadDir);
  float along = dot(ray, uHeadDir), start = dot(lamps, uHeadDir), sum = 0.;
  if (along < .1) discard;
  float jitter = texture(uNoise, gl_FragCoord.xy / 256.).b;
  for (int i = 0; i < 9; i++) {
    float k = (float(i) + jitter) / 9., reach = k * k * 42.;
    vec3 off = ray * ((start + reach) / along) - lamps;
    vec2 q = vec2(abs(dot(off, uHeadRight)) - .72, dot(off, up)) / (.09 + reach * vec2(.17, .11));
    sum += exp(-dot(q, q)) * sq(1. - k) * (.12 + k);
  }
  float drops = texture(uNoise, vec2(vAt.x + vAt.z, vAt.y * 2.6 + uTime * 5.) * .19).a;
  outColor = vec4(vec3(.74, .87, 1.1) * sum * (.6 + .8 * drops) * (uHeadPower - 1.25) * .085, 0.);
}
