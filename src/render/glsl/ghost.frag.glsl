precision highp float;
uniform float uStrength;
in float vRim;
layout(location = 0) out vec4 outColor;
void main() {
  float edge = vRim * vRim;
  float a = uStrength * (.58 + .36 * edge);
  outColor = vec4((vec3(.005, .055, .12) + vec3(.05, 1.35, 2.1) * edge) * a, a);
}
