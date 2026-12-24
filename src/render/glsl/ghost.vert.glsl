uniform mat4 uModel;
out float vRim;
void main() {
  vec4 p = uModel * vec4(position, 1.);
#ifdef OUTLINE
  vRim = 1.;
#else
  vRim = 1. - abs(dot(normalize(p.xyz), mat3(uModel) * normal));
#endif
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * p.xyz, 1.);
}
