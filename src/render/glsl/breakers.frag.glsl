#include common
in vec2 vWave;
layout(location = 0) out vec4 outColor;

void main() {
  vec2 uv = vWave * vec2(.046, .33);
  float plume = texture(uNoise, uv - vec2(.046, .37) * uTime).r;
  float spray = texture(uNoise, uv * 2.7 - vec2(.14, .55) * uTime).g;
  float a = smoothstep(.16, .72, plume + spray * .6 - vWave.y) * (.28 + uStorm * .47);
  outColor = vec4((uFogLow * 2. + uFlash) * a, a);
}
