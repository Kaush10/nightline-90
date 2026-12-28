import { type DistrictId, districtAt } from '../world/corridor';
import { branchAt, splitAt } from '../world/fork';
import type { CarId } from './cars';
import type { Sim } from './sim';

/** Who owns each stretch of the loop after midnight. */
export interface Rival {
  /** Also the name of the paint and the underglow the rival wears, which are the prize for winning. */
  readonly id: string;
  /** Callsign. */
  readonly name: string;
  readonly district: DistrictId;
  readonly car: CarId;
  readonly line: string;
  /** Speed held on an open road, m/s. */
  readonly pace: number;
  /** Share of the usual safety distance asked for before moving over, and seconds the move takes. */
  readonly nerve: number;
  readonly weave: number;
  /** Night Credits for the first win. */
  readonly purse: number;
}

/** In the order of the districts they run. A replay stores the index. */
export const RIVALS = [
  { id: 'exactchange', name: 'Exact Change', district: 'addams', car: 'stateline', line: 'Runs the tollway flat out and hates a corner.', pace: 57, nerve: .8, weave: 1.7, purse: 800 },
  { id: 'redeye', name: 'Red-Eye', district: 'ohare', car: 'interceptor', line: 'Off the last flight in. Long gears and no patience.', pace: 60, nerve: .7, weave: 1.55, purse: 1100 },
  { id: 'rushhour', name: 'Rush Hour', district: 'kennedy', car: 'calumet', line: 'Looks like a parts car. Fits through anything.', pace: 58, nerve: .4, weave: 1.4, purse: 1300 },
  { id: 'corkscrew', name: 'Corkscrew', district: 'byrne', car: 'halsted', line: 'Slow on the straights. There are none here.', pace: 59, nerve: .5, weave: 1.15, purse: 1500 },
  { id: 'thirdrail', name: 'Third Rail', district: 'loop', car: 'meridian', line: 'Lives under the L. Do not touch.', pace: 63, nerve: .55, weave: 1.25, purse: 2000 },
  { id: 'nosignal', name: 'No Signal', district: 'wacker', car: 'kinzie', line: 'You lose the map down here, and then you lose the race.', pace: 62, nerve: .4, weave: 1.15, purse: 2400 },
  { id: 'whitecap', name: 'Whitecap', district: 'lake', car: 'sheridan', line: 'Only comes out when the lake does.', pace: 66, nerve: .5, weave: 1.2, purse: 3000 },
  { id: 'lastexit', name: 'Last Exit', district: 'skyway', car: 'zephyr', line: 'Nobody has seen the front of it for long.', pace: 70, nerve: .45, weave: 1.15, purse: 4000 },
] as const satisfies readonly Rival[];
export type RivalId = (typeof RIVALS)[number]['id'];
export const rivalOf = (district: DistrictId): (typeof RIVALS)[number] => RIVALS.find((r) => r.district === district)!;

/** Metres between the cars that settle it on the spot, and the length of road that settles it otherwise. */
export const CLEAR = 150, SECTOR = 2800;
/** Metres before a rival can win by a clear gap, so being boxed in at the start is not the end of it. */
const GRACE = 900;
/** Metres of a run before anyone turns up, before a rival met by appointment does, and between one duel and the next. */
const OPENING = 1500, APPOINTMENT = 350, REST = 1800;
/** Where a rival joins the road from the player, metres, and the speed over which it has to be caught instead. */
const FROM = { behind: -170, ahead: 420 } as const, FLYING = 44;
/** Seconds a rival spends trying to draw level, and seconds from the first flash of its beams to the start. */
const PATIENCE = 40, CALL = 2.6;
/** How near counts as level, and how far apart the two may be when it starts, metres. */
const LEVEL = 26, START = 55;
/** The lead changes hands once a car is this far in front, metres. */
const NOSE = 5;

function together({ player, traffic }: Sim, i: number): boolean {
  const split = splitAt(player.s);
  return split === splitAt(traffic.s[i]!) && (!split || branchAt(split, player.d) === branchAt(split, traffic.d[i]!));
}

/** Who has won, with the player `gap` metres ahead and the leader `raced` metres into the sector. Null while it is still on. */
export function verdict(gap: number, raced: number): 'won' | 'lost' | null {
  if (gap >= CLEAR) return 'won';
  if (gap <= -CLEAR && raced > GRACE) return 'lost';
  return raced < SECTOR ? null : gap > 0 ? 'won' : 'lost';
}

export type DuelEvent =
  /** A rival has drawn level and is flashing its beams. */
  | { readonly kind: 'challenge' }
  /** The race is on. */
  | { readonly kind: 'duel' }
  | { readonly kind: 'lost' };

