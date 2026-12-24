out vec2 vUv;
void main() {
  vUv = position.xy * .5 + .5;
  /* On the far plane, so a pass that tests depth fills only what nothing has covered. */
  gl_Position = vec4(position.xy, 1., 1.);
}
