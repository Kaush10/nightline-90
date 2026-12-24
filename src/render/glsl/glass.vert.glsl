uniform mat4 uUnproject;
uniform vec3 uCam;
uniform vec3 uGlassOrigin;
uniform vec3 uGlassX;
uniform vec3 uGlassY;
out vec2 vUv;
out vec3 vDir;
out vec3 vPane;
flat out vec3 vGlassNormal;

void main() {
  vUv = position.xy * .5 + .5;
  vec4 far = uUnproject * vec4(position.xy, 1., 1.);
  vDir = far.xyz - far.w * uCam;
  vGlassNormal = cross(uGlassX, uGlassY);
  // Interpolate the ray-plane intersection in homogeneous pane coordinates.
  // Only the perspective divide needs to run for every drop.
  vec3 origin = uGlassOrigin - uCam;
  float w = dot(vDir, vGlassNormal);
  vec3 hit = vDir * dot(origin, vGlassNormal) - origin * w;
  vPane = vec3(dot(hit, uGlassX), dot(hit, uGlassY), w);
  gl_Position = vec4(position.xy, 1., 1.);
}
