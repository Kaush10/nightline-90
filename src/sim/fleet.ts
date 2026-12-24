/** Traffic archetypes. The array order is the numeric kind stored in the traffic buffers. */
export interface Archetype {
  readonly id: string;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** Relative share of the traffic mix. */
  readonly share: number;
  /** Heavy vehicles keep to the right-hand lanes and throw more spray. */
  readonly heavy: boolean;
}

export const FLEET = [
  { id: 'sedan', length: 4.9, width: 1.86, height: 1.46, share: 24, heavy: false },
  { id: 'ev', length: 4.75, width: 1.9, height: 1.44, share: 18, heavy: false },
  { id: 'coupe', length: 4.5, width: 1.88, height: 1.3, share: 9, heavy: false },
  { id: 'suv', length: 4.8, width: 1.95, height: 1.74, share: 24, heavy: false },
  { id: 'pickup', length: 5.9, width: 2.04, height: 1.95, share: 12, heavy: false },
  { id: 'van', length: 7.2, width: 2.3, height: 3.0, share: 7, heavy: true },
  { id: 'semi', length: 21, width: 2.6, height: 4.1, share: 10, heavy: true },
] as const satisfies readonly Archetype[];

export const PLAYER_LENGTH = 4.72;
export const PLAYER_WIDTH = 1.98;
