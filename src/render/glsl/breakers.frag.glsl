#include common
in vec2 vWave;
in float vImpact;
layout(location = 0) out vec4 outColor;

void main() {
  vec2 uv = vWave * vec2(.046, .33);
  float plume = texture(uNoise, uv - vec2(.046, .37) * uTime).r;
  float spray = texture(uNoise, uv * 2.7 - vec2(.14, .55) * uTime).g;
  float lip = plume + spray * .52 - vWave.y;
  float veil = smoothstep(-.16, .48, lip) * (1. - smoothstep(.63, 1., vWave.y));
  float foam = smoothstep(.48, .77, spray + .2 * plume) * veil;
  float a = (veil * .55 + foam * .42) * (.12 + .74 * uStorm) * vImpact;
  outColor = vec4((uFogLow * (1.85 + 2.3 * foam) + uFlash) * a, a);
}
