import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type Challenge, CHALLENGES } from '../src/career/challenges';
import { Game } from '../src/game';
import { makeControls } from '../src/sim/player';
import { Sim, STEP } from '../src/sim/sim';
import { WEATHERS } from '../src/sim/storm';
import { CROWDS } from '../src/sim/traffic';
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

/** The game on its title screen, for a driver who last picked `rain` and `crowd` and has a best run to race. */
function parked(rain: number | null, crowd = 1) {
  const saved = Object.assign(loadSaved(5), { rain, crowd, best: { score: 1, combo: 1, topMph: 90, miles: 1, replay: ghost } }), sim = new Sim(track);
  const input: { lift(): void } = idle(), menu = { rev: vi.fn(), beams: vi.fn(), inSettings: false };
  const stage = idle({ sim, style: saved, hero: idle({ replay: undefined }), rig: idle({ photo: { active: false } }) });
  const game = new Game(sim, stage, input as never, idle(), idle(menu), idle(), saved);
  return { game, sim, saved, menu, input, held: () => sim.storm.held };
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

it('leaves the preview strike and its thunder out of a restart during a turn', () => {
  const { game, sim, saved } = parked(1), { storm, recording } = sim, controls = makeControls();
  storm.phase = 46.99;
  sim.advance(.05, controls);
  expect(storm.flash).toBeGreaterThan(0);
  saved.rain = .2;
  storm.turn(saved.rain);
  game.play(0);
  sim.advance(.1, controls);
  expect(storm.intensity).toBeGreaterThan(.2);
  const phase = storm.phase;
  game.restart();
  expect([storm.phase, storm.intensity, sim.windshield.water]).toEqual([phase, .2, .2]);
  const copy = new Sim(track, 90, recording);
  for (let i = 0; i < 40; i++) sim.advance(.1, controls);
  copy.recall(0);
  expect(copy.storm.flash).toBe(0);
  expect(sim.events.some(e => e.kind === 'thunder')).toBe(false);
  for (let n = recording.firstNote; n < recording.lastNote; n++) expect(recording.noteAt(n).kind).not.toBe('thunder');
});

it('starts challenge, rival and best-run recordings without any lightning from the hub', () => {
  const { game, sim } = parked(1), { storm, recording } = sim, controls = makeControls();
  for (const start of [() => game.attempt(CHALLENGES[0]!), () => game.duel('whitecap', 'lake'), () => game.raceBest()]) {
    game.title(0);
    storm.phase = 46.99;
    sim.advance(.05, controls);
    expect(storm.flash).toBeGreaterThan(0);
    start();
    expect(storm.flash).toBe(0);
    for (let i = 0; i < 40; i++) sim.advance(.1, controls);
    for (let n = recording.firstNote; n < recording.lastNote; n++) expect(recording.noteAt(n).kind).not.toBe('thunder');
  }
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

it('does not give the driver the trap the autopilot reached after the finish', () => {
  const { game, sim } = parked(null);
  game.attempt(CHALLENGES[0]!);
  sim.reset(1230, 1, 70);
  sim.scoring.nearMisses = 16;
  game.frame(.06);
  expect(game.phase).toBe('finish');
  expect(sim.scoring.clocked.addams).toBeUndefined();
  for (let i = 0; i < 4; i++) game.frame(.05);
  expect(sim.player.s).toBeGreaterThan(1240);
  expect(game.replay.notes().map(([event]) => event.kind)).not.toContain('trap');
});

it('starts the lake wave clock afresh after cruising in the rain', () => {
  const causeway = CHALLENGES.find(({ id }) => id === 'causeway')!;
  const firstWave = (rain: number) => {
    const { game, sim } = parked(rain), controls = makeControls();
    game.title(25000);
    for (let i = 0; i < 25; i++) sim.advance(.1, controls);
    game.attempt(causeway);
    for (let i = 1; i <= 5 / STEP; i++) {
      sim.advance(STEP, controls);
      if (sim.storm.waveActive) return i;
    }
    throw Error('No wave on the causeway');
  };
  expect(firstWave(1)).toBe(firstWave(.2));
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

it.each(CROWDS)('cruises, drives and starts again in $name traffic', ({ crowd }) => {
  const { game, sim: { traffic } } = parked(null, crowd), road = () => [game.phase, traffic.crowd];
  game.title(lake);
  expect(road()).toEqual(['title', crowd]);
  const cars = traffic.count;
  game.play(lake);
  expect([...road(), traffic.count]).toEqual(['drive', crowd, cars]);
  game.restart();
  expect(road()).toEqual(['drive', crowd]);
});

it('puts more cars on the road behind the hub for each busier pick', () => {
  const { game, sim, saved } = parked(null), cars = CROWDS.map(({ crowd }) => {
    saved.crowd = crowd;
    game.title(0);
    return sim.traffic.count;
  });
  expect(cars[1]).toBeGreaterThan(cars[0]!);
  expect(cars[2]).toBeGreaterThan(cars[1]!);
});

it('never starts a quick run in the traffic of the pick before', () => {
  const { game, sim, saved } = parked(null, .65), started = vi.spyOn(sim, 'beginRun');
  saved.crowd = 1.3;
  game.play(0);
  expect([game.phase, started.mock.calls.length]).toEqual(['title', 0]);
});

it('keeps the traffic of a quick run out of every challenge, duel and race against the best run', () => {
  for (const { crowd } of CROWDS) {
    const { game, sim } = parked(null, crowd), { traffic } = sim;
    for (const challenge of CHALLENGES as readonly Challenge[]) {
      game.attempt(challenge);
      expect(traffic.crowd, challenge.name).toBe(challenge.crowd ?? 1);
      game.restart();
      expect(traffic.crowd, challenge.name).toBe(challenge.crowd ?? 1);
    }
    game.title(lake);
    expect(traffic.crowd).toBe(crowd);
    for (const race of [() => game.duel('whitecap', 'lake'), () => game.raceBest()]) {
      race();
      expect([game.phase, traffic.crowd]).toEqual(['drive', 1]);
      game.restart();
      expect(traffic.crowd).toBe(1);
      game.title(lake);
      expect([game.phase, traffic.crowd]).toEqual(['title', crowd]);
    }
  }
});

it('gives the restart and lights controls to the car on show off the road, and takes them back on it', () => {
  const { game, sim, menu, input } = parked(null), flash = vi.spyOn(sim, 'flash');
  game.act('restart');
  input.lift();
  game.act('flash');
  expect([menu.rev.mock.calls, menu.beams.mock.calls.length, flash.mock.calls.length]).toEqual([[[true], [false]], 1, 0]);
  game.play(0);
  game.act('flash');
  game.act('restart');
  expect([menu.rev.mock.calls.length, menu.beams.mock.calls.length, flash.mock.calls.length]).toEqual([2, 1, 1]);
});
