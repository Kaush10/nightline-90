uniform mat4 uUnproject;
uniform vec4 uFrame[19];
uniform vec4 uGlass[5];
#define uGlassOrigin uGlass[0].xyz
#define uGlassX uGlass[1].xyz
#define uGlassY uGlass[2].xyz
out vec2 vUv;
out vec3 vDir;
out vec3 vPane;
flat out vec3 vGlassNormal;

void main() {
  vec3 cam = uFrame[0].xyz;
  vUv = position.xy * .5 + .5;
  vec4 far = uUnproject * vec4(position.xy, 1., 1.);
  vDir = far.xyz - far.w * cam;
  vGlassNormal = cross(uGlassX, uGlassY);
  // Interpolate the ray-plane intersection in homogeneous pane coordinates.
  // Only the perspective divide needs to run for every drop.
  vec3 origin = uGlassOrigin - cam;
  float w = dot(vDir, vGlassNormal);
  vec3 hit = vDir * dot(origin, vGlassNormal) - origin * w;
  vPane = vec3(dot(hit, uGlassX), dot(hit, uGlassY), w);
  gl_Position = vec4(position.xy, 1., 1.);
}
