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
  // Approximate the half-angle sine over the narrow specular lobe.
  float rise = h * eyeRun - camH * lampRun, run = eyeRun * lampRun + camH * h;
  float rise2 = rise * rise;
  vec2 uv = vec2(vWorld.x + vWorld.z, vWorld.x - vWorld.z) * .055;
  vec2 n = textureLod(uNoise, uv, min(5., eyeRun * .026)).rg;
  float rough = .022 + .036 * n.g + .006 * uStorm;
  float slope2 = .25 * rise2 / ((run * run + .66 * rise2) * sq(rough));
  float lobe = 1. / sq(1. + slope2);
  float sheen = .105 / (1. + slope2 / 12.96);
  float wobble = (n.r - .5) * .55;
  float u = vUv.x + wobble;
  float body = exp(-u * u * 3.5);
  float spine = body * body * body;
  float grazing = 1. - camH * inversesqrt(camH * camH + eyeRun * eyeRun);
  float glancing = .05 + .95 * sq(sq(grazing)) * grazing;
  float ends = smoothstep(0., .08, vUv.y) * (1. - smoothstep(.9, 1., vUv.y));
  float broken = .32 + 1.16 * smoothstep(.33, .82, n.g + n.r * .24);
  float a = (lobe * broken * (body + .64 * spine) + sheen * body) * glancing * ends * (1. - smoothstep(.90, 1.24, abs(vUv.x)));
  outColor = vec4(vColor * a * .19, 0.);
}
#else
void main() {
  float r = length(vUv);
  float core = vGeom.x;
  /* Light scattered by the mist falls off with the square of the distance from the lamp. */
  float glow = .00068 / (r * r + .006) + .013 * exp(-r * 4.2);
  /* Up close the lamp model itself glows and there is little mist in between. Far off, this is all there is. */
  float dist = vGeom.y;
  glow *= .16 + .84 * smoothstep(4., 60., dist);
  float hot = (1. - smoothstep(core * .2, core * .9 + .010, r)) * .72 * smoothstep(60., 180., dist);
  /* Rain below a lamp catches the light as a soft falling cone. */
  float edge = 1. - smoothstep(.5, 1., r);
  if (vAlong == 0.) {
    outColor = vec4(vColor * (glow * edge + hot), 0.);
    return;
  }
  float below = max(-vUv.y, 0.);
  float width = .10 + below * .52;
  float cone = vAlong * exp(-sq(vUv.x / width) * 1.3) * exp(-below * 1.35) * smoothstep(-.03, .10, -vUv.y) * (.008 + .012 * uStorm) * smoothstep(12., 75., dist);
  cone *= .80 + .40 * texture(uNoise, vec2(vUv.x * 1.3 + vGeom.z * 9., vUv.y * .05 + uTime * .55)).a;
  float coneEdge = 1. - smoothstep(1.1, 1.65, r);
  outColor = vec4(vColor * (glow * edge + hot + cone * coneEdge), 0.);
}
#endif
