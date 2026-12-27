/** Artwork for every sign face and LED board. The array order is the variant number used in the layout. */
export type SignArt =
  | {
    readonly kind: 'guide';
    readonly id: string;
    readonly exit?: string;
    readonly shields?: readonly { readonly route: string; readonly dir: string }[];
    readonly lines: readonly string[];
    readonly note?: string;
    readonly arrow?: 'down' | 'right';
    readonly only?: boolean;
    readonly split?: 'left' | 'right';
  }
  | { readonly kind: 'warning'; readonly id: string; readonly lines: readonly string[] }
  /** Upright neon, one letter above the next. */
  | { readonly kind: 'blade'; readonly id: string; readonly word: string; readonly palette: 'magenta' | 'cyan' | 'warm' }
  | { readonly kind: 'board'; readonly id: string; readonly lines: readonly string[]; readonly palette: 'magenta' | 'cyan' | 'warm' }
  | { readonly kind: 'diamond'; readonly id: string; readonly symbol: 'merge' | 'curve' | 'wet' }
  /** Twice as wide on the gantry as it is in the atlas, so it fills the gap at the end of the row of squares. */
  | { readonly kind: 'trap'; readonly id: string }
  | { readonly kind: 'plate'; readonly id: string; readonly text: string }
  | { readonly kind: 'square'; readonly id: string; readonly lines: readonly string[]; readonly tone: 'white' | 'blue' | 'green' };

const I90 = (dir: string) => [{ route: '90', dir }];
const I9094 = [{ route: '90', dir: 'EAST' }, { route: '94', dir: 'EAST' }];
const I290 = [{ route: '290', dir: 'WEST' }];

