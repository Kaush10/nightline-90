#include common
in vec3 vEntry;
flat in vec3 vEye;
flat in vec3 vPlume;
layout(location = 0) out vec4 outColor;

void main() {
  // Integrate extinction along the eye ray inside the stack's world-space box.
  vec3 ray = normalize(vEntry - vEye);
  vec3 halfSize = vec3(64., 40., 40.);
  vec3 remaining = halfSize - sign(ray) * (vEntry - vec3(40., 37., 11.));
  vec3 reach = remaining / max(abs(ray), vec3(.0001));
  float stride = min(reach.x, min(reach.y, reach.z)) / 10.;
  vec3 p = vEntry + ray * (.5 * stride);
  float haze = 0.;
  vec3 color = vec3(0.);
  for (int i = 0; i < 10; i++, p += ray * stride) {
    float t = clamp(p.y / 75., 0., 1.);
    vec2 centre = vec2(71., 19.) * t * (.44 + .56 * t);
    float radius = mix(9., 5., vPlume.z) + 21. * t;
    vec2 r = (p.xz - centre) / radius;
    float core = 1. - dot(r, r);
    if (core <= 0.) continue;
    vec3 q = vec3(r * .24, p.y * .014 - uTime * .079) + vPlume.x * 9.;
    float curl = textureLod(uNoise, q.xz + q.y * .37, 0.).r
               + .52 * textureLod(uNoise, q.yz * 1.57 - q.x * .31, 0.).g;
    float density = smoothstep(.36, .96, curl) * core * smoothstep(-2., 6., p.y) * sq(1. - t);
    float a = (1. - exp(-density * stride * mix(.20, .14, vPlume.z))) * (1. - haze);
    // Lit by the flare inside, the works below and the cloud above.
    vec3 fire = vec3(3.85, .82, .16) * exp(-t * 6.7) * curl * vPlume.z;
    color += a * (uFogLow * (.62 + .55 * t) + vec3(.30, .115, .032) * sq(1. - t) * (.3 + curl) + fire);
    haze += a;
  }
  outColor = vec4(color, haze) * vPlume.y;
}
