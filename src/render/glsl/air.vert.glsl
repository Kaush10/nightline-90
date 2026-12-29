#include common
/* Three random numbers, then which job the line does: 0 and 1 tear past the left and right doors, 2 streams off the car ahead,
 * 3 is the rain and lamplight a boost drives through, and 4 is the fire in the pipes. */
in vec4 iSeed;
uniform vec4 uAir[7];
uniform mat4 uRoad;
#define uCar uAir[0].xyz
#define uPace uAir[0].w
#define uCarFwd uAir[1].xyz
#define uCarRight uAir[2].xyz
#define uGusts uAir[3]
#define uLead uAir[4]
#define uPipe(i) uAir[(i) + 5].xyz
#define uWind uAir[5].w
#define uBurn uAir[6].w
centroid out vec2 vUv;
centroid out vec3 vColor;

/* Dead straight, front to back, in the slot between the two cars. The closer the pass, the narrower the slot. */
vec3 torn(float z, float side, float close) {
  float lane = floor(iSeed.x * 11.), slot = mix(1.05, .34, close);
  return mat3(uRoad) * vec3(side * (1.08 + slot * iSeed.y), .20 + .115 * lane + .03 * iSeed.z, -z);
}

/* Straight off the corners of the car ahead and back down the flanks of this one. */
vec3 drawn(float t, vec3 up) {
  float side = iSeed.x < .5 ? -1. : 1., high = fract(iSeed.y * 7.3 + iSeed.z);
  vec3 from = uLead.xyz - uCar + uCarRight * side * .84 - up * (.15 + .7 * high);
  vec3 to = uCarRight * side * (1.2 + .5 * iSeed.y) + up * (.2 + .8 * high) - uCarFwd * 8.;
  return mix(from, to, t);
}

/* Down both sides of the car, from well ahead to behind the lens, wider apart the higher they fly. */
vec3 blown(float z, vec3 up) {
  float side = iSeed.x < .5 ? -1. : 1., high = fract(iSeed.x * 37.1 + iSeed.y * 5.7);
  return uCarFwd * z + uCarRight * side * (1.35 + 1.1 * high + 2.6 * iSeed.y) + up * (.16 + 2.7 * high * high);
}

void main() {
  vec3 up = normalize(cross(uCarRight, uCarFwd)), a, b, tint;
  // `gain` is the whole line's, and drops it when there is nothing to see. `fade` runs along it.
  float gain, width, fade = 1., most = .005, y = position.y;
  if (iSeed.w < 1.5) {
    bool left = iSeed.w < .5;
    float side = left ? -1. : 1., age = left ? uGusts.x : uGusts.z, close = left ? uGusts.y : uGusts.w;
    // Each line stands still on the road while the car goes by, so it leaves at the speed the car is doing.
    float order = fract(iSeed.z * 7.13), late = age - order * mix(.07, .13, close), pace = 16. + .92 * uPace;
    float z = 9. + 5. * iSeed.z - late * pace, reach = mix(1.8, 4.2, close) * (.55 + .9 * iSeed.y);
    // A wide pass draws a few. A hair's breadth fills the slot with them.
    gain = step(order, .20 + .80 * close * close) * smoothstep(0., .035, late) * (1. - smoothstep(.4, .5, age)) * smoothstep(-15., -7., z);
    a = torn(z - y * reach, side, close);
    b = torn(z - (y + .05) * reach, side, close);
    // Headlit rain for the most part, a smear of the other car's tail lamps, and white heat when paint all but touches.
    float kind = fract(iSeed.x * 91.7 + iSeed.y * 13.), blade = step(.95, kind) * smoothstep(.7, 1., close);
    tint = kind < .22 ? vec3(2.3, .16, .07) : mix(vec3(.62, .86, 1.16), vec3(1.2, 1.32, 1.45), close);
    tint = mix(tint, vec3(5.2, 4.1, 2.6), blade);
    gain *= mix(.62, 1.1, close);
    width = mix(.0065, .0095, iSeed.y) * (1. + 1.1 * blade);
  } else if (iSeed.w < 2.5) {
    float t = fract(uTime * (1.1 + .6 * iSeed.y) + iSeed.z) * 1.3 - y * .22;
    gain = uLead.w * 1.1;
    fade = smoothstep(0., .2, t) * (1. - smoothstep(.8, 1., t));
    a = drawn(t, up);
    b = drawn(t + .012, up);
    width = .007 + .008 * iSeed.y;
    tint = vec3(.12, .15, .19) + uLampColor * .55;
  } else if (iSeed.w < 3.5) {
    // They hang in the air while the car drives on into them, and draw out as the boost swells.
    float z = 30. - 48. * fract(uTime * (1.35 + .55 * iSeed.z) + iSeed.y * 9.1), reach = mix(1.6, 5.2, iSeed.z) * (.35 + .65 * uWind);
    gain = uWind * (1. - smoothstep(18., 30., z)) * smoothstep(-18., -7., z) * mix(.35, .9, iSeed.z);
    a = blown(z - y * reach, up);
    b = blown(z - (y + .05) * reach, up);
    width = .006 + .006 * iSeed.z;
    // Mostly rain lit by the street lamps. One in four has caught the driver's own colour.
    tint = fract(iSeed.x * 53.3) < .25 ? uStrip * .07 : vec3(.10, .12, .15) + uLampColor * .60;
  } else {
    // A short tongue of flame, white at the root, that shivers and burns away to a point.
    float core = step(.62, iSeed.z), flick = 1. - .18 * uWind * (1. + sin(uTime * (70. + 40. * iSeed.y) + iSeed.x * 40.));
    float reach = mix(.85, .45, core) * (.45 + .55 * iSeed.y) * uBurn * flick;
    vec3 root = uPipe(iSeed.x < .5 ? 0 : 1);
    root.xy += (vec2(fract(iSeed.x * 71.3), fract(iSeed.y * 43.9)) - .5) * vec2(.15, .04);
    a = uCarRight * root.x + up * root.y + uCarFwd * (root.z - y * reach);
    b = a - uCarFwd * .05;
    gain = uBurn * flick;
    fade = smoothstep(0., .3, y);
    width = mix(.050, .028, core) * (1. - .85 * y);
    most = .02;
    tint = core > 0. ? vec3(1.7, 1.6, 1.8) : uStrip * .20;
  }
  if (gain <= .001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec3 at = uCar + a - uCam, to = uCar + b - uCam;
  if (iSeed.w < 1.5 && fract(iSeed.z * 41.3) < .34) {
    // One in three is seen in the wet road instead, where the eye finds its image: wider and fainter.
    up = uRoad[1].xyz;
    float lens = dot(uCam - uCar, up), ha = dot(a, up), hb = dot(b, up);
    if (lens <= 0.) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }
    at = (at - 2. * ha * up) * (lens / (lens + ha)) + up * .02;
    to = (to - 2. * hb * up) * (lens / (lens + hb)) + up * .02;
    gain *= .35;
    width *= 2.2;
  }
  vec3 side = normalize(cross(to - at, at) + vec3(1e-5));
  float far = length(at);
  // Fade what would cross the lens itself.
  gain *= iSeed.w < 1.5 ? smoothstep(.5, 2.4, far) : smoothstep(.6, 3.6, far);
  vUv = vec2(position.x, y);
  vColor = tint * gain * fade;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (at + side * position.x * min(max(width, far * uPixel * .8), far * most)), 1.);
}
