#include common
in vec3 vDir;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyColor(dir);
  float shape = cloudShape(dir);
  float height = smoothstep(.0, .38, dir.y);
  c *= mix(.58, 1.52, mix(.36, shape, height));
  // Shelf above the illuminated cloud base, with backlit breaks on the skyline. A downpour fills it with the murk of the street lighting below.
  vec3 murk = uFogLow / max(uFogLow.r, max(uFogLow.g, uFogLow.b));
  c *= mix(vec3(1.), mix(vec3(.38, .52, .78), murk * vec3(.80, .64, .50), .62 * uStorm), height * (.95 - .52 * shape));
  // Curtains of rain hang from it, leaning with the wind, and the lamps along the road light their feet.
  float curtain = smoothstep(.24, .78, texture(uNoise, normalize(dir.xz) * 1.6 + vec2(dir.y * .42 + uTime * .0011, 0.)).r);
  float hung = uStorm * smoothstep(.0, .05, dir.y) * exp(-sq(dir.y * 3.6));
  c = c * mix(1., .56 + .72 * curtain, hung) + uLampColor * hung * curtain * .030 * exp(-dir.y * 7.);
  c += glowBand(dir, shape);
  if (uFlash > 0.) {
    // A stepped channel below the cloud base, with a fainter side leader.
    float y = dir.y;
    float x = dot(dir.xz, vec2(uCell.z,-uCell.x));
    float bend = textureLod(uNoise, vec2(y * .48, uCell.x), 0.).g - .5;
    float path = x + .13 * bend + .003 * sin(y * 423.) + .042 * y;
    float wire = abs(path);
    float fork = abs(path + (y - .22) * .33 + .028 * bend);
    float w = max(.00085, fwidth(x));
    float bolt = 1. - smoothstep(.0,w,wire);
    bolt += .48 * (1. - smoothstep(.0,w,fork)) * smoothstep(.04,.16,y) * step(y,.22);
    float bank = smoothstep(.86,.94,dot(dir,uCell)) * smoothstep(.015,.085,y) * (1. - smoothstep(.24,.38,y));
    c += vec3(.56,.75,1.) * uFlash * uBolt * bank * (bolt * 12. + exp(-wire * 48.) * 1.6);
  }
  outColor = vec4(c, 0.);
}
