import type { Preset } from '../render/photoRig';
import type { Controls } from '../sim/player';

const MOVES = { up: 12, down: 13, left: 14, right: 15 } as const;
export type Move = keyof typeof MOVES;
export const isMove = (action: string): action is Move => action in MOVES;
export type Device = 'keys' | 'pad' | 'touch';
export type Action = 'camera' | 'flash' | 'restart' | 'pause' | 'back' | 'confirm' | 'photo' | 'track' | Move | Preset;

const HELD: Readonly<Record<string, 'left' | 'right' | 'gas' | 'brake' | 'boost' | 'stabilise'>> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'stabilise',
};
const PRESSED: Readonly<Record<string, Action>> = { KeyC: 'camera', KeyH: 'flash', KeyR: 'restart', Escape: 'pause', KeyP: 'photo', KeyN: 'track', Enter: 'confirm', Digit1: 'hero', Digit2: 'low', Digit3: 'side', Digit4: 'chase' };
/** Standard-mapping gamepad buttons. */
const RESTART = 8;
const BOOST = 0;
const PAD: readonly (readonly [number, Action])[] = [[2, 'flash'], [3, 'camera'], [4, 'photo'], [5, 'track'], [RESTART, 'restart'], [9, 'pause'], [BOOST, 'confirm'], [1, 'back'],
  [MOVES.up, 'up'], [MOVES.down, 'down'], [MOVES.left, 'left'], [MOVES.right, 'right']];
const DEAD_ZONE = 0.12;
const pushed = ({ buttons, axes }: Gamepad, button: number) => (buttons[button]?.value ?? 0) > .5
  || button >= MOVES.up && (axes[button < MOVES.left ? 1 : 0] ?? 0) * (button % 2 ? 1 : -1) > .5;
const standardPad = (p: Gamepad | null) => p?.connected && p.mapping === 'standard';

/** Keyboard, gamepad and touch merged into one set of controls. */
export class Input {
  /** True once the player has touched the steering or pedals, so the title autopilot can let go. */
  active = false;
  device: Device = globalThis.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'keys';
  readonly touch = { steer: null as number | null, brake: false, boost: false, gas: false, used: false, autoGas: false };
  /** Takes every thumb off the drawn controls. The touch layer fills this in. */
  letGo: () => void = () => {};
  /** The restart button is up again. The garage revs the engine for as long as it is down. */
  lift: () => void = () => {};
  /** Keys or a controller have taken over from the thumbs on the glass, or given way to them. The touch layer fills this in. */
  handOver: (remote: boolean) => void = () => {};
  private readonly down = {
    left: new Set<string>(), right: new Set<string>(), gas: new Set<string>(),
    brake: new Set<string>(), boost: new Set<string>(), stabilise: new Set<string>(),
  };
  private readonly padDown = new Set<number>();
  private restartKey = false;
  private remote = false;
  private padActive = 0;
  private spent = false;

