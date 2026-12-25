import { describe, expect, it } from 'vitest';
import { CARS, type CarId, carOf, fitted, type PartId, STAGES, STOCK, topSpeed, type Tune } from '../src/sim/cars';
import { makeControls, MPH, Player } from '../src/sim/player';
import { STEP } from '../src/sim/sim';
import { Track } from '../src/world/track';

const track = new Track();

/** Hold the pedal down from `from` m/s for `seconds`, keeping the lane, or with the wheel turned for the first 0.9 s. */
function drive(id: CarId, from: number, seconds: number, steer = 0) {
  const car = new Player(track), c = makeControls();
  car.tune = carOf(id).tune;
  car.reset(200, 9, from);
  car.boost = 0;
  c.throttle = 1;
  let slide = 0, best = 0;
  for (let t = 0; t < seconds; t += STEP) {
    c.steer = steer && t < 0.9 ? steer : Math.max(-1, Math.min(1, (9 - car.d) * 0.3 - car.lateral * 0.35));
    car.step(STEP, c);
    slide = Math.max(slide, car.slide);
    best = Math.max(best, car.v);
  }
  return { mph: best * MPH, slide };
}
const launch = (id: CarId) => drive(id, 0, 3).mph, top = (id: CarId) => drive(id, 80, 60).mph;

describe('player cars', () => {
  it('starts everyone in the fastback, then asks more for each car after it', () => {
    expect(CARS.length).toBeGreaterThanOrEqual(6);
    expect(CARS[0]).toMatchObject({ id: 'gt90', price: 0, level: 1 });
    for (let i = 1; i < CARS.length; i++) {
      expect(CARS[i]!.price).toBeGreaterThan(CARS[i - 1]!.price);
      expect(CARS[i]!.level).toBeGreaterThan(CARS[i - 1]!.level);
    }
  });

  it('gives the interceptor the top end and the saloon the launch', () => {
    expect(top('interceptor')).toBeGreaterThan(top('gt90') + 8);
    expect(top('gt90')).toBeGreaterThan(top('kspec') + 4);
    expect(launch('kspec')).toBeGreaterThan(launch('gt90'));
    expect(launch('gt90')).toBeGreaterThan(launch('interceptor'));
    for (const { id } of CARS) expect(top(id)).toBeGreaterThan(180);
  });

  it('puts the dearest car ahead on the road and the hatch ahead away from the lights', () => {
    for (const { id } of CARS) if (id !== 'zephyr') expect(top('zephyr'), id).toBeGreaterThan(top(id));
    expect(launch('halsted')).toBeGreaterThan(launch('gt90'));
    expect(top('halsted')).toBeLessThan(top('gt90'));
  });

  it('lets the interceptor slide where the saloon holds on', () => {
    expect(drive('interceptor', 62, 1.4, 1).slide).toBeGreaterThan(drive('kspec', 62, 1.4, 1).slide + 0.05);
  });
});

