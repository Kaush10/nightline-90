#include common
/* Three random numbers, then which job the ribbon does: 0 and 1 blow past the left and right doors, 2 streams off the car ahead. */
in vec4 iSeed;
uniform vec3 uCar;
uniform vec3 uCarFwd;
uniform vec3 uCarRight;
uniform vec4 uGusts;
uniform vec4 uLead;
uniform vec3 uStrip;
centroid out vec2 vUv;
centroid out vec3 vColor;

/* A gust curls round a line beside the car, coming in off the bumper and leaving past the tail. */
vec3 torn(float z, float side, vec3 up) {
  float turn = iSeed.x * 12.57 + z * .31, r = .26 + .92 * iSeed.y;
  return uCarFwd * z + uCarRight * side * (1.5 + r * cos(turn)) + up * (.86 + r * sin(turn) * .72);
}

/* A ribbon leaves the bumper ahead, dips, climbs the hood, then parts round the cabin and trails off the tail. */
vec3 drawn(float t, vec3 up) {
  float lean = iSeed.x * 2. - 1., wide = abs(lean), wave = sin(t * 8. + uTime * 7. + iSeed.z * 40.) * .06;
  vec3 from = uLead.xyz - uCar + uCarRight * lean * .85 - up * iSeed.y * .7;
  vec3 hood = uCarFwd * 1.5 + uCarRight * lean * 1.05 + up * (.98 + .12 * iSeed.y);
  if (t < 1.) return mix(from, hood, t) - up * .34 * sin(t * 3.14) + uCarRight * wave * t;
  float past = t - 1.;
  return hood - uCarFwd * past * 11. + uCarRight * (lean * .55 * smoothstep(0., .22, past) + wave)
    + up * mix(.52, -.10, smoothstep(.25, .7, wide)) * sin(min(past * 4.4, 1.57));
}

void main() {
  vec3 up = normalize(cross(uCarRight, uCarFwd)), a, b;
  float gain, width, y = position.y;
  if (iSeed.w < 1.5) {
    float side = iSeed.w * 2. - 1., age = iSeed.w < .5 ? uGusts.x : uGusts.z, strength = iSeed.w < .5 ? uGusts.y : uGusts.w;
    float late = age - iSeed.z * .16, z = 6.5 - late * 36., reach = 3. + 4.6 * iSeed.y;
    // A hair's breadth tears off more of them than a wide pass does.
    gain = strength * step(iSeed.x, .18 + .34 * strength) * smoothstep(0., .04, late) * smoothstep(.46, .22, late) * 1.05;
    a = torn(z - y * reach, side, up);
    b = torn(z - (y + .05) * reach, side, up);
    width = .012 + .019 * iSeed.z * iSeed.z;
  } else {
    float head = fract(uTime * (.55 + .3 * iSeed.y) + iSeed.z) * 2., t = clamp(head - y * .34, 0., 1.6);
    gain = uLead.w * 1.35 * smoothstep(0., .3, t) * smoothstep(1.6, 1.1, t);
    a = drawn(t, up);
    b = drawn(t + .012, up);
    width = .014 + .019 * iSeed.y;
  }
  if (gain <= .001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec3 at = uCar + a - uCam, side = normalize(cross(b - a, at) + vec3(1e-5));
  float far = length(at);
  // Fade what would cross the lens itself.
  gain *= smoothstep(iSeed.w < 1.5 ? 1.3 : .6, iSeed.w < 1.5 ? 4.2 : 3.6, far);
  vUv = vec2(position.x, y);
  vColor = (iSeed.w < 1.5 ? mix(vec3(.80, .92, 1.1), uStrip * .3, (iSeed.w < .5 ? uGusts.y : uGusts.w) * step(.45, iSeed.y)) : vec3(.34, .72, 1.05)) * gain;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at + side * position.x * clamp(width, far * uPixel * .8, far * .005)), 1.);
}
