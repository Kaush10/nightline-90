#include common

in vec2 vUv;
flat in vec3 vColor;
in float vAlong;
flat in vec3 vGeom;
in vec3 vWorld;

layout(location = 0) out vec4 outColor;

#ifdef PILLAR
void main() {
  float camH = vGeom.x, h = vGeom.y, D = vGeom.z;
  float t = clamp(vAlong, .001, .999);
  float eyeRun = t * D, lampRun = (1. - t) * D;
  /* How far the water has to tilt to send this light to the eye, against a rippled film. */
  float tilt = .5 * atan((h * eyeRun - camH * lampRun) / (eyeRun * lampRun + camH * h));
  vec2 n = texture(uNoise, vec2(vWorld.x + vWorld.z, vWorld.x - vWorld.z) * .055 + uTime * vec2(.021, -.017)).rg;
  float rough = .052 + .030 * n.g;
  float lobe = 1. / (1. + sq(tilt / rough));
  lobe *= lobe;
  float sheen = .16 / (1. + sq(tilt / (rough * 3.6)));
  float wobble = (n.r - .5) * .55;
  float u = vUv.x + wobble;
  float body = exp(-u * u * 2.6);
  float grazing = 1. - camH * inversesqrt(camH * camH + eyeRun * eyeRun);
  float glancing = .05 + .95 * sq(sq(grazing)) * grazing;
  float ends = smoothstep(0., .08, vUv.y) * (1. - smoothstep(.9, 1., vUv.y));
  float broken = .55 + .9 * smoothstep(.3, .75, n.g + n.r * .35);
  float a = (lobe * broken + sheen) * body * glancing * ends;
  outColor = vec4(vColor * a * .30, 0.);
}
#else
void main() {
  float r = length(vUv);
  float core = vGeom.x;
  /* Light scattered by the mist falls off with the square of the distance from the lamp. */
  float glow = .0011 / (r * r + .0045) + .022 * exp(-r * 4.2);
  /* Up close the lamp model itself glows and there is little mist in between. Far off, this is all there is. */
  float dist = vGeom.y;
  glow *= .16 + .84 * smoothstep(4., 60., dist);
  float hot = smoothstep(core * .9 + .010, core * .2, r) * 1.4 * smoothstep(45., 140., dist);
  /* Rain below a lamp catches the light as a soft falling cone. */
  float below = max(-vUv.y, 0.);
  float width = .10 + below * .52;
  float cone = vAlong * exp(-sq(vUv.x / width) * 1.3) * exp(-below * 1.35) * smoothstep(-.03, .10, -vUv.y) * .030 * smoothstep(12., 75., dist);
  cone *= .80 + .40 * texture(uNoise, vec2(vUv.x * 1.3 + vGeom.z * 9., vUv.y * .05 + uTime * .55)).a;
  float edge = smoothstep(1., .55, r) + vAlong * smoothstep(1.65, 1.1, r) * (1. - smoothstep(1., .55, r));
  outColor = vec4(vColor * (glow * smoothstep(1., .5, r) + hot + cone * edge), 0.);
}
#endif
