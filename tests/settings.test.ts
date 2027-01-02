import { afterEach, describe, expect, it, vi } from 'vitest';
import { buy, starsOf, upgrade } from '../src/career/career';
import { objectives } from '../src/career/daily';
import { WEATHERS } from '../src/sim/storm';
import { CROWDS } from '../src/sim/traffic';
import { keep, loadSaved, onStore, progressOf, refreshProgress, store, takeProgress } from '../src/ui/settings';

const stored = (text: string | null) => vi.stubGlobal('localStorage', { getItem: () => text });
afterEach(() => vi.unstubAllGlobals());

describe('saved settings', () => {
  it('keeps the good fields of a damaged save and drops the rest', () => {
    stored(JSON.stringify({ quality: 9, camera: 'cockpit', car: 'kspec', accent: 'plaid', volume: 4, music: 0.2, metric: true, autoGas: 'no', track: 7, best: { score: 'lots' }, career: { owned: ['car:kspec'] } }));
    expect(loadSaved(5)).toEqual({
      version: 2, quality: null, native4K: false, camera: 'cockpit', car: 'kspec', accent: 'magenta', paint: 'factory', wheels: 'factory', glow: 'none', volume: 0.8, music: 0.2, effects: 1, metric: true, autoGas: false, rain: null, crowd: 1, track: null, best: null,
      career: { credits: 0, rep: 0, owned: ['car:kspec'], stages: {}, stars: {}, marks: {} },
    });
  });

  it('remembers every slider and switch, and plays the road in full for a save from before it had its own level', () => {
    let disk: string | null = JSON.stringify({ version: 2, volume: .5, music: .3 });
    vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    expect(loadSaved(5)).toMatchObject({ volume: .5, music: .3, effects: 1 });
    const picked = { volume: .4, music: 0, effects: .25, quality: 2, native4K: true, camera: 'hood', metric: true, autoGas: true } as const;
    keep(Object.assign(loadSaved(5), picked));
    expect(loadSaved(5)).toMatchObject(picked);
    for (const effects of [-1, 1.5, '1', null]) {
      disk = JSON.stringify({ version: 2, ...picked, effects });
      expect(loadSaved(5)).toMatchObject({ ...picked, effects: 1 });
    }
  });

  it('remembers the weather of a quick run, and lets the fronts through when the save holds any other rain', () => {
    let disk: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    for (const { rain } of WEATHERS) {
      keep(Object.assign(loadSaved(5), { rain }));
      expect(loadSaved(5).rain).toBe(rain);
    }
    for (const rain of ['1', .5, -1, 7, true, [], {}, 'Squall', undefined]) {
      disk = JSON.stringify({ rain, metric: true });
      expect(loadSaved(5)).toMatchObject({ rain: null, metric: true });
    }
    disk = '{"rain":1e400}';
    expect(loadSaved(5).rain).toBeNull();
  });

  it('remembers the traffic of a quick run on this device alone, and puts regular traffic in place of any other', () => {
    let disk: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    const cloud = vi.fn(), regular = JSON.stringify(progressOf(loadSaved(5)));
    onStore(cloud);
    expect(loadSaved(5).crowd).toBe(1);
    for (const { crowd } of CROWDS) {
      keep(Object.assign(loadSaved(5), { crowd }));
      expect(loadSaved(5).crowd).toBe(crowd);
      expect(JSON.stringify(progressOf(loadSaved(5)))).toBe(regular);
    }
    expect(cloud).not.toHaveBeenCalled();
    for (const crowd of ['1.3', 1.35, null, undefined]) {
      disk = JSON.stringify({ crowd, metric: true });
      expect(loadSaved(5)).toMatchObject({ crowd: 1, metric: true });
    }
    disk = '{"crowd":1e400}';
    expect(loadSaved(5).crowd).toBe(1);
  });

  it('retains the best score when its ghost recording is truncated', () => {
    const score = { score: 3200, combo: 6, topMph: 145, miles: 4 };
    stored(JSON.stringify({ best: { ...score, replay: { car: 'gt90', speed: 44, path: [100, 925, 0, 540, 925] } } }));
    expect(loadSaved(5).best).toEqual({ ...score, replay: undefined });
  });

  it('falls back to the fastback when the saved car is unknown or was never bought', () => {
    for (const car of ['hovercraft', 'zephyr', 'constructor']) {
      stored(JSON.stringify({ car }));
      expect(loadSaved(5).car).toBe('gt90');
    }
  });

  it('keeps the equipped car, finish, cabin and best drive from before the garage on the next visit', () => {
    const old = {
      quality: 2, native4K: true, camera: 'cockpit', car: 'interceptor', paint: 'pearl', accent: 'ice',
      volume: .55, music: .3, metric: true, autoGas: false,
      best: { score: 4800, combo: 8, topMph: 175, miles: 4, replay: { car: 'kspec', speed: 44, path: [100, 925, 0, 540, 925, 0] } },
    };
    let disk = JSON.stringify(old);
    vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    store(loadSaved(5));
    expect(loadSaved(5)).toMatchObject({ ...old, career: { owned: ['car:interceptor', 'paint:pearl', 'accent:ice'] } });
    stored(JSON.stringify({ ...old, career: { owned: [] } }));
    expect(loadSaved(5)).toMatchObject({ car: 'gt90', paint: 'factory', accent: 'magenta' });
  });

  it('brings a career back exactly as it was left', () => {
    let disk: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    const saved = loadSaved(5), { career } = saved;
    Object.assign(career, { credits: 9000, rep: 60_000 });
    expect(buy(career, 'car', 'halsted')).toBe(true);
    expect(buy(career, 'paint', 'ember')).toBe(true);
    expect(upgrade(career, 'gt90', 'tyres')).toBe(true);
    career.stars['first-shift'] = 2;
    career.marks['clean-sprint'] = 47.3;
    Object.assign(saved, { paint: 'ember', car: 'halsted' });
    store(saved);
    const back = loadSaved(5);
    expect(back).toEqual(saved);
    expect(starsOf(back.career)).toBe(2);
    expect(back.career.stages.gt90?.tyres).toBe(1);
  });

  it('loses nothing from a garage saved when it held seven cars', () => {
    const fitted = { turbo: 3, tyres: 2, brakes: 1, aero: 3, tank: 0 };
    const m11 = {
      quality: 1, native4K: false, camera: 'hood', car: 'zephyr', paint: 'blackout', wheels: 'factory', glow: 'none', accent: 'ice',
      volume: .7, music: .45, metric: true, track: null,
      best: { score: 48210, combo: 31, topMph: 237, miles: 12.4, replay: { car: 'meridian', speed: 44, path: [100, 925, 0, 540, 925, 0] } },
      career: {
        credits: 18250, rep: 61400,
        owned: ['car:halsted', 'car:kspec', 'car:stateline', 'car:interceptor', 'car:meridian', 'car:zephyr', 'paint:blackout', 'accent:ice'],
        stages: { gt90: fitted, kspec: fitted, zephyr: fitted }, stars: { 'first-shift': 3, 'toll-tow': 2, 'clean-sprint': 1 },
      },
    };
    const marks = { 'first-shift': 18, 'clean-sprint': 47.3 };
    // The first of these came before the gas pedal and the best marks.
    for (const { before, held } of [{ before: m11, held: {} }, { before: { ...m11, autoGas: false, career: { ...m11.career, marks } }, held: marks }]) {
      let disk = JSON.stringify(before);
      vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
      const saved = loadSaved(5);
      expect(saved).toEqual({ ...before, version: 2, effects: 1, autoGas: false, rain: null, crowd: 1, career: { ...before.career, marks: held } });
      // The new cars are for sale beside the old ones, and buying one takes nothing else away.
      expect(buy(saved.career, 'car', 'cybertruck')).toBe(true);
      store(saved);
      expect(loadSaved(5).career).toEqual({ ...before.career, marks: held, credits: 14250, owned: [...before.career.owned, 'car:cybertruck'] });
    }
  });

  it('gives every older save the gas pedal and changes nothing else in it', () => {
    const career = {
      credits: 31400, rep: 88000, owned: ['car:cybertruck', 'car:calumet', 'paint:ember', 'wheels:turbine', 'glow:violet'],
      stages: { cybertruck: { turbo: 2, tyres: 3, brakes: 1, aero: 0, tank: 3 } }, stars: { 'first-shift': 3, runway: 2 }, marks: { 'first-shift': 21, runway: 188.4 },
    };
    const garage = {
      quality: 2, native4K: false, camera: 'far', car: 'cybertruck', paint: 'ember', wheels: 'turbine', glow: 'violet', accent: 'magenta',
      volume: .5, music: .25, metric: false, track: 'i90-eastbound',
      best: { score: 91200, combo: 44, topMph: 201, miles: 21.7, replay: { car: 'cybertruck', speed: 44, path: [100, 925, 0, 540, 925, 0] } }, career,
    };
    // These versions wrote the default down with everything else, so `true` in them says nothing about the driver.
    for (const autoGas of [true, false, undefined]) {
      let disk = JSON.stringify({ ...garage, autoGas });
      vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
      const saved = loadSaved(5);
      expect(saved).toEqual({ ...garage, version: 2, effects: 1, autoGas: false, rain: null, crowd: 1 });
      // Asked for since, it stays on.
      saved.autoGas = true;
      store(saved);
      expect(loadSaved(5)).toEqual({ ...garage, version: 2, effects: 1, autoGas: true, rain: null, crowd: 1 });
    }
  });

  it('leaves a save from before there were rivals exactly as it was', () => {
    const before = { credits: 5120, rep: 9000, owned: ['paint:ember'], stages: {}, stars: { 'first-shift': 2 }, marks: { 'first-shift': 12 } };
    stored(JSON.stringify({ version: 2, paint: 'ember', career: before }));
    const saved = loadSaved(5);
    expect(JSON.stringify(saved.career)).toBe(JSON.stringify(before));
    expect(progressOf(saved)).not.toHaveProperty('career.rivals');
  });

  it('leaves a save from before there were speed traps exactly as it was, and keeps the records of one that has them', () => {
    const before = { credits: 5120, rep: 9000, owned: ['paint:ember'], stages: {}, stars: { 'first-shift': 2 }, marks: { 'first-shift': 12 }, rivals: ['redeye'] };
    stored(JSON.stringify({ version: 2, career: before }));
    expect(JSON.stringify(loadSaved(5).career)).toBe(JSON.stringify(before));

    stored(JSON.stringify({ version: 2, career: { ...before, traps: { skyway: 171.4, addams: 142, nowhere: 200, loop: 'fast', lake: -3 } } }));
    const saved = loadSaved(5);
    expect(JSON.stringify(saved.career.traps)).toBe('{"addams":142,"skyway":171.4}');
    expect(progressOf(saved)!.career.traps).toEqual({ addams: 142, skyway: 171.4 });
  });

  it('leaves a save from before there were daily objectives exactly as it was, and keeps the progress of one that has them', () => {
    const before = { credits: 5120, rep: 9000, owned: ['paint:ember'], stages: {}, stars: { 'first-shift': 2 }, marks: { 'first-shift': 12 } };
    stored(JSON.stringify({ version: 2, career: before }));
    expect(JSON.stringify(loadSaved(5).career)).toBe(JSON.stringify(before));

    const day = '2027-01-02', marks = objectives(day).map(({ target }) => target / 2);
    stored(JSON.stringify({ version: 2, career: { ...before, daily: { day, marks } } }));
    const saved = loadSaved(5);
    expect(saved.career.daily).toEqual({ day, marks });
    expect(progressOf(saved)!.career.daily).toEqual({ day, marks });
  });

  it('caps daily progress at its targets and drops any it cannot read', () => {
    const day = '2027-01-02', career = { credits: 125, rep: 40 };
    stored(JSON.stringify({ career: { ...career, daily: { day, marks: [9e9, 0, 9e9] } } }));
    const [first, , third] = objectives(day);
    expect(loadSaved(5).career.daily).toEqual({ day, marks: [first!.target, 0, third!.target] });
    for (const daily of [7, null, [], {}, { day }, { day, marks: [1, 2] }, { day, marks: [1, 2, 3, 4] }, { day, marks: [1, -2, 3] }, { day, marks: ['1', 2, 3] }, { day: 'today', marks: [1, 2, 3] }, { day: 20270102, marks: [1, 2, 3] }]) {
      stored(JSON.stringify({ career: { ...career, daily } }));
      expect(loadSaved(5).career, JSON.stringify(daily)).toEqual({ ...career, owned: [], stages: {}, stars: {}, marks: {} });
    }
  });

  it('keeps the rivals beaten and what was won off them, and only the ones there are', () => {
    stored(JSON.stringify({ version: 2, paint: 'whitecap', glow: 'lastexit', career: { credits: 0, rep: 0, owned: [], stages: {}, stars: {}, rivals: ['whitecap', 'nobody', 'redeye', 'whitecap', 7] } }));
    const saved = loadSaved(5);
    expect(saved.career.rivals).toEqual(['redeye', 'whitecap']);
    expect([saved.paint, saved.glow]).toEqual(['whitecap', 'none']);
  });

  it('throws out what a hand-edited career could not hold', () => {
    stored(JSON.stringify({ career: { credits: -5, rep: 1.5, owned: ['car:zephyr', 'car:zephyr', 'car:tank', 'toString:x', 9], stages: { gt90: { turbo: 2, tyres: 40 }, tank: { turbo: 1 } }, stars: { 'first-shift': 3, 'loop-trap': 12, nowhere: 3 }, marks: { 'first-shift': 18, 'loop-trap': 'fast', runway: -4, nowhere: 9 } } }));
    expect(loadSaved(5).career).toEqual({
      credits: 0, rep: 0, owned: ['car:zephyr'], stages: { gt90: { turbo: 2, tyres: 0, brakes: 0, aero: 0, tank: 0 } }, stars: { 'first-shift': 3 }, marks: { 'first-shift': 18 },
    });
  });

  it('does not fit upgrades from a damaged save when buying a locked car', () => {
    stored(JSON.stringify({ career: { credits: 9000, rep: 60000, stages: { halsted: { turbo: 3 } } } }));
    const { career } = loadSaved(5);
    expect(buy(career, 'car', 'halsted')).toBe(true);
    expect(upgrade(career, 'halsted', 'turbo')).toBe(true);
    expect(career.stages.halsted?.turbo).toBe(1);
  });

  it('drops overflowing records without losing the rest of the career', () => {
    stored('{"best":{"score":1e400,"combo":1,"topMph":98,"miles":1},"career":{"credits":125,"marks":{"runway":1e400},"traps":{"lake":1e400}}}');
    const { best, career } = loadSaved(5);
    expect([best, career.credits, career.marks, career.traps]).toEqual([null, 125, {}, undefined]);
  });

  it('starts fresh when storage is blocked or unreadable', () => {
    const fresh = (stored(null), loadSaved(5));
    stored('{oops');
    expect(loadSaved(5)).toEqual(fresh);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); } });
    expect(loadSaved(5)).toEqual(fresh);
  });

  describe('between devices', () => {
    const disks = () => {
      let disk: string | null = null;
      vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => { disk = text; } });
    };
    const replay = { car: 'gt90' as const, speed: 44, path: [100, 925, 0, 540, 925, 0] };
    const best = { score: 3200, combo: 6, topMph: 145, miles: 4 };

    it('keeps a weather change from overwriting a run banked in another tab', () => {
      disks();
      const hub = loadSaved(5), road = loadSaved(5);
      road.career.credits = 420;
      road.best = { ...best, replay };
      store(road);
      hub.rain = 1;
      keep(hub);
      expect(loadSaved(5)).toEqual({ ...road, rain: 1 });
    });

    it('banks a run without reverting the traffic picked in another tab', () => {
      disks();
      const hub = loadSaved(5), road = loadSaved(5);
      hub.crowd = .65;
      keep(hub);
      road.best = { ...best, replay };
      store(road);
      expect(loadSaved(5)).toEqual({ ...road, crowd: .65 });
      road.volume = .3;
      keep(road);
      expect(loadSaved(5)).toEqual({ ...road, crowd: .65 });
    });

    it('retries a traffic choice when banking after storage was full', () => {
      disks();
      const saved = loadSaved(5);
      keep(saved);
      vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new DOMException('Full', 'QuotaExceededError'); });
      saved.crowd = .65;
      keep(saved);
      expect(loadSaved(5).crowd).toBe(1);
      saved.best = best;
      store(saved);
      expect(loadSaved(5)).toEqual(saved);
    });

    it('never evicts a stored ghost to make room for a weather change', () => {
      let disk = '', quota = 1e6;
      vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => {
        if (text.length > quota) throw new DOMException('Full', 'QuotaExceededError');
        disk = text;
      } });
      const saved = loadSaved(5);
      saved.best = { ...best, replay };
      saved.rain = 1;
      store(saved);
      quota = disk.length;
      saved.rain = .2;
      keep(saved);
      expect(saved.rain).toBe(.2);
      expect(loadSaved(5).best?.replay).toEqual(replay);
    });

    it('still banks the run when the ghost would exceed the storage quota', () => {
      let disk: string | null = null;
      vi.stubGlobal('localStorage', { getItem: () => disk, setItem: (_: string, text: string) => {
        if (text.includes('"replay"')) throw new DOMException('Full', 'QuotaExceededError');
        disk = text;
      } });
      const saved = loadSaved(5);
      saved.best = { ...best, replay };
      saved.career.credits = 420;
      store(saved);
      expect(loadSaved(5)).toMatchObject({ best, career: { credits: 420 } });
      const other = loadSaved(5);
      other.volume = .3;
      keep(other);
      refreshProgress(saved);
      expect(saved.best.replay).toBe(replay);
    });

    it('takes the progress and leaves the settings and the ghost', () => {
      disks();
      const phone = loadSaved(5), desk = loadSaved(5);
      Object.assign(phone, { quality: 3, volume: .2, rain: 1, best: { ...best, replay }, paint: 'ember' });
      Object.assign(phone.career, { credits: 640, rep: 900, owned: ['paint:ember'] });
      Object.assign(desk, { quality: 0, native4K: true, rain: .2 });
      takeProgress(desk, JSON.parse(JSON.stringify(progressOf(phone))));
      expect(desk).toEqual({ ...phone, quality: 0, native4K: true, volume: .8, rain: .2, best });
      expect(loadSaved(5)).toEqual(desk);
    });

    it('keeps the ghost while its run is still the best, and drops it when it is not', () => {
      disks();
      const saved = loadSaved(5);
      saved.best = { ...best, replay };
      const progress = progressOf(saved)!;
      takeProgress(saved, { ...progress, career: { ...progress.career, credits: 50 } });
      expect([saved.best.replay, saved.career.credits]).toEqual([replay, 50]);
      takeProgress(saved, { ...progress, best: { ...best, score: 9000 } });
      expect(saved.best).toEqual({ ...best, score: 9000, replay: undefined });
    });

    it('takes a different run with the same score without attaching the old ghost', () => {
      disks();
      const saved = loadSaved(5), tied = { ...best, miles: 5 };
      saved.best = { ...best, replay };
      takeProgress(saved, { ...progressOf(saved)!, best: tied });
      expect(loadSaved(5).best).toEqual(tied);
    });

    it('never imports a ghost embedded in a cloud best', () => {
      disks();
      const saved = loadSaved(5);
      saved.career.credits = 10;
      takeProgress(saved, { ...progressOf(saved)!, best: { ...best, replay } });
      expect(saved.best).toEqual(best);
      expect(loadSaved(5).best).toEqual(best);
    });

    it('reads the same after a visit, whatever order things were won in', () => {
      disks();
      const saved = loadSaved(5);
      saved.career.stars = { 'clean-sprint': 1, 'first-shift': 2 };
      saved.career.stages = { halsted: { turbo: 1, tyres: 0, brakes: 0, aero: 0, tank: 0 } };
      store(saved);
      expect(JSON.stringify(progressOf(loadSaved(5)))).toBe(JSON.stringify(progressOf(saved)));
    });

    it('has nothing to send for a new driver, and only progress is worth sending', () => {
      disks();
      const saved = loadSaved(5), sent = vi.fn();
      onStore(sent);
      keep(Object.assign(saved, { volume: .3, rain: 1, accent: 'magenta' }));
      expect([progressOf(saved), sent.mock.calls.length]).toEqual([null, 0]);
      saved.career.credits = 10;
      store(saved);
      expect([progressOf(saved)?.career.credits, sent.mock.calls.length]).toEqual([10, 1]);
    });
  });
});
