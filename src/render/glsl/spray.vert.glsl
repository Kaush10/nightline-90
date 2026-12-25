#include common
/* tyre contact + strength, forward + speed, tail-lamp tint + size */
in vec4 iPos;
in vec4 iFwd;
in vec4 iTint;
in float iPhase;
out vec2 vUv;
flat out vec4 vColor;
flat out float vSeed;
/* where the road cuts through the puff, in its own height */
flat out float vRoad;

void main() {
  float cycle = uRainTime * 2.1 + iPhase;
  float life = fract(cycle);
  float born = floor(cycle);
  vec2 r = vec2(hash(vec2(born, iPhase * 91.)), hash(vec2(iPhase * 57., born))) - .5;
  float speed = iFwd.w;
  float age = life * iTint.w;
  vec3 right = normalize(cross(iFwd.xyz, vec3(0., 1., 0.)));
  float size = .08 + age * (.84 + speed * .015);
  float rise = .026 + age * (.87 + speed * .009 + r.y - .55 * life);
  vec3 at = iPos.xyz - iFwd.xyz * (age * (1. + speed * .145)) + right * r.x * (.09 + age * 1.85);
  at.y += rise;
  float dist = length(uCam - at);
  vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
  clip.xy += position.xy * vec2(1.34, .83) * size * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vUv = position.xy;
  vRoad = -min(1., rise / (.83 * size));
  vSeed = fract(iPhase * 13.7 + born * .37);
  float strength = iPos.w * smoothstep(0., .035, life) * sq(1. - life) * smoothstep(.7, 2.7, dist) * exp(-dist * .009);
  vec3 light = uFogLow * 1.9 + uLampColor * .12 + iTint.rgb * (1. - life) * .27;
  vColor = vec4(light, strength * uStorm);
  gl_Position = vColor.a < .002 ? vec4(2., 2., 2., 1.) : clip;
}
