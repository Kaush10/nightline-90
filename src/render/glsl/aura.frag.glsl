#include common
in vec2 vAt;
in vec2 vGround;
in vec3 vEye;
flat in vec4 vGlow;
flat in float vSurge;
flat in vec3 vPipes;
layout(location = 0) out vec4 outColor;
void main() {
  // Tubes along the sills and across both ends.
  vec2 q = abs(vAt) - vec2(.86, 2.05);
  float out2 = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  float tube = 1. / (1. + sq(out2 / .15)), spill = exp(-max(out2, 0.) * 3.6);
  // The wet patches belong to the road, and the car runs over them.
  float wet = .62 * texture(uNoise, vGround * .11).r + .38 * texture(uNoise, vGround * .53).g;
  float edge = 1. - smoothstep(.1, 1.5, out2);
  vec3 c = vGlow.rgb * vGlow.a * (tube * 1.1 + spill * .42) * (.55 + .9 * wet) * edge;
  if (vSurge > 0.) {
    // The fire in the pipes on the wet road, in the driver's colour: what it throws down, then the long glint of each flame towards the lens.
    float back = -vAt.y;
    vec3 V = normalize(vEye);
    float rough = mix(.30, .10, smoothstep(.45, .62, wet)), fresnel = .055 + .945 * sq(sq(1. - clamp(V.y, 0., 1.)));
    float spread = 0., glint = 0.;
    for (int i = 0; i < 2; i++) {
      if (i == 1 && vPipes.x == vPipes.y) break;
      vec3 l = vec3(vPipes[i] - vAt.x, .32, vPipes.z + .3 - back);
      float d2 = dot(l, l);
      vec3 L = l * inversesqrt(d2), H = normalize(L + V);
      spread += L.y / (d2 + .25);
      glint += exp(-(1. - H.y * H.y) / (H.y * H.y * rough * rough)) / (1. + .35 * d2);
    }
    float within = smoothstep(vPipes.z - .5, vPipes.z + .1, back) * (1. - smoothstep(1.7, 2.5, abs(vAt.x))) * (1. - smoothstep(.55, 1., back / (4. + 7. * vSurge)));
    c += uStrip * vSurge * within * (spread * .014 * (.35 + .65 * wet) + glint * fresnel * .10 * (.25 + .75 * wet));
  }
  outColor = vec4(c, 0.);
}
