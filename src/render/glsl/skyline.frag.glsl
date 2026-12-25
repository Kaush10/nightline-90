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
    float block = floor(id.x / 26.);
    float floorId = hash(vec2(id.y, block));
    float suite = hash(vec2(floor(id.x / 3.), id.y));
    vec2 aa = min(fwidth(bay) * .55, .45);
    vec2 pane = 1. - smoothstep(vec2(.38,.31) - aa, vec2(.38,.31) + aa, abs(uv - .5));
    float lit = smoothstep(.59, .68, floorId * .42 + suite * .58) * (.24 + .7 * hash(id));
    // Shared tenants and blinds within a floor, occasional dark plant rooms.
    lit *= 1. - .89 * step(.94, floorId);
    vec3 lamp = mix(vec3(.95,.62,.34), vec3(.72,.80,.88), step(.64, hash(vec2(block, floor(id.y * .2)))));
    c += lamp * mix(lit * pane.x * pane.y, .048, smoothstep(.42, 1.45, fwidth(bay.x)));
  }
  vec3 sky = skyColor(vRay / d);
  float haze = 1. - exp(-d * .000245 * (.72 + .28 * uStorm));
#ifdef SHORE
  if (vFx == FX_ON) {
    float r2 = dot(vUv, vUv);
    if (r2 > 1.) discard;
    c *= sq(1. - r2) * smoothstep(145., 190., d);
  }
  // Keep distant buildings beyond the local lamp occlusion range.
  outColor = vec4(mix(c, sky, smoothstep(320., 1300., d)), .70);
#else
  float veil = max(haze, smoothstep(6400., 7900., d));
  veil += (1. - veil) * .62 * (1. - smoothstep(-20., 48., vRay.y));
  veil = max(veil, cloudBase(vRay.y + uCam.y, vRay.xz + uCam.xz) * .8);
  outColor = vec4(mix(c, sky, veil), 0.);
#endif
}
