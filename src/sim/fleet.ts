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
  { id: 'semi', length: 21, width: 2.6, height: 4.1, share: 9, heavy: true },
  { id: 'coach', length: 12.6, width: 2.55, height: 3.3, share: 4, heavy: true },
  { id: 'box', length: 8.2, width: 2.4, height: 3.5, share: 6, heavy: true },
  { id: 'hauler', length: 17.4, width: 2.6, height: 3.9, share: 5, heavy: true },
  // Never met by chance. It only comes along with an escort.
  { id: 'patrol', length: 4.8, width: 1.95, height: 1.94, share: 0, heavy: false },
  // One of eight player cars, measured in rivals.ts. This is the size of the silhouette it has from far off.
  { id: 'rival', length: 4.7, width: 2, height: 1.25, share: 0, heavy: false },
] as const satisfies readonly Archetype[];
const kindOf = (id: (typeof FLEET)[number]['id']) => FLEET.findIndex((f) => f.id === id);
export const HAULER = kindOf('hauler'), PATROL = kindOf('patrol'), RIVAL = kindOf('rival');
