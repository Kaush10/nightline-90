#include common
/* tyre contact + strength, forward + speed, tail-lamp power, height and place ahead of the tyre + size */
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
  float trail = age * (1. + speed * .145);
  vec3 at = iPos.xyz - iFwd.xyz * trail + right * r.x * (.09 + age * .9);
  at.y += rise;
  float dist = length(uCam - at);
  vec2 along = normalize((mat3(viewMatrix) * iFwd.xyz).xy + 1e-4);
  vec3 eye = mat3(viewMatrix) * (at + iFwd.xyz * dot(position.xy, along) * trail * .6 - uCam);
  eye.xy += position.xy * .83 * size;
  vUv = position.xy;
  vRoad = -min(1., rise / (.83 * size));
  vSeed = fract(iPhase * 13.7 + born * .37);
  float strength = iPos.w * smoothstep(0., .12, life) * (1. - life) * smoothstep(.7, 2.7, dist) * exp(-dist * .009);
  vec3 light = uFogLow * 1.9 + uLampColor * .2;
  light = mix(light, dot(light, vec3(.33)) * vec3(.88, 1., 1.14), .6);
  /* The tail lamps shine back through the wake, so from behind it burns red round each of them. */
  vec3 lamp = iPos.xyz + iFwd.xyz * iTint.z - at;
  lamp.y += iTint.y;
  float near = dot(lamp, lamp), through = max(dot(at - uCam, lamp), 0.) / (dist * sqrt(near));
  light += vec3(1., .055, .03) * iTint.x * (.12 + .9 * sq(sq(through))) / (.5 + 1.6 * near);
  /* So do beacons and a camera's flash, from any side. */
  light += 2. * spillLight(at, vec3(0.));
  /* Our own headlights whiten what they catch up with. */
  vec3 beam = at - uHeadPos;
  float lead = dot(beam, uHeadDir), reach = max(lead, 0.);
  if (dot(iPos.xyz - uHeadPos, uHeadDir) > 0.) strength *= max(smoothstep(0., 2., abs(lead + 2.2) - 2.2 - trail * .4), smoothstep(.9, 2.6, abs(dot(beam, uHeadRight))));
  beam -= uHeadDir * reach;
  light += vec3(.92, .98, 1.08) * .34 * uHeadPower * exp(-dot(beam, beam) / sq(1.4 + reach * .22) - reach * .035) * smoothstep(1., 7., reach);
  vColor = vec4(min(light, vec3(2.4)), strength * uStorm);
  gl_Position = vColor.a < .002 ? vec4(2., 2., 2., 1.) : projectionMatrix * vec4(eye, 1.);
}
