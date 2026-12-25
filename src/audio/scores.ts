/** Steps in a bar and bars in a section. */
export const STEPS = 16, SECTION = 4;

/**
 * One track for the station, written out as patterns. In a pattern each character is a sixteenth and a dot rests.
 * Patterns with several bars go round in order.
 */
export interface Score {
  readonly bpm: number;
  /** How late every second sixteenth falls, as a share of a step. */
  readonly swing?: number;
  /** One chord a bar, as MIDI notes. The bass takes the first and everything else the rest. */
  readonly chords: readonly (readonly number[])[];
  /** What plays in each four-bar section: pad, comping chords, bass, arpeggio, kick, snare, hats, lead. */
  readonly sections: readonly string[];
  readonly pad: {
    readonly voice: 'strings' | 'choir' | 'super'; readonly gain: number;
    /** Corner of the filter at its lowest and highest, Hz. It drifts between them twice a track. */
    readonly tone: readonly [number, number];
    /** Chops the pad into this rhythm. */
    readonly gate?: string;
  };
  readonly comp?: { readonly line: readonly string[]; readonly gain: number };
  /** Digits are semitones above the root, in base 36. */
  readonly bass: { readonly voice: 'octave' | 'reese' | 'growl' | 'picked' | 'sub' | 'round'; readonly line: readonly string[]; readonly length: number; readonly gain: number };
  /** Digits pick chord notes, climbing an octave past the top one. */
  readonly arp?: { readonly voice: 'pluck' | 'glass' | 'saw'; readonly line: readonly string[]; readonly gain: number };
  /** `x` lands full, `-` soft, `o` rings. */
  readonly kick: { readonly line: readonly string[]; readonly weight: number };
  readonly snare: { readonly voice: 'gated' | 'crack' | 'clap' | 'rim'; readonly line: readonly string[]; readonly gain: number };
  readonly hat: { readonly line: readonly string[]; readonly gain: number };
  /** Tom fill at the end of a section. */
  readonly toms?: boolean;
  /** An eight-bar tune: bar, step, MIDI note and length in steps. */
  readonly lead: { readonly voice: 'saw' | 'horn' | 'hook' | 'bell'; readonly gain: number; readonly notes: readonly (readonly [bar: number, step: number, note: number, length: number])[] };
  /** How far the kick pushes everything else down, 0 to 1. */
  readonly pump: number;
  /** Level of the hall, and of the needle in the groove. */
  readonly hall: number;
  readonly dust?: number;
}

