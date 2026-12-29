#include common
/* Where and when it broke off, how fast and how big, then the road under it, how long it lies there, what it is, and a random number.
   What it is: 0 black plastic, 1 painted metal, 2 glass. */
in vec4 iPos;
in vec4 iVel;
in vec4 iKind;
uniform vec4 uTint;
flat out vec4 vColor;
out vec2 vUv;
void main() {
  float age = uTime - iPos.w, life = age / iKind.y;
  if (age < 0. || life >= 1.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  // One long arc, one short bounce, then it skids to a stop.
  const float G = 9.8;
  float drop = max(iPos.y - iKind.x, 0.), land = (iVel.y + sqrt(iVel.y * iVel.y + 2. * G * drop)) / G;
  float hop = .34 * (G * land - iVel.y), rest = land + 2. * hop / G, air = min(age, land), after = clamp(age - land, 0., rest - land);
  vec3 at = iPos.xyz + iVel.xyz * (air + (1. - exp(-2.4 * (age - air))) / 2.4);
  at.y = age < land ? iPos.y + iVel.y * age - .5 * G * age * age : iKind.x + hop * after - .5 * G * after * after;
  // It tumbles in the air and lies flat on the road.
  float seed = iKind.w, tumble = (air + .5 * after) * (9. + 22. * seed), flat2 = smoothstep(land, rest + .01, age);
  vec3 axis = normalize(vec3(sin(seed * 40.), .35, cos(seed * 40.)));
  vec3 p = vec3(position.x, 0., (position.y * 2. - 1.) * (.35 + .9 * fract(seed * 7.))) * iVel.w;
  p.x *= 1. + .8 * p.z / iVel.w;
  float c = cos(tumble * (1. - flat2)), s = sin(tumble * (1. - flat2));
  vec3 turned = p * c + cross(axis, p) * s + axis * dot(axis, p) * (1. - c);
  vec3 N = normalize(vec3(0., 1., 0.) * c + cross(axis, vec3(0., 1., 0.)) * s + axis * axis.y * (1. - c));
  at += turned + vec3(0., .012, 0.);
  vec3 V = normalize(uCam - at), R = reflect(-V, N);
  float glint = pow(abs(dot(N, normalize(V + vec3(0., 1., 0.)))), 40.);
  vec3 base = iKind.z < .5 ? vec3(.02) : iKind.z < 1.5 ? uTint.rgb * .8 + .01 : vec3(.05, .07, .08);
  vec3 light = ambient(abs(N.y)) + uLampColor * .5 * abs(N.y);
  vec3 shine = skyColor(vec3(R.x, abs(R.y), R.z)) * .35 + uLampColor * glint * (iKind.z > 1.5 ? 9. : 2.);
  float gone = 1. - smoothstep(.82, 1., life);
  vColor = vec4((base * light + shine * (iKind.z > .5 ? 1. : .3)) * gone, gone * (iKind.z > 1.5 ? .45 : 1.));
  vUv = position.xy;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at - uCam), 1.);
}
