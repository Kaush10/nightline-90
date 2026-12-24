#include common
in vec3 vRay;
in vec2 vUv;
flat in vec3 vColor;
flat in int vFx;
layout(location = 0) out vec4 outColor;

void main() {
  vec3 c = vColor;
  float d = length(vRay);
  if (vFx == FX_FACADE_CURTAIN || vFx == FX_FACADE_DEEP) {
    vec2 bay = vUv / vec2(vFx == FX_FACADE_DEEP ? 2.9 : 1.82, 3.92);
    vec2 id = floor(bay), uv = fract(bay);
    float floorId = hash(vec2(id.y, floor(id.x / 26.)));
    float suite = hash(vec2(floor(id.x / 3.), id.y));
    vec2 aa = min(fwidth(bay) * .55, .45);
    vec2 pane = 1. - smoothstep(vec2(.38,.31) - aa, vec2(.38,.31) + aa, abs(uv - .5));
    float lit = smoothstep(.59, .68, floorId * .42 + suite * .58) * (.24 + .7 * hash(id));
    vec3 lamp = mix(vec3(.85,.53,.26), vec3(.53,.72,.88), step(.61, floorId));
    c += lamp * mix(lit * pane.x * pane.y, .048, smoothstep(.42, 1.45, fwidth(bay.x)));
  }
  vec3 sky = skyColor(vRay / d);
  float haze = 1. - exp(-d * .000245 * (.72 + .28 * uStorm));
  outColor = vec4(mix(c, sky, max(haze, smoothstep(6400., 7900., d))), 0.);
}
