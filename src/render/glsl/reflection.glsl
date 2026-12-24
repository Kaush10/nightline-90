uniform highp samplerCube uDistrict;
uniform vec3 uProbe;

/* Project from the surface into the depth captured at roof height. At grazing
 * angles only the perpendicular component of the displacement changes the ray. */
vec3 environment(vec3 p, vec3 ray, float rough, vec3 horizon) {
  vec3 delta = p - uProbe;
  vec3 lateral = delta - ray * dot(delta, ray);
  float lod = clamp(log2(1. + rough * rough * 105.), 0., 5.);
  vec3 guess = ray + lateral * .045;
  float range = textureLod(uDistrict, guess, 0.).a * 200.;
  // Intersect the reflected ray with the captured radial depth, not a
  // plane at that distance. Keep the forward solution near silhouettes.
  float along = sqrt(max(4., range * range - dot(lateral, lateral)));
  vec3 direction = ray * along + lateral;
  vec4 hit = textureLod(uDistrict, direction, lod);
  vec3 sky = mix(uFogLow * .13, horizon, smoothstep(-.18, .04, ray.y));
  return hit.rgb + sky * smoothstep(.70, 1., hit.a) + uFogLow * .045;
}

vec3 environment(vec3 p, vec3 ray, float rough) {
  return environment(p, ray, rough, skyColor(ray));
}
