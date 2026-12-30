#include common
uniform sampler2D uSigns;
uniform vec4 uSignRects[SIGNS];
in vec3 vRay;
in vec2 vUv;
flat in int vFx;
flat in float vVariant;
flat in vec3 vColor;
layout(location = 0) out vec4 outColor;

void main() {
  float seed = fract(vVariant);
  vec3 c = vColor;
  if (vFx == FX_SIGN || vFx == FX_NEON || vFx == FX_LED) {
    vec4 rect = uSignRects[int(vVariant)];
    c = texture(uSigns, rect.xy + clamp(vUv, .003, .997) * rect.zw).rgb;
    c *= vFx == FX_SIGN ? .85 : 2.5;
  } else if (vFx == FX_SHOPFRONT || vFx == FX_FACADE_CURTAIN || vFx == FX_FACADE_DEEP) {
    bool shop = vFx == FX_SHOPFRONT;
    vec2 bay = shop ? vec2(4., 5.4) : vec2(vFx == FX_FACADE_CURTAIN ? 1.6 : 2.4, 3.9);
    float storey, wide, shift, suite;
    float id = tenant(floor(vUv / bay), seed, storey, wide, shift, suite);
    float on = step(shop ? .2 : vFx == FX_FACADE_CURTAIN ? .64 : .60, mix(id, storey, .35));
    c += (id > .84 ? vec3(.38, .44, .50) : vec3(.52, .32, .16)) * on * step(.2, fract(vUv.y / bay.y));
    if (shop) c += shopBand(vUv, seed);
  } else if (vFx == FX_FACADE_OFFICE || vFx == FX_FACADE_GLASS) {
    vec2 window = vUv / vec2(2.4, 3.9);
    c += vec3(.48, .34, .21) * step(.68, hash(floor(window) + seed * 37.)) * step(.24, fract(window.y));
  } else if (int(vVariant) == LIT_OASIS) {
    if (vFx == FX_FACADE_HALL) {
      // One uninterrupted dining room above the road, separate landings in the towers.
      float lit = vUv.y > 8. && vUv.y < 13. ? 1. : step(.3, fract((vUv.y + 1.2) / 4.6));
      c += vec3(.50, .34, .18) * lit;
    } else if (vFx == FX_CONCRETE) {
      float gap = abs(abs(vUv.y) - OASIS_SLOT), lane = abs(mod(vUv.x, 3.7) - 1.85);
      c += vec3(7.2, 6.4, 5.) * step(gap, .08) * step(lane, 1.33);
    }
  } else if (vFx == FX_SIGNAL && gl_FrontFacing) {
    c = vVariant < 1. ? vec3(.07, 2., .46) : vVariant < 2. ? vec3(3., .04, .02) : vec3(2., .8, .04);
  } else if (vFx == FX_TUBE) {
    c = tubeLight(floor(vVariant));
  }
  float d = length(vRay);
  outColor = vec4(mix(c, skyColor(normalize(vRay)), probeFade(d)), min(d / 200., .95));
}
