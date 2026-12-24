precision highp float;
uniform float uStrength;
in float vRim;
layout(location = 0) out vec4 outColor;
void main() {
  // Add light only. Neither scene luminance nor the depth of traffic
  // behind the replay is overwritten by overlapping panels.
#ifdef OUTLINE
  vec3 light = vec3(.92, .39, .064);
#else
  float rim = vRim * vRim;
  vec3 light = vec3(.001, .008, .012) + vec3(.018, .30, .45) * rim * rim;
#endif
  outColor = vec4(light * uStrength, 0.);
}
