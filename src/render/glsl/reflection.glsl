uniform highp samplerCube uDistrict;
uniform vec3 uProbe;

/* Project from the surface into the depth captured at roof height. At grazing
 * angles only the perpendicular component of the displacement changes the ray. */
vec3 environment(vec3 p, vec3 ray, float rough) {
  vec3 delta = p - uProbe;
  vec3 lateral = delta - ray * dot(delta, ray);
  float lod = clamp(log2(1. + rough * rough * 105.), 0., 5.);
  vec3 guess = ray + lateral * .045;
  float range = textureLod(uDistrict, guess, 0.).a * 200.;
  vec3 direction = ray * max(4., range) + lateral;
  vec4 hit = textureLod(uDistrict, direction, lod);
  vec3 sky = mix(uFogLow * .13, skyColor(ray), smoothstep(-.18, .04, ray.y));
  return hit.rgb + sky * smoothstep(.70, 1., hit.a) + uFogLow * .045;
}
