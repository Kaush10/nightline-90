import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type Challenge, CHALLENGES } from '../src/career/challenges';
import { Game } from '../src/game';
import { makeControls } from '../src/sim/player';
import { Sim } from '../src/sim/sim';
import { WEATHERS } from '../src/sim/storm';
import { loadSaved } from '../src/ui/settings';
import { DISTRICTS } from '../src/world/corridor';
import { Track } from '../src/world/track';

vi.mock('../src/ui/hud', () => ({ dial: () => {} }));
vi.mock('../src/ui/photo', () => ({ bindPhoto: () => () => {} }));
vi.mock('../src/ui/replayDeck', () => ({ ReplayDeck: class {} }));

/** Stands in for the picture, the sound and the page: takes any call and remembers what is set on it. */
function idle(own: object = {}): never {
  return new Proxy(Object.assign(() => {}, own), {
    get: (node, key) => Reflect.has(node, key) ? Reflect.get(node, key) : (Reflect.set(node, key, idle()), Reflect.get(node, key)),
  }) as never;
}

const track = new Track(), ghost = { car: 'gt90' as const, speed: 44, path: [100, 925, 0, 540, 925, 0] };
const lake = DISTRICTS.find(({ id }) => id === 'lake')!.start;

/** The game on its title screen, for a driver who last picked `rain` and has a best run to race. */
function parked(rain: number | null) {
  const saved = Object.assign(loadSaved(5), { rain, best: { score: 1, combo: 1, topMph: 90, miles: 1, replay: ghost } }), sim = new Sim(track);
  const game = new Game(sim, idle({ sim, style: saved, hero: idle({ replay: undefined }) }), idle(), idle(), idle(), idle(), saved);
  return { game, sim, saved, held: () => sim.storm.held };
}

beforeEach(() => void vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }));
afterEach(() => void vi.unstubAllGlobals());

it.each(WEATHERS)('cruises, drives and starts again through $name', ({ rain }) => {
  const { game, sim, held } = parked(rain), through = () => [game.phase, held()];
  expect(through()).toEqual(['title', rain]);
  game.title(lake);
  expect(through()).toEqual(['title', rain]);
  game.play(lake);
  expect(through()).toEqual(['drive', rain]);
  for (let i = 0; i < 20; i++) sim.advance(.1, makeControls());
  if (rain !== null) expect(sim.storm.intensity).toBe(rain);
  for (let i = 0; i < 2; i++) {
    game.restart();
    expect(through()).toEqual(['drive', rain]);
  }
  game.title(lake);
  expect(through()).toEqual(['title', rain]);
});

it('keeps the weather of a quick run out of every challenge, duel and race against the best run', () => {
  const { game, held } = parked(.2);
  for (const challenge of CHALLENGES as readonly Challenge[]) {
    game.attempt(challenge);
    expect(held(), challenge.name).toBe(challenge.storm ?? null);
    game.restart();
    expect(held(), challenge.name).toBe(challenge.storm ?? null);
  }
  game.title(lake);
  expect(held()).toBe(.2);
  for (const race of [() => game.duel('whitecap', 'lake'), () => game.raceBest()]) {
    race();
    expect([game.phase, held()]).toEqual(['drive', null]);
    game.restart();
    expect(held()).toBeNull();
    game.title(lake);
    expect([game.phase, held()]).toEqual(['title', .2]);
  }
});

it('leaves Storm Survival in the squall, waves and all, whatever is picked on the hub', () => {
  const survival = CHALLENGES.find(({ id }) => id === 'storm-survival')!;
  const [calm, wild] = [.2, 1].map((rain) => {
    const { game, sim } = parked(rain), waves: number[] = [];
    game.attempt(survival);
    for (let t = 0; t < 30; t += .1) {
      sim.advance(.1, { ...makeControls(), throttle: .6 });
      if (sim.storm.waveActive && waves.at(-1) !== sim.storm.wave) waves.push(sim.storm.wave);
      expect(sim.storm.intensity).toBe(1);
    }
    return waves.length;
  });
  expect(calm).toBeGreaterThan(0);
  expect(calm).toBe(wild);
});
