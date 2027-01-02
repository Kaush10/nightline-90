import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeControls, Player } from '../src/sim/player';
import { STEP } from '../src/sim/sim';
import { Input } from '../src/ui/input';
import { layRail } from '../src/ui/touch';
import { laneCentre } from '../src/world/lanes';
import { Track } from '../src/world/track';

/** The window, as far as the controls know it. */
const window = new EventTarget();
let input: Input, seat: AbortController;

beforeEach(() => {
  seat = new AbortController();
  vi.stubGlobal('addEventListener', window.addEventListener.bind(window));
  input = new Input(() => {}, () => true, seat.signal);
});
afterEach(() => {
  seat.abort();
  vi.unstubAllGlobals();
});

it('drops a disconnected stick and accepts a fresh button press between polls', () => {
  const action = vi.fn(), pad = { index: 0, connected: true, mapping: 'standard', axes: [1], buttons: [{ value: 1 }] };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  input = new Input(action, () => true);
  input.poll();
  expect(input.read(makeControls()).steer).toBe(1);
  window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
  expect(input.read(makeControls()).steer).toBe(0);
  window.dispatchEvent(new Event('gamepadconnected'));
  input.poll(.001);
  expect(action.mock.calls).toEqual([['confirm'], ['confirm']]);
});

it('walks the menus with the D-pad, the stick and B, one step to a push, and leaves the road alone', () => {
  const action = vi.fn(), pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ value: 0 })) };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  let driving = false;
  input = new Input(action, () => driving, seat.signal);
  const tap = (button: number) => {
    for (const value of [1, 1, 0]) {
      pad.buttons[button]!.value = value;
      input.poll();
    }
  };
  for (const button of [12, 13, 14, 15, 1]) tap(button);
  for (const [axis, tilt] of [[1, -1], [1, 1], [0, -1], [0, 1]] as const) {
    pad.axes[axis] = tilt;
    input.poll();
    input.poll();
    pad.axes[axis] = 0;
    input.poll();
  }
  expect(action.mock.calls.flat()).toEqual(['up', 'down', 'left', 'right', 'back', 'up', 'down', 'left', 'right']);
  action.mockClear();
  driving = true;
  for (const button of [12, 13, 14, 15]) tap(button);
  expect(action).not.toHaveBeenCalled();
});

const key = (type: string, code: string) => window.dispatchEvent(Object.assign(new Event(type), { code }));
/** Speed after three seconds on the controls as they are, from a steady 30 m/s. */
const drive = () => {
  const player = new Player(new Track()), controls = makeControls();
  player.reset(250, laneCentre(2), 30);
  for (let t = 0; t < 3; t += STEP) player.step(STEP, input.read(controls));
  return player.v;
};

it('keeps the gas down until both accelerator keys are up', () => {
  key('keydown', 'KeyW');
  key('keydown', 'ArrowUp');
  key('keyup', 'KeyW');
  expect(input.read(makeControls()).throttle).toBe(1);
  key('keyup', 'ArrowUp');
  expect(input.read(makeControls()).throttle).toBe(0);
});

it('ignores key repeat after the controls have been released', () => {
  key('keydown', 'KeyA');
  input.release();
  window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyA', repeat: true }));
  expect(input.read(makeControls()).steer).toBe(0);
});

it('keeps revving until both R and the controller button are up', () => {
  const lift = input.lift = vi.fn(), button = { value: 0 };
  vi.stubGlobal('HTMLInputElement', class {});
  vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, connected: true, mapping: 'standard', axes: [], buttons: { 8: button } }] });
  input.poll();
  lift.mockClear();
  key('keydown', 'KeyR');
  button.value = 1;
  input.poll();
  button.value = 0;
  input.poll();
  expect(lift).not.toHaveBeenCalled();
  key('keyup', 'KeyR');
  expect(lift).toHaveBeenCalledOnce();
});