  constructor(private readonly onAction: (action: Action) => void, private readonly driving: () => boolean, signal?: AbortSignal) {
    // A snapshot from getGamepads allocates an array. Only poll while a controller is present.
    addEventListener('gamepadconnected', () => { this.pollPad = true; this.padT[0] = Infinity; }, { signal });
    addEventListener('gamepaddisconnected', ({ gamepad }) => {
      if (gamepad.index !== this.gamepad?.index) return;
      this.gamepad = undefined;
      this.padDown.clear();
      this.padT[0] = Infinity;
      this.drive(false);
    }, { signal });
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // A key still down when a finger lands goes on repeating, and is not a new hand on the controls.
      if (!e.repeat) this.drive(true, 'keys');
      const held = HELD[e.code];
      if (held && driving()) {
        e.preventDefault();
        if (!e.repeat) this.down[held].add(e.code);
        return;
      }
      const action = PRESSED[e.code];
      if (!action || e.repeat) return;
      // Keys that mean something to a focused control are left to it. Nothing on the hub, in the garage, in the replay or in photo mode takes a letter.
      if (e.target instanceof HTMLInputElement && !e.target.closest('#hub, #garage, #replay, #photo') && action !== 'pause') return;
      // A focused button already answers Enter by itself.
      if (action === 'confirm' && document.activeElement instanceof HTMLButtonElement) return;
      if (action !== 'confirm') e.preventDefault();
      if (action === 'restart') this.restartKey = true;
      this.onAction(action);
    }, { signal });
    addEventListener('keyup', (e) => {
      const held = HELD[e.code];
      if (held) this.down[held].delete(e.code);
      if (PRESSED[e.code] === 'restart') {
        this.restartKey = false;
        if (!this.padDown.has(RESTART)) this.lift();
      }
    }, { signal });
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.drive(false, 'touch'); }, { signal });
    addEventListener('blur', () => this.release(), { signal });
  }

  private drive(remote: boolean, device = this.device): void {
    this.device = device;
    if (remote === this.remote) return;
    // Keep the controls under a thumb that is still steering or sliding between pedals.
    if (remote && (this.touch.steer !== null || this.touch.gas || this.touch.brake)) return;
    this.handOver(this.remote = remote);
  }

  release(): void {
    for (const keys of Object.values(this.down)) keys.clear();
    this.letGo();
    this.restartKey = false;
    this.lift();
    this.active = false;
  }

  private gamepad: Gamepad | undefined;
  private pollPad = true;
  /** Seconds since the last gamepad snapshot. Unboxed so 800 Hz frames allocate nothing. */
  private readonly padT = new Float64Array([Infinity]);

  /** Turn gamepad button presses into actions. Runs every frame, so menus answer the gamepad too. */
  poll(dt = 1 / 60): void {
    if (!this.pollPad) return;
    const t = this.padT[0]! + dt;
    if (t < 1 / 120) {
      this.padT[0] = t;
      return;
    }
    this.padT[0] = 0;
    let list;
    try {
      list = navigator.getGamepads?.();
    } catch {
      list = null;
    }
    let pad: Gamepad | undefined;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p && standardPad(p)) {
          pad = p;
          break;
        }
      }
    }
    if (!pad || pad.index !== this.gamepad?.index) {
      if (this.gamepad) this.drive(false);
      this.padActive = 0;
      this.padDown.clear();
      if (!this.restartKey) this.lift();
    }
    this.gamepad = pad;
    if (!pad) {
      this.pollPad = false;
      return;
    }
    // One bit per button and axis. A held trigger leaves the glass alone, even as the stick takes over.
    let active = 0;
    for (let i = 0; i < pad.buttons.length; i++) if (pad.buttons[i]!.value > 0.5) active |= 1 << i;
    for (let i = 0; i < pad.axes.length; i++) if (Math.abs(pad.axes[i]!) > 0.5) active |= 1 << (pad.buttons.length + i);
    if (active & ~this.padActive) this.drive(true, 'pad');
    this.padActive = active;
    for (let i = 0; i < PAD.length; i++) {
      const entry = PAD[i]!, button = entry[0], action = entry[1];
      const on = pushed(pad, button);
      if (on && !this.padDown.has(button)) {
        this.padDown.add(button);
        if (button === BOOST) this.spent = !this.driving();
        if (!isMove(action) || !this.driving()) this.onAction(action);
      } else if (!on && this.padDown.delete(button) && action === 'restart' && !this.restartKey) this.lift();
    }
  }

  stick(axis: 0 | 1): number {
    const tilt = this.gamepad?.axes[axis] ?? 0, past = Math.abs(tilt) - DEAD_ZONE;
    return past > 0 ? Math.sign(tilt) * Math.pow(past / (1 - DEAD_ZONE), 1.4) : 0;
  }

  read(out: Controls): Controls {
    const { down, touch } = this;
    let steer = Number(down.right.size > 0) - Number(down.left.size > 0), brake = Number(down.brake.size > 0 || touch.brake);
    let throttle = Number(down.gas.size > 0 || touch.gas);
    let boost = down.boost.size > 0 || touch.boost, stabilise = down.stabilise.size > 0;
    const pad = this.gamepad;
    if (pad) {
      steer = this.stick(0) || steer;
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      boost ||= (pad.buttons[BOOST]?.value ?? 0) > 0.5 && this.driving() && !this.spent;
      stabilise ||= (pad.buttons[1]?.value ?? 0) > 0.5;
    }
    if (touch.autoGas && touch.used && !brake) throttle = 1;
    out.steer = Math.max(-1, Math.min(1, touch.steer ?? steer));
    out.throttle = throttle;
    out.brake = brake;
    out.boost = boost;
    out.stabilise = stabilise;
    this.active ||= out.steer !== 0 || throttle > 0 || brake > 0 || boost;
    return out;
  }
}
