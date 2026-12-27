import { type DistrictId, districtAt } from '../world/corridor';
import { splitAt } from '../world/fork';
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
  /** Metres the player is ahead of the rival, negative when behind. */
  gap = 0;
  /** Metres of the sector the leader has covered. */
  raced = 0;
  /** Index in RIVALS of whoever was met last. */
  rival = 0;
  /** Beaten on this run. */
  readonly beaten: RivalId[] = [];
  readonly events: DuelEvent[] = [];
  /** Who may turn up: nobody, the owner of whatever district the player is in, or first of all one by appointment. */
  private guests: 'nobody' | 'locals' | RivalId = 'nobody';
  /** One bit for each rival already met on this run. */
  private met = 0;
  private t = 0;
  /** Metres into the run when the next rival is due, and when this race began. */
  private due = OPENING;
  private from = 0;
  private leading = false;
  /** Knocks taken when the lead last changed hands. */
  private hits = 0;

  reset(): void {
    this.phase = 'idle';
    this.gap = this.raced = this.met = this.t = this.from = this.hits = 0;
    this.beaten.length = this.events.length = 0;
    this.invite('nobody');
  }

  invite(guests: Duel['guests']): void {
    this.guests = guests;
    this.due = guests === 'locals' || guests === 'nobody' ? OPENING : APPOINTMENT;
  }

  step(dt: number, sim: Sim): void {
    if (this.guests === 'nobody') return;
    const { player, traffic, scoring, track } = sim, i = traffic.rivalAt();
    if (this.phase === 'idle') {
      if (scoring.distance >= this.due && i < 0) this.meet(sim);
      return;
    }
    const { pace } = RIVALS[this.rival]!;
    if (i < 0) return this.end(scoring.distance);
    this.gap = track.delta(traffic.s[i]!, player.s);
    this.t += dt;
    if (this.phase === 'approach') {
      // It comes up quickly from behind, or idles along and gets moving as the player closes in.
      traffic.cruise[i] = this.gap > 0 ? player.v + 15 : Math.max(24, player.v - Math.max(4, Math.min(30, -this.gap / 8)));
      if (Math.abs(this.gap) < LEVEL) {
        this.phase = 'challenge';
        this.t = 0;
        this.events.push({ kind: 'challenge' });
      } else if (this.t > PATIENCE) {
        // Never got near. It turns off, and tries again shortly.
        traffic.cruise[i] = 26;
        this.phase = 'idle';
        this.due = scoring.distance + 300;
      }
      return;
    }
    if (this.phase === 'challenge') {
      // Three pulls on the stalk, and it keeps the player company until they are done.
      traffic.beams = this.t < 1.2 && this.t % .4 < .2 ? 1 : 0;
      traffic.cruise[i] = Math.max(30, player.v + (this.gap > 4 ? 5 : this.gap < -14 ? -4 : 1));
      if (this.t < CALL) return;
      if (Math.abs(this.gap) > START) {
        this.phase = 'approach';
        this.t = 0;
        return;
      }
      this.phase = 'race';
      this.met |= 1 << this.rival;
      this.from = scoring.distance;
      this.leading = this.gap > 0;
      this.hits = scoring.hits;
      traffic.cruise[i] = pace;
      this.events.push({ kind: 'duel' });
      return;
    }
    this.raced = scoring.distance - this.from + Math.max(0, -this.gap);
    if (this.leading ? this.gap < -NOSE : this.gap > NOSE) {
      this.leading = !this.leading;
      if (this.leading && scoring.hits === this.hits) scoring.overtake();
      this.hits = scoring.hits;
    }
    const result = verdict(this.gap, this.raced);
    if (!result) return;
    if (result === 'won') {
      this.beaten.push(RIVALS[this.rival]!.id);
      scoring.beat(this.gap >= CLEAR);
      traffic.cruise[i] = 33;
    } else this.events.push({ kind: 'lost' });
    this.end(scoring.distance);
  }

  private end(distance: number): void {
    this.phase = 'idle';
    this.t = this.raced = 0;
    this.due = distance + REST;
    if (this.guests !== 'nobody') this.guests = 'locals';
  }

  /** Bring on whoever is next, once the road here allows it. */
  private meet({ player, traffic, scoring, track }: Sim): void {
    const { guests } = this;
    this.due = scoring.distance + 20;
    const next = RIVALS.findIndex((r) => guests === 'locals' ? r.district === districtAt(player.s).id : r.id === guests);
    // Not with the road about to divide, when the two could end up on different halves of it.
    if (this.met >> next & 1 || splitAt(player.s) !== splitAt(track.wrap(player.s + 500))) return;
    const flying = player.v > FLYING;
    if (!traffic.send(next, player, flying ? FROM.ahead : FROM.behind, flying ? 38 : player.v + 10)) return;
    this.rival = next;
    this.phase = 'approach';
    this.t = 0;
  }
}
