#include common
in vec2 vWave;
in float vImpact;
layout(location = 0) out vec4 outColor;

void main() {
  vec2 uv = vWave * vec2(.046, .33);
  float plume = texture(uNoise, uv - vec2(.046, .37) * uTime).r;
  float spray = texture(uNoise, uv * 2.7 - vec2(.14, .55) * uTime).g;
  // Droplets break up every edge, and there are more gaps between them the higher they fly.
  float drops = texture(uNoise, vWave * vec2(.41, 2.3) - vec2(.38, 1.5) * uTime).a - .5;
  float lip = plume + spray * .52 + drops * .5 - vWave.y;
  float veil = smoothstep(-.2, .8, lip) * (1. - smoothstep(.5, 1., vWave.y));
  float foam = smoothstep(.40, .92, spray + .2 * plume + drops * .6) * veil;
  float a = min((veil * .62 + foam * .40) * (.12 + .74 * uStorm) * vImpact, 1.);
  // Grey water, lit from the street lamp it goes up beside. They stand every 52 m from 23004, and the wall is measured from 23000.
  float lamp = exp(-sq((fract((vWave.x + 22.) / 52.) - .5) * 4.2));
  vec3 grey = mix(uFogLow, vec3(dot(uFogLow, vec3(.3333))), .55);
  vec3 lit = grey * (1.6 + 1.7 * foam) + uLampColor * (.05 + .30 * lamp) * (.30 + .70 * foam);
  outColor = vec4((lit + uFlash * vec3(.8, .9, 1.)) * a, a);
}
