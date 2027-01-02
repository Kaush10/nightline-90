import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MixInput } from '../src/audio/levels';
import { Mixer, type MixScene } from '../src/audio/mixer';
import type { SimEvent } from '../src/sim/sim';
import { plugIn } from './speakers';

const SHUT = ['radio', 'garage', 'career', 'settings', 'results', 'paused'] as const satisfies MixScene[];
const ROAD = ['tyre_hiss', 'rain_outside', 'train', 'engine_mid'] as const;
const pass: SimEvent = { kind: 'pass', clearance: .5, closing: 40, side: 1, heavy: false } as SimEvent;
const truck: SimEvent = { ...pass, heavy: true } as SimEvent;
const thunder: SimEvent = { kind: 'thunder', far: false } as SimEvent;
const razor: SimEvent = { kind: 'near-miss', grade: 'razor', combo: 1, side: 1 } as SimEvent;

let room: ReturnType<typeof plugIn>, mixer: Mixer, lifetime: AbortController;
const input: MixInput = { speed: 41, rpm: .6, throttle: .5, slide: 0, boosting: false, scraping: false, cabin: 0, open: 1, crossing: 0, rain: 1, draft: 0, tunnel: 0, presence: 1, rev: 0 };
const roll = (seconds = 3, over: Partial<MixInput> = {}, jet = Infinity) => {
  for (let t = 0; t < seconds; t += 1 / 60) {
    room.wait(1 / 60);
    mixer.update({ ...input, ...over }, { distance: 20, pan: 0 }, { distance: jet, pan: 0 }, 'gt90', { spray: 0, phase: 0, rate: 0 } as never, 1 / 60);
  }
};
const enter = (scene: MixScene, seconds?: number, over?: Partial<MixInput>) => {
  mixer.setScene(scene);
  roll(seconds, over);
};
const radio = () => room.through((mixer as unknown as { tone: unknown }).tone).loudness;

beforeEach(async () => {
  room = plugIn();
  lifetime = new AbortController();
  mixer = new Mixer('/', null, lifetime.signal);
  mixer.radio.on = false;
  mixer.setVolume(1, 1, 1);
  await mixer.unlock();
});
afterEach(() => vi.unstubAllGlobals());

describe('the road behind a screen', () => {
  it.each(SHUT)('is silent in %s, loops and one-shots alike', (scene) => {
    enter('drive');
    for (const stem of ROAD) expect(room.loop(stem), stem).toBeGreaterThan(.01);
    enter(scene);
    for (const stem of ROAD) expect(room.loop(stem), stem).toBeLessThan(1e-5);
    expect(room.shots(() => {
      for (const e of [pass, truck, thunder, razor]) mixer.event(e);
      roll(1, { crossing: 1 }, 100);
    })).toEqual([]);
  });

  it('is a distant wash on the title, with thunder but no traffic', () => {
    enter('drive');
    const full = room.loop('tyre_hiss');
    enter('menu');
    expect(room.loop('tyre_hiss') / full).toBeCloseTo(.3, 2);
    expect(room.shots(() => {
      mixer.event(pass);
      mixer.event(truck);
      roll(1, { crossing: 1 }, 100);
    })).toEqual([]);
    expect(room.shots(() => mixer.event(thunder)).map(({ stem }) => stem)).toEqual(['thunder']);
  });

  it('comes back in full on the drive and in a wreck', () => {
    enter('drive');
    const full = ROAD.map((stem) => room.loop(stem));
    for (const scene of ['garage', 'wreck', 'settings', 'drive'] as const) enter(scene);
    ROAD.forEach((stem, i) => expect(room.loop(stem), stem).toBeCloseTo(full[i]!, 5));
    for (const scene of ['drive', 'wreck'] as const) {
      enter(scene);
      expect(room.shots(() => mixer.event(pass)).map(({ stem }) => stem)).toEqual(['pass_car_b']);
      expect(room.shots(() => mixer.event(truck)).map(({ stem }) => stem)).toEqual(['pass_semi']);
      expect(room.shots(() => mixer.event(razor)).length).toBeGreaterThan(2);
    }
    expect(room.shots(() => roll(.1, {}, 100)).map(({ stem }) => stem)).toEqual(['jet']);
  });

  it('never jumps between any two screens', () => {
    const scenes = ['menu', ...SHUT, 'drive', 'wreck'] as const;
    for (const from of scenes) for (const to of scenes) {
      enter(from, 2);
      const before = room.loop('tyre_hiss');
      mixer.setScene(to);
      expect(room.loop('tyre_hiss'), `${from} to ${to}`).toBeCloseTo(before, 6);
      let last = before;
      for (let t = .005; t < .5; t += .005) {
        const now = room.loop('tyre_hiss', t);
        expect(Math.abs(now - last), `${from} to ${to}`).toBeLessThan(.02);
        last = now;
      }
    }
  });
});

