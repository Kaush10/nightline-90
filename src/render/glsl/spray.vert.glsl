#include common
/* tyre position + strength, forward + speed, tail-lamp tint + size */
in vec4 iPos;
in vec4 iFwd;
in vec4 iTint;
in float iPhase;
uniform vec3 uLampColor;
out vec2 vUv;
flat out vec4 vColor;
flat out float vSeed;

/* A looping plume: each puff is born at the tyre, thrown back, spreads and thins. */
void main() {
  float life = fract(uTime * 1.55 + iPhase);
  float born = floor(uTime * 1.55 + iPhase);
  vec2 r = vec2(hash(vec2(born, iPhase * 91.)), hash(vec2(iPhase * 57., born))) - .5;
  float speed = iFwd.w;
  vec3 back = -iFwd.xyz * (life * (1.6 + speed * .13) * iTint.w);
  vec3 right = normalize(cross(iFwd.xyz, vec3(0., 1., 0.)));
  float rise = (.25 + sqrt(life) * (.30 + speed * .008)) * iTint.w;
  vec3 at = iPos.xyz + back + right * r.x * (.7 + life * 1.9) * iTint.w + vec3(0., rise * (.55 + r.y), 0.);
  vec3 toCam = uCam - at;
  float dist = length(toCam);
  float size = (.34 + life * (.9 + speed * .016)) * iTint.w;
  vec4 clip = projectionMatrix * viewMatrix * vec4(at, 1.);
  /* Sit on the road instead of sinking into it. */
  clip += projectionMatrix * viewMatrix * vec4(0., size * .55, 0., 0.);
  clip.xy += position.xy * vec2(1.25, 1.) * size * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vUv = position.xy;
  vSeed = fract(iPhase * 13.7 + born * .37);
  float strength = iPos.w * smoothstep(0., .08, life) * pow(1. - life, 1.5) * smoothstep(1.2, 4.5, dist) * exp(-dist * .006);
  vec3 light = uFogLow * 2.1 + uLampColor * .12 + iTint.rgb * (1. - life) * .55;
  vColor = vec4(light, strength * (.44 + .74 * uStorm));
  gl_Position = strength < .002 ? vec4(2., 2., 2., 1.) : clip;
}
