import { type DistrictId, DISTRICTS } from '../world/corridor';

/** What a run has to show for itself so far. */
export interface Reading {
  readonly seconds: number; readonly metres: number; readonly mph: number; readonly score: number;
  readonly misses: number; readonly needles: number; readonly chain: number; readonly drafted: number; readonly hits: number;
}

type Goal =
  /** As much as possible before the clock runs out. */
  | { readonly measure: 'mph' | 'score' | 'misses' | 'needles' | 'chain' | 'drafted' | 'metres'; readonly seconds: number }
  /** A set distance against the clock, where each knock costs time. */
  | { readonly measure: 'sprint'; readonly metres: number };

export interface Challenge {
  readonly id: string;
  readonly district: DistrictId;
  readonly name: string;
  readonly task: string;
  readonly goal: Goal;
  /** What one, two and three stars take. A sprint counts down. */
  readonly stars: readonly [number, number, number];
  /** Metres past the district line to start from. */
  readonly offset: number;
  /** Rain held at this strength, and how much busier than usual the road is. */
  readonly storm?: number;
  readonly crowd?: number;
}

/** Seconds a knock adds to a sprint. */
const PENALTY = 3;

export const CHALLENGES = [
  { id: 'first-shift', district: 'addams', name: 'First Shift', task: 'Near misses in 60 seconds', goal: { measure: 'misses', seconds: 60 }, stars: [5, 10, 16], offset: 200 },
  { id: 'toll-tow', district: 'addams', name: 'Free Ride', task: 'Seconds in a slipstream, inside 75', goal: { measure: 'drafted', seconds: 75 }, stars: [3, 7, 12], offset: 900 },
  { id: 'runway', district: 'ohare', name: 'Runway Speed Trap', task: 'Top speed inside 45 seconds', goal: { measure: 'mph', seconds: 45 }, stars: [160, 180, 200], offset: 200 },
  { id: 'final-approach', district: 'ohare', name: 'Final Approach', task: 'Points in 75 seconds', goal: { measure: 'score', seconds: 75 }, stars: [6000, 15000, 32000], offset: 1500 },
  { id: 'rush-hour', district: 'kennedy', name: 'Kennedy Rush Hour', task: 'Longest near-miss chain in 75 seconds', goal: { measure: 'chain', seconds: 75 }, stars: [6, 12, 20], offset: 100, crowd: 1.3 },
  { id: 'express-lanes', district: 'kennedy', name: 'Express Lanes', task: `A knock costs ${PENALTY} seconds`, goal: { measure: 'sprint', metres: 3000 }, stars: [62, 53, 46], offset: 500 },
  { id: 'circle', district: 'byrne', name: 'Circle Interchange', task: 'Gaps threaded in 75 seconds', goal: { measure: 'needles', seconds: 75 }, stars: [1, 3, 6], offset: 0, crowd: 1.2 },
  { id: 'ramp-meter', district: 'byrne', name: 'Beat the Ramp Meter', task: `A knock costs ${PENALTY} seconds`, goal: { measure: 'sprint', metres: 2500 }, stars: [54, 46, 40], offset: 0 },
  { id: 'loop-trap', district: 'loop', name: 'Loop Canyon Speed Trap', task: 'Top speed inside 40 seconds', goal: { measure: 'mph', seconds: 40 }, stars: [165, 185, 205], offset: 0 },
  { id: 'wabash-weave', district: 'loop', name: 'Wabash Weave', task: 'Near misses in 60 seconds', goal: { measure: 'misses', seconds: 60 }, stars: [9, 16, 24], offset: 0, crowd: 1.25 },
  { id: 'clean-sprint', district: 'wacker', name: 'Lower Wacker Clean Sprint', task: `A knock costs ${PENALTY} seconds`, goal: { measure: 'sprint', metres: 2500 }, stars: [54, 46, 40], offset: 260 },
  { id: 'green-mile', district: 'wacker', name: 'Green Mile', task: 'Longest near-miss chain in 60 seconds', goal: { measure: 'chain', seconds: 60 }, stars: [6, 13, 21], offset: 700, crowd: 1.2 },
  { id: 'storm-survival', district: 'lake', name: 'Lake Shore Storm Survival', task: 'Distance in 90 seconds, in the worst of the storm', goal: { measure: 'metres', seconds: 90 }, stars: [4200, 5200, 6200], offset: 300, storm: 1 },
  { id: 'causeway', district: 'lake', name: 'Causeway Threader', task: 'Gaps threaded in 90 seconds', goal: { measure: 'needles', seconds: 90 }, stars: [2, 5, 9], offset: 3000, crowd: 1.25 },
  { id: 'flat-out', district: 'skyway', name: 'Skyway Flat Out', task: 'Top speed inside 60 seconds', goal: { measure: 'mph', seconds: 60 }, stars: [180, 205, 225], offset: 1100 },
  { id: 'last-exit', district: 'skyway', name: 'Last Exit', task: 'Points in 90 seconds', goal: { measure: 'score', seconds: 90 }, stars: [15000, 38000, 80000], offset: 300, crowd: 1.15 },
] as const satisfies readonly Challenge[];
export type ChallengeId = (typeof CHALLENGES)[number]['id'];

/** Stars it takes to open each district's pair, in route order. */
const GATES = [0, 0, 1, 3, 6, 9, 13, 17] as const;
export const gateOf = (district: DistrictId): number => GATES[DISTRICTS.findIndex((d) => d.id === district)]!;

export interface Verdict {
  /** In the challenge's own unit. For a sprint, the time with its penalties. */
  readonly value: number;
  readonly stars: number;
  readonly over: boolean;
  /** Seconds left on the clock, or on it so far in a sprint. */
  readonly clock: number;
  /** 0 to 1 towards the next star, or along the road in a sprint. */
  readonly progress: number;
  /** What the star being driven for takes, or null with none left to win. */
  readonly target: number | null;
  /** Sprints only: stars the clock has not run past yet, and seconds behind the even pace `target` needs. Ahead is negative. */
  readonly reach: number;
  readonly split: number;
}

/** Where a run stands against a challenge. A sprint that never finished earns nothing, and aims one star past the `held` ones. */
export function judge({ goal, stars }: Challenge, run: Reading, held = 0): Verdict {
  if (goal.measure === 'sprint') {
    const value = run.seconds + run.hits * PENALTY, over = run.metres >= goal.metres;
    const reach = value <= stars[2] ? 3 : value <= stars[1] ? 2 : value <= stars[0] ? 1 : 0, progress = Math.min(1, run.metres / goal.metres);
    const target = stars[Math.min(reach, held + 1) - 1] ?? null;
    return { value, over, stars: over ? reach : 0, clock: value, progress, target, reach, split: target === null ? 0 : value - target * progress };
  }
  const value = run[goal.measure], earned = value >= stars[2] ? 3 : value >= stars[1] ? 2 : value >= stars[0] ? 1 : 0;
  const from = earned ? stars[earned - 1]! : 0, to = stars[Math.min(earned, 2)]!;
  return {
    value, stars: earned, clock: Math.max(0, goal.seconds - run.seconds),
    // Nothing is left to prove at three stars, except how far the storm lets you get.
    over: run.seconds >= goal.seconds || (earned === 3 && goal.measure !== 'metres'),
    progress: earned === 3 ? 1 : Math.max(0, (value - from) / (to - from)),
    target: earned === 3 ? null : stars[earned], reach: earned, split: 0,
  };
}