describe('the car on show', () => {
  it('is heard when it is revved in the garage, and nowhere else behind a menu', () => {
    enter('garage');
    expect(room.loop('engine_mid')).toBeLessThan(1e-5);
    roll(1, { rev: 1, throttle: 1 });
    expect(room.loop('engine_mid')).toBeGreaterThan(.05);
    for (const stem of ['tyre_hiss', 'rain_outside', 'train']) expect(room.loop(stem), stem).toBeLessThan(1e-5);
    roll(1);
    expect(room.loop('engine_mid')).toBeLessThan(1e-5);
    enter('settings', 3, { rev: 1, throttle: 1 });
    expect(room.loop('engine_mid')).toBeLessThan(1e-5);
  });

  it('pops off the throttle in the bay', () => {
    enter('garage', 3, { rev: 1, rpm: 1, throttle: 1 });
    const [pop] = room.shots(() => roll(1 / 60, { rev: .9, rpm: .9, throttle: 0 }));
    expect(pop!.loudness).toBeGreaterThan(.01);
  });

  it('leaves the clicks of the menus alone', () => {
    enter('drive');
    const [click] = room.shots(() => mixer.ui('press'));
    enter('garage');
    expect(room.shots(() => mixer.ui('press'))[0]!.loudness).toBeCloseTo(click!.loudness, 6);
  });
});

describe('the radio', () => {
  it('plays in full on its own screen and on the drive, and sits back everywhere else', () => {
    enter('drive');
    const full = radio();
    enter('radio');
    expect(radio()).toBeCloseTo(full, 5);
    for (const scene of ['garage', 'career', 'settings', 'results', 'paused', 'wreck'] as const) {
      enter(scene);
      expect(radio(), scene).toBeLessThan(full * .8);
      expect(radio(), scene).toBeGreaterThan(0);
    }
  });
});

describe('the sliders', () => {
  it('turn the road down without touching the radio, and can be heard doing it in the settings', () => {
    enter('drive');
    const road = room.loop('tyre_hiss'), music = radio();
    mixer.setVolume(1, 1, .5);
    roll(2);
    expect(room.loop('tyre_hiss') / road).toBeCloseTo(.25, 3);
    expect(radio()).toBeCloseTo(music, 5);
    enter('settings');
    const [half] = room.shots(() => mixer.ui('road'));
    mixer.setVolume(1, 1, 1);
    roll(2);
    const [whole] = room.shots(() => mixer.ui('road'));
    expect(half!.loudness / whole!.loudness).toBeCloseTo(.25, 3);
  });
});

describe('the sounds of the road', () => {
  const urls: string[] = [];
  const stems = () => urls.filter((url) => url.endsWith('.mp3')).length;

  beforeEach(() => {
    urls.length = 0;
    const answer = fetch;
    vi.stubGlobal('fetch', (url: string) => (urls.push(url), answer(url)));
    mixer = new Mixer('./', null, lifetime.signal);
  });

  it('wait until the first picture is up, then arrive once', async () => {
    expect(stems()).toBe(0);
    mixer.load();
    expect(stems()).toBe(17);
    await mixer.unlock();
    mixer.load();
    expect(stems()).toBe(17);
    expect(urls.every((url) => url.startsWith('./audio/'))).toBe(true);
  });

  it('come with the first press when that beats the first picture', async () => {
    await mixer.unlock();
    expect(stems()).toBe(17);
  });
});
