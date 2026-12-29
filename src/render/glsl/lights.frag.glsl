#include common

in vec2 vUv;
flat in vec3 vColor;
#ifdef PILLAR
in float vAlong;
flat in vec4 vGeom;
in vec3 vWorld;
#else
flat in vec4 vGeom;
flat in float vCone;
in float vAbove;
#endif

layout(location = 0) out vec4 outColor;

#ifdef PILLAR
void main() {
  float camH = vGeom.x, h = vGeom.y, D = vGeom.z, raked = vGeom.w;
  float t = clamp(vAlong, .001, .999);
  float eyeRun = t * D, lampRun = (1. - t) * D;
  /* How far the water has to tilt to send this light to the eye, against a rippled film. */
  // Approximate the half-angle sine over the narrow specular lobe.
  float rise = h * eyeRun - camH * lampRun, run = eyeRun * lampRun + camH * h;
  float rise2 = rise * rise;
  vec2 uv = vec2(vWorld.x + vWorld.z, vWorld.x - vWorld.z) * .055;
  vec2 n = textureLod(uNoise, uv, min(5., eyeRun * .026)).rg;
  float rough = .022 + .036 * n.g + .006 * uStorm + .075 * raked;
  float slope2 = .25 * rise2 / ((run * run + .66 * rise2) * sq(rough));
  // Close to the lamp the ripples all lean its way, so the streak trails off slowly up to the bumper.
  if (rise > 0.) slope2 *= 1. - .93 * raked;
  float lobe = 1. / sq(1. + slope2);
  float sheen = .105 / (1. + slope2 / 12.96);
  float wobble = (n.r - .5) * .55;
  float u = vUv.x + wobble;
  float body = exp(-u * u * 3.5);
  float spine = sq(sq(body));
  float grazing = 1. - camH * inversesqrt(camH * camH + eyeRun * eyeRun);
  float glancing = .05 + .24 * raked + .95 * sq(sq(grazing)) * grazing;
  float ends = smoothstep(0., .08 + .42 * raked, vUv.y) * (1. - smoothstep(.9 - .3 * raked, 1., vUv.y));
  float broken = mix(.18, .55, raked) + 1.42 * smoothstep(.42, .78, n.g + n.r * .24);
  float a = (lobe * broken * (body + 1.35 * spine) + sheen * body) * glancing * ends * (1. - smoothstep(.90, 1.24, abs(vUv.x)));
  vec3 color = vColor * a * .19;
  // Brakes held over a puddle right behind the car would burn a red hole in the road.
  outColor = vec4(color / (1. + .7 * raked * max(color.r, max(color.g, color.b))), 0.);
}
#else
void main() {
  float r = length(vUv);
  float core = vGeom.x;
  /* Light scattered by the mist falls off with the square of the distance from the lamp. */
  float glow = .00068 / (r * r + .006) + (.013 + .015 * uStorm) * exp(-r * (4.2 - 1.4 * uStorm));
  /* Up close the lamp model itself glows and there is little mist in between. Far off, this is all there is. */
  glow *= vGeom.y * smoothstep(0., 1., vAbove);
  float hot = (1. - smoothstep(core * .2, core * .9 + .010, r)) * vGeom.w;
  /* Rain below a lamp catches the light as a soft falling cone. */
  float edge = 1. - smoothstep(.5, 1., r);
  if (vCone == 0.) {
    outColor = vec4(vColor * glow * edge + lens(vColor * hot), 0.);
    return;
  }
  float below = max(-vUv.y, 0.);
  float width = .09 + below * (.46 + .22 * uStorm);
  float cone = vCone * exp(-sq(vUv.x / width) * 1.3 - below * (1.35 - .55 * uStorm)) * smoothstep(-.03, .10, -vUv.y);
  cone *= .74 + .52 * texture(uNoise, vec2(vUv.x * 1.3 + vGeom.z * 9., vUv.y * .05 + uTime * .55)).a;
  float coneEdge = 1. - smoothstep(.4, 1.6, r);
  outColor = vec4(vColor * (glow * edge + hot + cone * coneEdge), 0.);
}
#endif
