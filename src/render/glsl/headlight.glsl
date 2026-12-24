uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHeadRight;
uniform float uHeadPower;

/* US low beams have a low, flat oncoming side with a step up on the shoulder.
 * The flash adds a centre spot without moving that cutoff. */
float headlights(vec3 beam, float reach, float across) {
  float height = dot(beam, cross(uHeadRight, uHeadDir));
  float stepUp = smoothstep(-.25, .45 + reach * .09, across);
  float edge = reach * (.021 + .022 * stepUp);
  float penumbra = .065 + reach * .005;
  float dipped = 1. - smoothstep(edge - penumbra, edge + penumbra, height);
  float width = .53 + reach * .19;
  float pair = exp(-sq((across + .69) / width)) + exp(-sq((across - .69 - reach * .044) / width));
  float low = dipped * pair * min(uHeadPower, 1.25) * .8;
  float high = max(0., uHeadPower - 1.25) * exp(-sq(across / (.82 + reach * .10)) - sq(height / (.6 + reach * .065)));
  return (low + high) * smoothstep(.18, 3.5, reach) * exp(-reach * .018) * 11. / (7. + reach * .75);
}
