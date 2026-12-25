/** Two road frames with height scale, variant and baked light packed in. */
export const INSTANCE_STRIDE = 16;

/** Rigid pose in the scenery format: origin, heading (from north, clockwise) and pitch, upright otherwise. */
export function writeRigid(
  out: Float32Array, i: number, x: number, y: number, z: number, heading: number, pitch: number,
  stretch: number, tall: number, variant: number, light: number,
): void {
  const o = i * INSTANCE_STRIDE;
  const sin = Math.sin(heading), cos = Math.cos(heading), level = Math.cos(pitch);
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = tall;
  out[o + 4] = x + sin * level; out[o + 5] = y + Math.sin(pitch); out[o + 6] = z - cos * level; out[o + 7] = variant;
  out[o + 8] = cos * stretch; out[o + 9] = 0; out[o + 10] = sin * stretch; out[o + 11] = light;
  out[o + 12] = cos * stretch; out[o + 13] = 0; out[o + 14] = sin * stretch; out[o + 15] = light;
}
