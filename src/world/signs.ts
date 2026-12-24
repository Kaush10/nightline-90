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
  }
  | { readonly kind: 'board'; readonly id: string; readonly lines: readonly string[]; readonly palette: 'amber' | 'magenta' | 'cyan' | 'warm' }
  | { readonly kind: 'diamond'; readonly id: string; readonly symbol: 'merge' | 'curve' | 'wet' }
  | { readonly kind: 'plate'; readonly id: string; readonly text: string }
  | { readonly kind: 'square'; readonly id: string; readonly lines: readonly string[]; readonly tone: 'white' | 'blue' | 'green' };

const I90 = (dir: string) => [{ route: '90', dir }];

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
  { kind: 'board', id: 'storm', lines: ['SEVERE STORM', 'REDUCE SPEED'], palette: 'amber' },
  { kind: 'board', id: 'travel', lines: ["O'HARE  9 MIN", 'BYRNE  24 MIN'], palette: 'amber' },
  { kind: 'board', id: 'noodle', lines: ['LAKE EFFECT', 'NOODLE BAR'], palette: 'magenta' },
  { kind: 'board', id: 'signal', lines: ['SIGNAL 90.1', 'ALL NIGHT RADIO'], palette: 'cyan' },
  { kind: 'board', id: 'pie', lines: ['MILWAUKEE AVE', 'PIE & COFFEE 24H'], palette: 'warm' },
  { kind: 'diamond', id: 'merge', symbol: 'merge' },
  { kind: 'diamond', id: 'curve', symbol: 'curve' },
  { kind: 'diamond', id: 'wet', symbol: 'wet' },
  { kind: 'plate', id: 'plate', text: 'NITE 90' },
  { kind: 'square', id: 'speed', lines: ['SPEED', 'LIMIT', '70'], tone: 'white' },
  { kind: 'square', id: 'tollway', lines: ['ILLINOIS', '90', 'TOLLWAY'], tone: 'blue' },
  { kind: 'square', id: 'mile', lines: ['EAST', '90', 'MILE 66'], tone: 'green' },
] as const satisfies readonly SignArt[];

export type SignId = (typeof SIGN_ART)[number]['id'];
export const signVariant = (id: SignId): number => SIGN_ART.findIndex((a) => a.id === id);
