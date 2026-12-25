#include common
/* Three random numbers, then which job the ribbon does: 0 and 1 tear past the left and right doors, 2 streams off the car ahead. */
in vec4 iSeed;
uniform vec3 uCar;
uniform vec3 uCarFwd;
uniform vec3 uCarRight;
uniform vec4 uGusts; // seconds since the last near miss and how close it was, left then right
uniform vec4 uLead;
uniform vec3 uVelocity;
centroid out vec2 vUv;
centroid out vec3 vColor;

/* Dead straight, front to back, in the slot between the two cars. The closer the pass, the narrower the slot. */
vec3 torn(float z, float side, float close, vec3 up) {
  float lane = floor(iSeed.x * 11.), slot = mix(1.05, .34, close);
  return uCarFwd * z + uCarRight * side * (1.08 + slot * iSeed.y) + up * (.20 + .115 * lane + .03 * iSeed.z);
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
  vec3 up = normalize(cross(uCarRight, uCarFwd)), a, b, tint;
  float gain, width, y = position.y;
  bool gust = iSeed.w < 1.5;
  if (gust) {
    bool left = iSeed.w < .5;
    float side = left ? -1. : 1., age = left ? uGusts.x : uGusts.z, close = left ? uGusts.y : uGusts.w;
    // Each line stands still on the road while the car goes by, so it leaves at the speed the car is doing.
    float order = fract(iSeed.z * 7.13), late = age - order * mix(.07, .13, close), pace = 16. + .92 * length(uVelocity);
    float z = 9. + 5. * iSeed.z - late * pace, reach = mix(2.2, 5.6, close) * (.55 + .9 * iSeed.y);
    // A wide pass draws a few. A hair's breadth fills the slot with them.
    gain = step(order, .20 + .80 * close * close) * step(0., late) * smoothstep(-15., -7., z);
    a = torn(z - y * reach, side, close, up);
    b = torn(z - (y + .05) * reach, side, close, up);
    // Headlit rain for the most part, a smear of the other car's tail lamps, and white heat when paint all but touches.
    float kind = fract(iSeed.x * 91.7 + iSeed.y * 13.), blade = step(.86, kind) * smoothstep(.7, 1., close);
    tint = kind < .22 ? vec3(2.3, .16, .07) : mix(vec3(.62, .86, 1.16), vec3(1.2, 1.32, 1.45), close);
    tint = mix(tint, vec3(5.2, 4.1, 2.6), blade);
    gain *= mix(.62, 1.35, close);
    width = mix(.0065, .0095, iSeed.y) * (1. + 1.1 * blade);
  } else {
    float head = fract(uTime * (.55 + .3 * iSeed.y) + iSeed.z) * 2., t = clamp(head - y * .34, 0., 1.6);
    gain = uLead.w * 1.35 * smoothstep(0., .3, t) * smoothstep(1.6, 1.1, t);
    a = drawn(t, up);
    b = drawn(t + .012, up);
    width = .014 + .019 * iSeed.y;
    tint = vec3(.34, .72, 1.05);
  }
  if (gain <= .001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec3 at = uCar + a - uCam, side = normalize(cross(b - a, at) + vec3(1e-5));
  float far = length(at);
  // Fade what would cross the lens itself.
  gain *= gust ? smoothstep(.5, 2.4, far) : smoothstep(.6, 3.6, far);
  vUv = vec2(position.x, y);
  vColor = tint * gain;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at + side * position.x * clamp(width, far * uPixel * .8, far * .005)), 1.);
}