describe('how each car feels', () => {
  /** Turn hard for half a second at 134 mph in light rain, then hold the wheel straight. */
  const swerve = (id: CarId, throttle: number) => {
    const car = new Player(track), c = makeControls();
    car.tune = carOf(id).tune;
    car.reset(250, 9.25, 60);
    c.throttle = throttle;
    let across = 0, slip = 0, lean = 0;
    for (let t = 0; t < 1.6; t += STEP) {
      c.steer = t < .5 ? 1 : 0;
      car.step(STEP, c, .5);
      if (!across && car.d > 12.45) across = t;
      slip = Math.max(slip, Math.abs(car.slip));
      lean = Math.max(lean, Math.abs(car.roll));
    }
    return { across, slip, lean };
  };
  /** Seconds to go from one speed to another, flat out. */
  const pull = (id: CarId, from: number, to: number, rain = .3) => {
    const car = new Player(track), c = { ...makeControls(), throttle: 1 };
    car.tune = carOf(id).tune;
    car.reset(250, 9.25, from / MPH);
    let t = 0;
    for (; car.v < to / MPH; t += STEP) {
      c.steer = Math.max(-1, Math.min(1, (9.25 - car.d) * .3 - car.lateral * .35));
      car.step(STEP, c, rain);
    }
    return t;
  };

  it('steers the V8 with the throttle, and tucks the hatch in when the driver lifts', () => {
    expect(swerve('stateline', 1).slip).toBeGreaterThan(swerve('stateline', 0).slip * 1.4);
    expect(swerve('halsted', 1).slip).toBeLessThan(swerve('halsted', 0).slip);
    expect(swerve('stateline', 1).slip).toBeGreaterThan(swerve('kspec', 1).slip * 1.7);
  });

  it('gets the hatch and the prototype across a lane before the fastback, and the V8 last off the throttle', () => {
    expect(swerve('halsted', 0).across).toBeLessThan(swerve('gt90', 0).across - .05);
    expect(swerve('zephyr', 0).across).toBeLessThan(swerve('gt90', 0).across - .05);
    expect(swerve('stateline', 0).across).toBeGreaterThan(swerve('gt90', 0).across + .05);
  });

  it('leans the V8 over where the prototype stays flat', () => {
    expect(swerve('stateline', 1).lean).toBeGreaterThan(swerve('gt90', 1).lean * 1.15);
    expect(swerve('zephyr', 1).lean).toBeLessThan(swerve('gt90', 1).lean * .6);
  });

  it('has the V8 ahead from low revs and the turbo car ahead once it is spinning', () => {
    expect(pull('stateline', 45, 80)).toBeLessThan(pull('interceptor', 45, 80));
    expect(pull('interceptor', 150, 190)).toBeLessThan(pull('stateline', 150, 190));
  });

  /** How hard a car can brake at one speed, m/s2. */
  const brakes = (id: CarId, mph: number, rain = 0) => {
    const car = new Player(track), c = { ...makeControls(), brake: 1 };
    car.tune = carOf(id).tune;
    car.reset(250, 9.25, mph / MPH);
    car.step(STEP, c, rain);
    return -car.ax;
  };

  it('gives the cars with wings more road to lean on the faster they go, wet or dry', () => {
    const gain = (id: CarId, rain = 0) => brakes(id, 200, rain) - brakes(id, 80, rain);
    expect(gain('zephyr')).toBeGreaterThan(gain('stateline') + 1.5);
    expect(gain('sheridan')).toBeGreaterThan(gain('cicero') + 1.5);
    expect(gain('sheridan', .5)).toBeGreaterThan(gain('gt90', .5) + 1.5);
  });

  it('sends the electric pickup off the line first, and leaves it with the least at the top', () => {
    for (const { id } of CARS) if (id !== 'cybertruck') {
      expect(pull('cybertruck', 0, 60), id).toBeLessThan(pull(id, 0, 60));
      expect(pull('cybertruck', 60, 175), id).toBeGreaterThan(pull(id, 60, 175));
    }
    // Rain costs four driven wheels little, and a big block on two of them a lot.
    expect(pull('cybertruck', 0, 60, 1) / pull('cybertruck', 0, 60, 0)).toBeLessThan(1.1);
    expect(pull('calumet', 0, 60, 1) / pull('calumet', 0, 60, 0)).toBeGreaterThan(1.12);
  });

  it('never drops the drive in the pickup, and slows it on the motors when the driver lifts', () => {
    const roll = (id: CarId, throttle: number, from: number, seconds: number) => {
      const car = new Player(track), c = { ...makeControls(), throttle };
      car.tune = carOf(id).tune;
      car.reset(250, 9.25, from / MPH);
      let shifts = 0;
      for (let t = 0; t < seconds; t += STEP) {
        car.step(STEP, c, 0);
        if (car.shifting) shifts++;
      }
      return { shifts, gear: car.gear, mph: car.v * MPH };
    };
    expect(roll('cybertruck', 1, 0, 8)).toMatchObject({ shifts: 0, gear: 1 });
    expect(roll('calumet', 1, 0, 8).shifts).toBeGreaterThan(0);
    expect(roll('cybertruck', 0, 100, 2).mph).toBeLessThan(roll('gt90', 0, 100, 2).mph - 5);
  });

  it('carries on in a gear the next car has when the garage swaps cars on the move', () => {
    const car = new Player(track);
    car.tune = carOf('kspec').tune;
    car.reset(250, 9.25, 75);
    for (const { id, tune } of CARS) {
      car.tune = tune;
      for (let i = 0; i < 60; i++) car.step(STEP, { ...makeControls(), throttle: .5 });
      expect(car.gear, id).toBeLessThanOrEqual(tune.gears.length);
      expect(car.rpm, id).toBeGreaterThan(.3);
    }
  });

  it('leans the big block furthest, hangs the wedge out, and holds the street car to its line', () => {
    for (const { id } of CARS) if (id !== 'calumet') expect(swerve('calumet', 1).lean, id).toBeGreaterThan(swerve(id, 1).lean);
    expect(swerve('cicero', 1).slip).toBeGreaterThan(swerve('kinzie', 1).slip * 1.4);
    expect(swerve('calumet', 1).slip).toBeGreaterThan(swerve('gt90', 1).slip * 1.3);
    expect(swerve('kinzie', 0).across).toBeLessThan(swerve('interceptor', 0).across - .1);
  });

  it('gives each era its own brakes', () => {
    for (const rain of [0, 1]) {
      const order = (['calumet', 'cicero', 'kinzie', 'sheridan'] as const).map((id) => brakes(id, 100, rain));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });
});

describe('workshop parts', () => {
  const stock = carOf('gt90').tune;
  const full = (part: PartId) => fitted(stock, { ...STOCK, [part]: STAGES });
  /** What the car does over `seconds` from `from` m/s, in the wet, straight ahead. */
  const run = (tune: Tune, from: number, seconds: number, set: (c: ReturnType<typeof makeControls>, car: Player) => void) => {
    const car = new Player(track), c = makeControls();
    car.tune = tune;
    car.reset(250, 9.25, from);
    for (let t = 0; t < seconds; t += STEP) {
      c.steer = Math.max(-1, Math.min(1, (9.25 - car.d) * 0.3 - car.lateral * 0.35));
      set(c, car);
      car.step(STEP, c);
    }
    return car;
  };
  const flatOut = (c: { throttle: number }) => { c.throttle = 1; };

  it('leaves the car alone until something is fitted', () => {
    expect(fitted(stock, STOCK)).toEqual(stock);
  });

  it('makes each one felt where it is meant to be', () => {
    expect(run(full('turbo'), 70, 6, flatOut).v).toBeGreaterThan(run(stock, 70, 6, flatOut).v + 1.5);
    expect(topSpeed(full('aero')) * MPH).toBeGreaterThan(topSpeed(stock) * MPH + 5);
    const stop = (tune: Tune) => track.delta(250, run(tune, 50, 6, (c) => { c.brake = 1; }).s);
    expect(stop(full('brakes'))).toBeLessThan(stop(stock) - 4);
    expect(stop(full('tyres'))).toBeLessThan(stop(stock) - 4);
    const burn = (tune: Tune) => run(tune, 60, 6, (c) => { c.throttle = 1; c.boost = true; }).boost;
    expect(burn(stock)).toBeLessThan(0.05);
    expect(burn(full('tank'))).toBeGreaterThan(0.25);
    const tow = (tune: Tune) => run(tune, 80, 2, (c, car) => { flatOut(c); car.draft = 1; }).v - run(tune, 80, 2, flatOut).v;
    expect(tow(full('aero'))).toBeGreaterThan(tow(stock) * 1.2);
  });
});

it.each(CARS)('$name takes progressively longer to stop on wet pavement and in standing water', ({ tune }) => {
  const stop = (rain: number) => {
    const car = new Player(track), pedal = makeControls();
    car.tune = tune;
    car.reset(250, 9.25, 109 / MPH);
    pedal.brake = 1;
    for (let tick = 0; tick < 8 / STEP && car.v > 0; tick++) car.step(STEP, pedal, rain);
    expect(car.v).toBe(0);
    return track.delta(250, car.s);
  };
  const dry = stop(0), wet = stop(.5), flooded = stop(1);
  expect(wet).toBeGreaterThan(dry * 1.06);
  expect(flooded).toBeGreaterThan(wet * 1.1);
});