/** One race at a time against whoever owns the road. The rival itself is a vehicle in the traffic. */
export class Duel {
  phase: 'idle' | 'approach' | 'challenge' | 'race' = 'idle';
  /** Unboxed per-step scalars: 0=gap, 1=raced, 2=t, 3=due, 4=from. */
  private readonly f = new Float64Array([0, 0, 0, OPENING, 0]);
  /** Metres the player is ahead of the rival, negative when behind. */
  get gap(): number { return this.f[0]!; } set gap(v: number) { this.f[0] = v; }
  /** Metres of the sector the leader has covered. */
  get raced(): number { return this.f[1]!; } set raced(v: number) { this.f[1] = v; }
  /** Index in RIVALS of whoever was met last. */
  rival = 0;
  /** Beaten on this run. */
  readonly beaten: RivalId[] = [];
  readonly events: DuelEvent[] = [];
  /** Who may turn up: nobody, the owner of whatever district the player is in, or first of all one by appointment. */
  private guests: 'nobody' | 'locals' | RivalId = 'nobody';
  /** One bit for each rival already met on this run. */
  private met = 0;
  private leading = false;
  /** Knocks taken when the lead last changed hands. */
  private hits = 0;

  reset(): void {
    this.phase = 'idle';
    this.f.fill(0);
    this.met = this.hits = 0;
    this.beaten.length = this.events.length = 0;
    this.invite('nobody');
  }

  invite(guests: Duel['guests']): void {
    this.guests = guests;
    this.f[3] = guests === 'locals' || guests === 'nobody' ? OPENING : APPOINTMENT;
  }

  step(dt: number, sim: Sim): void {
    if (this.guests === 'nobody') return;
    const { player, traffic, scoring, track } = sim, i = traffic.rivalAt(), f = this.f;
    if (this.phase === 'idle') {
      if (scoring.distance < f[3]!) return;
      if (i < 0) return this.meet(sim);
      if (this.met >> this.rival & 1) return;
      this.phase = 'approach';
    }
    const { pace } = RIVALS[this.rival]!;
    if (i < 0) return this.end(scoring.distance);
    const gap = f[0] = track.delta(traffic.s[i]!, player.s);
    const t = f[2] = f[2]! + dt;
    if (this.phase === 'approach') {
      // It comes up quickly from behind, or idles along and gets moving as the player closes in.
      traffic.cruise[i] = gap > 0 ? player.v + 15 : Math.max(24, player.v - Math.max(4, Math.min(30, -gap / 8)));
      if (Math.abs(gap) < LEVEL && together(sim, i)) {
        this.phase = 'challenge';
        f[2] = 0;
        this.events.push({ kind: 'challenge' });
      } else if (t > PATIENCE) {
        traffic.cruise[i] = 26;
        this.end(scoring.distance);
      }
      return;
    }
    if (this.phase === 'challenge') {
      // Three pulls on the stalk, and it keeps the player company until they are done.
      traffic.beams = t < 1.2 && t % .4 < .2 ? 1 : 0;
      traffic.cruise[i] = Math.max(30, player.v + (gap > 4 ? 5 : gap < -14 ? -4 : 1));
      if (t < CALL) return;
      if (Math.abs(gap) > START || !together(sim, i)) {
        this.phase = 'approach';
        f[2] = 0;
        return;
      }
      this.phase = 'race';
      this.met |= 1 << this.rival;
      f[4] = scoring.distance;
      this.leading = gap > 0;
      this.hits = scoring.hits;
      traffic.cruise[i] = pace;
      this.events.push({ kind: 'duel' });
      return;
    }
    const raced = f[1] = scoring.distance - f[4]! + Math.max(0, -gap);
    if (this.leading ? gap < -NOSE : gap > NOSE) {
      this.leading = !this.leading;
      if (this.leading && scoring.hits === this.hits) scoring.overtake();
      this.hits = scoring.hits;
    }
    const result = verdict(gap, raced);
    if (!result) return;
    if (result === 'won') {
      this.beaten.push(RIVALS[this.rival]!.id);
      scoring.beat(gap >= CLEAR);
      traffic.cruise[i] = 33;
    } else this.events.push({ kind: 'lost' });
    this.end(scoring.distance);
  }

  private end(distance: number): void {
    const raced = this.phase === 'race';
    this.phase = 'idle';
    this.f[2] = this.f[1] = 0;
    this.f[3] = distance + (raced ? REST : 300);
    if (raced) this.guests = 'locals';
  }

  /** Bring on whoever is next, once the road here allows it. */
  private meet({ player, traffic, scoring, track }: Sim): void {
    const { guests } = this;
    this.f[3] = scoring.distance + 20;
    let next = -1;
    if (guests === 'locals') {
      const id = districtAt(player.s).id;
      for (let i = 0; i < RIVALS.length; i++) if (RIVALS[i]!.district === id) { next = i; break; }
    } else {
      for (let i = 0; i < RIVALS.length; i++) if (RIVALS[i]!.id === guests) { next = i; break; }
    }
    // Not with the road about to divide, when the two could end up on different halves of it.
    if (this.met >> next & 1 || splitAt(player.s) !== splitAt(track.wrap(player.s + 500))) return;
    const flying = player.v > FLYING;
    if (!traffic.send(next, player, flying ? FROM.ahead : FROM.behind, flying ? 38 : player.v + 10)) return;
    this.rival = next;
    this.phase = 'approach';
    this.f[2] = 0;
  }
}
