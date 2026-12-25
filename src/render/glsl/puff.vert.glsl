#include common
/* Where and when it left, how fast and how big, then its colour and how long it lasts. A negative life is a flash. */
in vec4 iPos;
in vec4 iVel;
in vec4 iKind;
out vec2 vUv;
flat out vec4 vColor;
flat out float vSeed;
out float vHigh;
void main() {
  float age = uTime - iPos.w, life = age / abs(iKind.w);
  if (age < 0. || life >= 1.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  bool hot = iKind.w < 0.;
  float size = iVel.w * (hot ? .6 + life : 1. + 4.2 * sqrt(life));
  // Smoke gives up its speed to the air. A flash rides along with the car.
  vec3 at = iPos.xyz + iVel.xyz * (hot ? age : (1. - exp(-age * 2.6)) / 2.6);
  vec4 eye = vec4(mat3(viewMatrix) * (at - uCam), 1.);
  vUv = vec2(position.x, position.y * 2. - 1.);
  eye.xy += vUv * size;
  // It leaves half a metre up and thins out where it meets the road, with no line where the two cross.
  vHigh = at.y - iPos.y + .5 + (viewMatrix[1].x * vUv.x + viewMatrix[1].y * vUv.y) * size;
  vSeed = fract(iPos.w * 7.3 + iVel.w * 31.);
  float fade = sq(1. - life);
  vec3 lit = hot ? iKind.rgb * fade : iKind.rgb * (uFogLow * 5. + uLampColor * .34);
  vColor = vec4(lit, hot ? 0. : .5 * fade * smoothstep(0., .06, life));
  gl_Position = projectionMatrix * eye;
}