it('says when the restart button comes up, however it does', () => {
  const lift = input.lift = vi.fn(), pad = { index: 0, connected: true, mapping: 'standard', axes: [], buttons: { 8: { value: 1 } } };
  key('keyup', 'KeyC');
  expect(lift).not.toHaveBeenCalled();
  key('keyup', 'KeyR');
  expect(lift).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('blur'));
  expect(lift).toHaveBeenCalledTimes(2);

  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  input.poll();
  lift.mockClear();
  pad.buttons[8].value = 0;
  input.poll();
  expect(lift).toHaveBeenCalledTimes(1);
  pad.buttons[8].value = 1;
  input.poll();
  // Another controller wakes up in front of the one in hand.
  vi.stubGlobal('navigator', { getGamepads: () => [{ ...pad, index: 1, buttons: [] }] });
  input.poll();
  expect(lift).toHaveBeenCalledTimes(2);
});

it('keeps keyboard control when the browser denies gamepad access', () => {
  vi.stubGlobal('navigator', { getGamepads: () => { throw new DOMException('Denied', 'SecurityError'); } });
  key('keydown', 'KeyW');
  input.poll();
  expect(input.read(makeControls()).throttle).toBe(1);
});

it('hands over between the glass and the keys or a controller, once each time', () => {
  const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, -.2], buttons: [{ value: 0 }, { value: .1 }] };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const calls: boolean[] = [], press = (pointerType: string) => window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType }));
  input.handOver = (remote) => calls.push(remote);
  /** Who has just taken over, if anyone has. */
  const took = (act: () => void) => { calls.length = 0; act(); input.poll(); input.poll(); return [...calls]; };

  expect(took(() => {})).toEqual([]);
  expect(took(() => { key('keydown', 'KeyW'); key('keydown', 'KeyA'); })).toEqual([true]);
  expect(took(() => press('mouse'))).toEqual([]);
  expect(took(() => press('touch'))).toEqual([false]);
  // A key held all along goes on repeating.
  expect(took(() => window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW', repeat: true })))).toEqual([]);
  expect(took(() => { pad.buttons[1]!.value = 1; })).toEqual([true]);
  pad.buttons[1]!.value = 0;
  expect(took(() => press('touch'))).toEqual([false]);
  expect(took(() => { pad.axes[1] = -.6; })).toEqual([true]);
  // It ran out of battery. The pads come back by themselves.
  expect(took(() => { pad.connected = false; window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad })); })).toEqual([false]);
});

it('knows whether keys, a controller or a thumb is driving', () => {
  const pad = { index: 0, connected: true, mapping: 'standard', axes: [0], buttons: [{ value: 0 }] };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  input = new Input(() => {}, () => true, seat.signal);
  input.poll();
  expect(input.device).toBe('keys');
  pad.axes[0] = 1;
  input.poll();
  expect(input.device).toBe('pad');
  window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
  expect(input.device).toBe('touch');
  window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyA' }));
  expect(input.device).toBe('keys');
});

it('does not burn boost with the press that started the run until the button is let go', () => {
  const button = { value: 0 }, pad = { index: 0, connected: true, mapping: 'standard', axes: [0], buttons: [button] };
  let driving = false;
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  input = new Input((action) => { driving ||= action === 'confirm'; }, () => driving, seat.signal);
  const push = (value: number) => {
    button.value = value;
    input.poll();
    return input.read(makeControls()).boost;
  };
  expect([push(1), push(1), input.active]).toEqual([false, false, false]);
  expect([push(0), push(1)]).toEqual([false, true]);
});

