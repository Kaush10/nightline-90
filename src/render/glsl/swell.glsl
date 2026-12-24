/* Height and horizontal derivatives of two wind seas and short crossing chop.
 * Phases are in world metres, shared by the water and the breaking crests. */
vec3 swell(vec2 p) {
  vec3 phase = vec3(dot(p, vec2(.17, .29)), dot(p, vec2(-.46, .34)), dot(p, vec2(.62, .79))) - uTime * vec3(1.81, 2.37, 3.14);
  vec3 wave = vec3(.56, .31, .13) * (.43 + .72 * uStorm);
  vec3 slope = cos(phase) * wave;
  return vec3(dot(sin(phase), wave), dot(slope, vec3(.17, -.46, .62)), dot(slope, vec3(.29, .34, .79)));
}