export const SCORES = {
  // Outrun: a galloping octave bass, gated snare, and a tune for an empty tollway.
  'sodium-vapor': {
    bpm: 100, chords: [[45, 60, 64, 67, 71], [41, 60, 64, 69], [48, 60, 64, 67], [43, 59, 62, 67], [45, 60, 64, 69], [38, 57, 60, 65], [41, 57, 60, 64], [40, 56, 59, 62, 64]],
    sections: ['pabh', 'pabkh', 'pabkshl', 'pabkshl', 'pbkshl', 'pabksh'],
    pad: { voice: 'strings', gain: .13, tone: [900, 2600] },
    bass: { voice: 'octave', line: ['0.0c0.0c0.0c0.0c', '0.0c0.0c0.0c0.7c'], length: .9, gain: .5 },
    arp: { voice: 'pluck', line: ['0.12.31.0.12.34.'], gain: .17 },
    kick: { line: ['x...x...x...x...'], weight: .8 }, snare: { voice: 'gated', line: ['....x.......x...'], gain: .6 }, hat: { line: ['-.x.-.x.-.x.-.x-'], gain: 1.9 }, toms: true,
    lead: { voice: 'saw', gain: .32, notes: [[0, 0, 76, 6], [0, 6, 74, 2], [0, 8, 72, 8], [1, 0, 69, 12], [2, 0, 79, 6], [2, 6, 76, 4], [2, 12, 74, 4], [3, 0, 74, 14], [4, 0, 76, 6], [4, 6, 79, 4], [4, 10, 81, 6], [5, 0, 77, 10], [5, 12, 76, 4], [6, 0, 76, 8], [6, 8, 72, 8], [7, 0, 71, 8], [7, 8, 68, 8]] },
    pump: .4, hall: .55,
  },
  // Noir bass: half time under the street, a slow growling low end and a muted horn a long way off.
  'lower-wacker': {
    bpm: 80, swing: .16, chords: [[38, 53, 57, 60, 64], [34, 53, 57, 60, 62], [31, 53, 57, 58, 62], [33, 55, 58, 61, 64], [38, 53, 57, 60, 64], [35, 53, 57, 59, 62], [34, 53, 57, 60, 62], [33, 55, 58, 61, 65]],
    sections: ['pcabh', 'pcabksh', 'pcbkshl', 'pcbkshl', 'pcabksh'],
    pad: { voice: 'choir', gain: .17, tone: [800, 2600] },
    comp: { line: ['x......x...-....', '..x....-..x.....'], gain: .25 },
    bass: { voice: 'reese', line: ['0.......0..7c...', '0.....0...c...7.', '0.......0..7c...', '0.....0...c...7.', '0.......0..7c...', '0.....0...c...6.'], length: 4.5, gain: .5 },
    arp: { voice: 'glass', line: ['......3.........', '..........1..2..'], gain: .16 },
    kick: { line: ['x.........x.....', 'x......-..x.....'], weight: .95 }, snare: { voice: 'rim', line: ['........x.......', '........x.....-.'], gain: 1.1 }, hat: { line: ['x.-.x.--x.-.x.-.'], gain: 1.9 },
    lead: { voice: 'horn', gain: .34, notes: [[0, 8, 72, 4], [0, 12, 74, 4], [1, 0, 69, 11], [2, 4, 70, 3], [2, 8, 74, 7], [3, 0, 73, 8], [3, 10, 70, 6], [4, 4, 76, 11], [5, 4, 74, 5], [5, 10, 71, 6], [6, 0, 69, 13], [7, 4, 67, 3], [7, 8, 65, 3], [7, 12, 64, 4]] },
    pump: .25, hall: .8, dust: .012,
  },
  // Darksynth: a distorted engine of a bass with the flat second always one step above it.
  'toll-plaza': {
    bpm: 112, chords: [[40, 55, 59, 64], [40, 55, 59, 66], [41, 53, 60, 65], [40, 55, 59, 64], [36, 55, 60, 64], [33, 57, 60, 64], [41, 53, 57, 60], [35, 57, 59, 63]],
    sections: ['pbh', 'pabkh', 'pabksh', 'pabkshl', 'pabkshl', 'pbksh'],
    pad: { voice: 'choir', gain: .15, tone: [900, 2400] },
    bass: { voice: 'growl', line: ['0.000.000.000.c0', '0.000.000.0c0.10'], length: .9, gain: .46 },
    arp: { voice: 'saw', line: ['0.1.2.1.3.2.1.2.'], gain: .16 },
    kick: { line: ['x...x...x...x...', 'x...x...x..-x..-'], weight: .95 }, snare: { voice: 'crack', line: ['....x.......x...'], gain: .5 }, hat: { line: ['..x...x...x...o.'], gain: 1.8 }, toms: true,
    lead: { voice: 'saw', gain: .32, notes: [[0, 0, 76, 8], [0, 8, 79, 4], [0, 12, 78, 4], [1, 0, 76, 14], [2, 0, 77, 10], [2, 12, 81, 4], [3, 0, 79, 6], [3, 6, 76, 10], [4, 0, 79, 8], [4, 8, 76, 8], [5, 0, 81, 12], [5, 12, 79, 4], [6, 0, 77, 14], [7, 0, 75, 8], [7, 8, 78, 8]] },
    pump: .5, hall: .5,
  },
  // Darkwave: cold strings, a drum machine in an empty hall, and the tune up the neck of a chorused bass.
  'lake-effect': {
    bpm: 108, chords: [[42, 57, 61, 66], [42, 57, 61, 64], [38, 57, 62, 66], [40, 56, 59, 64], [42, 57, 61, 66], [45, 57, 61, 64], [35, 59, 62, 66], [37, 56, 61, 64]],
    sections: ['pbh', 'pbkh', 'pbkshl', 'pabkshl', 'pabksh', 'pbkshl'],
    pad: { voice: 'strings', gain: .13, tone: [700, 2300] },
    bass: { voice: 'picked', line: ['0.0.0.0.0.0.0.0.', '0.0.0.0.0.0.3.5.', '0.0.0.0.0.0.0.0.', '0.0.0.0.0.0.4.5.', '0.0.0.0.0.0.0.0.', '0.0.0.0.0.0.4.5.', '0.0.0.0.0.0.0.0.', '0.0.0.0.0.0.3.5.'], length: 1.7, gain: .52 },
    arp: { voice: 'glass', line: ['3.....2.....1...', '..2.....3.....4.'], gain: .17 },
    kick: { line: ['x.....x.x.......', 'x.....x.x.....-.'], weight: .8 }, snare: { voice: 'gated', line: ['....x.......x...'], gain: .5 }, hat: { line: ['x.-.x.-.x.-.x.-.'], gain: 1.9 }, toms: true,
    lead: { voice: 'hook', gain: .42, notes: [[0, 0, 61, 4], [0, 4, 66, 4], [0, 8, 69, 8], [1, 0, 68, 8], [1, 8, 66, 8], [2, 0, 66, 4], [2, 4, 69, 4], [2, 8, 74, 8], [3, 0, 71, 8], [3, 8, 68, 8], [4, 0, 69, 8], [4, 8, 66, 8], [5, 0, 73, 8], [5, 8, 69, 8], [6, 0, 71, 8], [6, 8, 66, 8], [7, 0, 68, 8], [7, 8, 64, 8]] },
    pump: .22, hall: .85,
  },
  // Hardwave with a drift tape's cowbell, filtered until it is only a shape in the rain.
  'drift-line': {
    bpm: 140, chords: [[37, 61, 64, 68], [37, 61, 64, 71], [33, 61, 64, 69], [33, 57, 64, 68], [40, 59, 64, 68], [40, 59, 64, 71], [35, 59, 63, 66], [32, 60, 63, 66]],
    sections: ['pbh', 'pbkh', 'pbksh', 'pbkshl', 'pabkshl', 'pabkshl', 'pabl', 'pbkshl'],
    pad: { voice: 'super', gain: .17, tone: [900, 3400], gate: 'x-xx-xx-x-xx-xx-' },
    bass: { voice: 'sub', line: ['0.....0...0.....', '0.....0.....3.5.', '0.....0...0.....', '0.....0.....4.7.', '0.....0...0.....', '0.....0.....4.7.', '0.....0...0.....', '0.....0.....3.5.'], length: 5, gain: .6 },
    arp: { voice: 'pluck', line: ['0...3...2...4...', '1...3...2...5...'], gain: .17 },
    kick: { line: ['x.....x...x.....', 'x.....x.....-...'], weight: .85 }, snare: { voice: 'clap', line: ['........x.......'], gain: .95 }, hat: { line: ['x.-.x.-.x.-.x.-.', 'x.-.x.-.x.---.x-'], gain: 1.6 },
    lead: { voice: 'bell', gain: .34, notes: [0, 2, 4, 6].flatMap((bar) => ([[0, 0, 73, 3], [0, 3, 73, 3], [0, 6, 76, 4], [0, 10, 73, 3], [0, 13, 71, 3], [1, 0, 73, 3], [1, 3, 68, 3], [1, 6, 71, 4], [1, 10, 68, 6]] as const).map(([b, k, note, length]) => [bar + b, k, note, length] as const)) },
    pump: .45, hall: .7,
  },
  // Deep house for the last hour before it gets light.
  'last-call': {
    bpm: 121, swing: .14, chords: [[41, 56, 60, 63, 67], [41, 56, 60, 63, 65], [37, 56, 60, 63, 65], [37, 53, 56, 60, 63], [34, 56, 60, 61, 65], [34, 53, 56, 60, 61], [36, 58, 60, 63, 67], [36, 55, 58, 61, 64]],
    sections: ['pcbh', 'pcbkh', 'pcbksh', 'pcabksh', 'pcabkshl', 'pcabl', 'pcabkshl'],
    pad: { voice: 'strings', gain: .13, tone: [700, 2200] },
    comp: { line: ['...x..x....x..-.', '...x..x...x..x..'], gain: .25 },
    bass: { voice: 'round', line: ['0..0..0...0.a.c.', '0..0..0...0.7.a.', '0..0..0...0.7.c.', '0..0..0...0.7.c.'], length: 1.7, gain: .55 },
    arp: { voice: 'glass', line: ['..2...3...1.....', '......4...3...2.'], gain: .2 },
    kick: { line: ['x...x...x...x...'], weight: .85 }, snare: { voice: 'clap', line: ['....x.......x...', '....x.......x..-'], gain: .7 }, hat: { line: ['--o--.o--.o-..o-'], gain: 1.25 },
    lead: { voice: 'horn', gain: .26, notes: [[0, 4, 72, 10], [1, 6, 70, 3], [1, 10, 68, 6], [2, 4, 68, 12], [4, 4, 72, 10], [5, 6, 73, 3], [5, 10, 72, 6], [6, 4, 70, 5], [6, 10, 67, 6], [7, 4, 64, 11]] },
    pump: .5, hall: .6,
  },
} as const satisfies Record<string, Score>;
export type SynthId = keyof typeof SCORES;