describe('touch controls', () => {
  it('keeps the pedals under a thumb while a key is pressed or a trigger stays down', () => {
    const axes = [0], buttons = Array.from({ length: 8 }, (_, i) => ({ value: Number(i === 7) }));
    vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, connected: true, mapping: 'standard', axes, buttons }] });
    const handOver = input.handOver = vi.fn();
    input.poll();
    window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    input.touch.gas = true;
    key('keydown', 'KeyA');
    input.touch.gas = false;
    input.poll();
    expect(handOver.mock.calls).toEqual([[true], [false]]);
    axes[0] = .8;
    input.poll();
    expect(handOver.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('brings back the pedals if a poll sees the controller leave before the disconnect event', () => {
    const pad = { index: 0, connected: true, mapping: 'standard', axes: [1], buttons: [] };
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const handOver = input.handOver = vi.fn();
    input.poll();
    pad.connected = false;
    input.poll();
    window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
    expect(handOver.mock.calls).toEqual([[true], [false]]);
  });

  it('lets a thumb steer against a resting stick', () => {
    vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, mapping: 'standard', axes: [-.2], buttons: [] }] });
    input.poll();
    input.touch.steer = .8;
    expect(input.read(makeControls()).steer).toBe(.8);
    input.touch.steer = 0;
    expect(input.read(makeControls()).steer).toBe(0);
  });

  it('leaves the gas to the driver: steering coasts, the pedal pulls', () => {
    input.touch.used = true;
    input.touch.steer = .02;
    expect(drive()).toBeLessThan(30);
    input.touch.gas = true;
    expect(drive()).toBeGreaterThan(40);
  });

  it('coasts at the same rate as the keyboard and pulls just as hard', () => {
    input.touch.used = true;
    const coast = drive();
    input.touch.gas = true;
    const pull = drive();
    input.touch.used = input.touch.gas = false;
    expect(drive()).toBe(coast);
    key('keydown', 'KeyW');
    expect(drive()).toBe(pull);
  });

  it('holds its own gas only when asked to, and never against the brake', () => {
    input.touch.autoGas = input.touch.used = true;
    expect(input.read(makeControls())).toMatchObject({ throttle: 1, brake: 0 });
    input.touch.brake = true;
    expect(input.read(makeControls())).toMatchObject({ throttle: 0, brake: 1 });
  });

  it('lifts automatic gas for a keyboard or controller brake', () => {
    input.touch.autoGas = input.touch.used = true;
    key('keydown', 'KeyS');
    expect(input.read(makeControls())).toMatchObject({ throttle: 0, brake: 1 });
    key('keyup', 'KeyS');
    vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, mapping: 'standard', axes: [], buttons: { 6: { value: .5 } } }] });
    input.poll();
    expect(input.read(makeControls())).toMatchObject({ throttle: 0, brake: .5 });
  });

  // The pad as it is drawn on an iPad either way up and on an iPhone, down to the smallest.
  it.each([[47, 236], [24, 236], [16, 170], [16, 136]])('lays the rail under the thumb with full lock both ways, on a pad at %i of %i', (left, width) => {
    const lock = (landed: number, now: number) => { const { origin, reach } = layRail(landed, left, width); return (now - origin) / reach; };
    const middle = left + width / 2;
    expect(lock(middle, middle)).toBe(0);
    for (let x = 0; x <= left + width; x++) {
      expect(lock(x, 0)).toBeLessThanOrEqual(-1);
      expect(lock(x, left + width + 8)).toBeGreaterThanOrEqual(1);
      expect(Math.abs(lock(x, x))).toBeLessThanOrEqual(1);
    }
  });

  it('leaves a thumb that lands wide of the pad most of its steering', () => {
    const { origin, reach } = layRail(40, 47, 236);
    expect((40 - origin) / reach).toBeGreaterThan(-.5);
  });

  it('drops every key and thumb when the window loses the driver', () => {
    input.letGo = vi.fn();
    for (const code of ['KeyW', 'KeyA', 'ShiftLeft']) key('keydown', code);
    expect(input.read(makeControls())).toMatchObject({ steer: -1, throttle: 1, boost: true });
    window.dispatchEvent(new Event('blur'));
    expect(input.read(makeControls())).toMatchObject({ steer: 0, throttle: 0, boost: false });
    expect(input.letGo).toHaveBeenCalledOnce();
  });
});