export const SIGN_ART = [
  { kind: 'guide', id: 'chicago', shields: I90('EAST'), lines: ['Chicago'], arrow: 'down' },
  { kind: 'guide', id: 'roselle-half', exit: 'EXIT 65', lines: ['Roselle Rd'], note: '1/2 MILE' },
  { kind: 'guide', id: 'roselle', exit: 'EXIT 65', lines: ['Roselle Rd'], arrow: 'right', only: true },
  { kind: 'guide', id: 'woodfield', exit: 'EXIT 68', lines: ['Woodfield Rd', 'Golf Rd'], note: '3/4 MILE' },
  { kind: 'guide', id: 'golf', exit: 'EXIT 68', lines: ['Golf Rd'], arrow: 'right', only: true },
  { kind: 'guide', id: 'ohare', shields: [{ route: '190', dir: 'WEST' }], lines: ["O'Hare Intl"], arrow: 'right' },
  { kind: 'guide', id: 'ohare-2', shields: [{ route: '190', dir: 'WEST' }], lines: ["O'Hare Intl"], note: '2 MILES' },
  { kind: 'guide', id: 'kennedy', shields: I90('EAST'), lines: ['Kennedy Expwy'], arrow: 'down' },
  { kind: 'guide', id: 'mannheim', exit: 'EXIT 73', lines: ['Mannheim Rd'], arrow: 'right', only: true },
  { kind: 'guide', id: 'cumberland', exit: 'EXIT 79', lines: ['Cumberland Ave'], note: '1 MILE' },
  { kind: 'guide', id: 'loop', shields: [{ route: '90', dir: 'EAST' }, { route: '94', dir: 'EAST' }], lines: ['Chicago Loop'], arrow: 'down' },
  { kind: 'guide', id: 'addison', exit: 'EXIT 45', lines: ['Addison St'], arrow: 'right' },
  { kind: 'guide', id: 'fullerton', exit: 'EXIT 47', lines: ['Fullerton Ave'], note: '1/2 MILE' },
  { kind: 'guide', id: 'ohio', exit: 'EXIT 50', lines: ['Ohio St'], note: 'EXPRESS LANES' },
  { kind: 'guide', id: 'rockford', shields: I90('WEST'), lines: ['Schaumburg', 'Rockford'], arrow: 'down' },
  { kind: 'guide', id: 'express', split: 'left', lines: ['Express'], note: 'LEFT 2 LANES' },
  { kind: 'guide', id: 'local', split: 'right', lines: ['Local'], note: 'RIGHT 3 LANES' },
  { kind: 'guide', id: 'lower', split: 'left', lines: ['Lower Wacker'], note: 'TUNNEL • 13 FT 6 IN' },
  { kind: 'guide', id: 'upper', split: 'right', lines: ['Upper Wacker'], note: 'OPEN DECK' },
  { kind: 'guide', id: 'stay-1', shields: I9094, lines: ['THE LOOP'], note: 'LEFT 3 LANES' },
  { kind: 'guide', id: 'flyover-1', shields: I290, lines: ['Skyline Flyover'], note: 'RIGHT 2 LANES' },
  { kind: 'guide', id: 'stay', split: 'left', lines: ['The Loop'], note: 'EXPRESSWAY' },
  { kind: 'guide', id: 'flyover', split: 'right', lines: ['Skyline'], note: 'FLYOVER' },
  { kind: 'guide', id: 'byrne', shields: I9094, lines: ['Jane Byrne', 'Interchange'], note: '1/2 MILE' },
  { kind: 'guide', id: 'wacker-1', lines: ['Lower', 'Wacker Dr'], note: '1 MILE' },
  { kind: 'guide', id: 'wacker', lines: ['Lower', 'Wacker Dr'], arrow: 'down' },
  { kind: 'guide', id: 'congress', exit: 'EXIT 51H', lines: ['Congress Pkwy'], arrow: 'right' },
  { kind: 'guide', id: 'lake', lines: ['DuSable', 'Lake Shore Dr'], arrow: 'down' },
  { kind: 'guide', id: 'oak', lines: ['Oak Street', 'S Curve'], note: 'REDUCE SPEED' },
  { kind: 'guide', id: 'skyway', shields: I90('EAST'), lines: ['Chicago Skyway'], arrow: 'down' },
  { kind: 'guide', id: 'calumet', lines: ['Calumet River', 'Toll Bridge'], note: 'OPEN ROAD TOLLING' },
  { kind: 'warning', id: 'clearance', lines: ['LOWER WACKER', 'CLEARANCE 13 FT 6 IN'] },
  { kind: 'board', id: 'noodle', lines: ['LAKE EFFECT', 'NOODLE BAR'], palette: 'magenta' },
  { kind: 'board', id: 'signal', lines: ['SIGNAL 90.1', 'ALL NIGHT RADIO'], palette: 'cyan' },
  { kind: 'board', id: 'pie', lines: ['MILWAUKEE AVE', 'PIE & COFFEE 24H'], palette: 'warm' },
  { kind: 'board', id: 'theatre', lines: ['THE MERIDIAN', 'TWO SHOWS NIGHTLY'], palette: 'warm' },
  { kind: 'diamond', id: 'merge', symbol: 'merge' },
  { kind: 'diamond', id: 'curve', symbol: 'curve' },
  { kind: 'diamond', id: 'wet', symbol: 'wet' },
  { kind: 'plate', id: 'plate', text: 'NITE 90' },
  { kind: 'square', id: 'speed', lines: ['SPEED', 'LIMIT', '70'], tone: 'white' },
  { kind: 'square', id: 'tollway', lines: ['ILLINOIS', '90', 'TOLLWAY'], tone: 'blue' },
  { kind: 'square', id: 'mile', lines: ['EAST', '90', 'MILE 66'], tone: 'green' },
  { kind: 'square', id: 'cars-only', lines: ['CARS', 'ONLY'], tone: 'white' },
  { kind: 'trap', id: 'trap' },
  { kind: 'blade', id: 'jazz', word: 'JAZZ', palette: 'cyan' },
  { kind: 'blade', id: 'hotel', word: 'HOTEL', palette: 'magenta' },
  { kind: 'blade', id: 'meridian', word: 'THEATRE', palette: 'warm' },
  { kind: 'blade', id: 'pizza', word: 'PIZZA', palette: 'warm' },
  { kind: 'blade', id: 'lounge', word: 'LOUNGE', palette: 'magenta' },
] as const satisfies readonly SignArt[];

export type SignId = (typeof SIGN_ART)[number]['id'];
export const signVariant = (id: SignId): number => SIGN_ART.findIndex((a) => a.id === id);
