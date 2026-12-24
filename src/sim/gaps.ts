/**
 * Anti-blockade solver. The road ahead becomes rows of lane bitmasks, one row per slice of time until the
 * player gets there, and a sweep checks that a car can weave from the first row to the last.
 *
 * Time is the axis because that is what the driver faces: a car pulling away is no obstacle, a slow one is
 * met soon, and a lane change takes the same time at any speed. CHANGE_ROWS slices with both lanes clear are
 * enough to swap lanes between two vehicles.
 */
export const SLICE = 0.12;
export const ROWS = 75;
export const CHANGE_ROWS = 5;

const progress = new Int8Array(16);

/**
 * Sweep `free` (one lane bitmask per row) starting from any open lane. Returns how many rows can be
 * reached. ROWS means there is a clean line all the way.
 */
export function scanGaps(free: Uint8Array, laneCount: number): number {
  let reach = free[0]!;
  progress.fill(0);
  for (let row = 0; row < ROWS; row++) {
    const open = free[row]!;
    reach &= open;
    let gained = 0;
    for (let l = 0; l < laneCount - 1; l++) {
      const pair = 3 << l;
      const clear = (open & pair) === pair;
      const one = (reach & pair) !== 0 && (reach & pair) !== pair;
      progress[l] = clear && one ? progress[l]! + 1 : 0;
      if (progress[l]! >= CHANGE_ROWS) gained |= pair;
    }
    reach |= gained;
    if (reach === 0) return row;
  }
  return ROWS;
}
