import type { Controls } from '../sim/player';

export type Action = 'camera' | 'flash' | 'restart' | 'pause' | 'confirm' | 'photo' | 'track';

const HELD: Readonly<Record<string, 'left' | 'right' | 'gas' | 'brake' | 'boost' | 'stabilise'>> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'stabilise',
};
const PRESSED: Readonly<Record<string, Action>> = { KeyC: 'camera', KeyH: 'flash', KeyR: 'restart', Escape: 'pause', KeyP: 'photo', KeyN: 'track', Enter: 'confirm' };
/** Standard-mapping gamepad buttons. */
const PAD: readonly (readonly [number, Action])[] = [[2, 'flash'], [3, 'camera'], [5, 'track'], [8, 'restart'], [9, 'pause'], [0, 'confirm']];
const DEAD_ZONE = 0.12;
const standardPad = (p: Gamepad | null) => p?.connected && p.mapping === 'standard';

/** Keyboard, gamepad and touch merged into one set of controls. */
export class Input {
  /** True once the player has touched the steering or pedals, so the title autopilot can let go. */
  active = false;
  readonly touch = { steer: 0, brake: false, boost: false, gas: false, used: false, autoGas: false };
  /** Takes every thumb off the drawn controls. The touch layer fills this in. */
  letGo: () => void = () => {};
  private readonly down = new Set<string>();
  private readonly padDown = new Set<number>();

  constructor(private readonly onAction: (action: Action) => void, private readonly driving: () => boolean) {
    // A snapshot from getGamepads allocates an array. Only poll while a controller is present.
    addEventListener('gamepadconnected', () => { this.pollPad = true; this.padT[0] = Infinity; });
    addEventListener('gamepaddisconnected', ({ gamepad }) => {
      if (gamepad.index !== this.gamepad?.index) return;
      this.gamepad = undefined;
      this.padDown.clear();
      this.padT[0] = Infinity;
    });
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const held = HELD[e.code];
      if (held && driving()) {
        e.preventDefault();
        this.down.add(held);
        return;
      }
      const action = PRESSED[e.code];
      if (!action || e.repeat) return;
      // Keys that mean something to a focused control are left to it. Nothing in the replay or photo mode takes a letter.
      if (e.target instanceof HTMLInputElement && !e.target.closest('#replay, #photo') && action !== 'pause') return;
      // A focused button already answers Enter by itself.
      if (action === 'confirm' && document.activeElement instanceof HTMLButtonElement) return;
      if (action !== 'confirm') e.preventDefault();
      this.onAction(action);
    });
    addEventListener('keyup', (e) => {
      const held = HELD[e.code];
      if (held) this.down.delete(held);
    });
    addEventListener('blur', () => this.release());
  }

  release(): void {
    this.down.clear();
    this.letGo();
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
    const list = navigator.getGamepads?.();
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
    if (!pad || pad.index !== this.gamepad?.index) this.padDown.clear();
    this.gamepad = pad;
    if (!pad) {
      this.pollPad = false;
      return;
    }
    for (let i = 0; i < PAD.length; i++) {
      const entry = PAD[i]!, button = entry[0], action = entry[1];
      const on = (pad.buttons[button]?.value ?? 0) > 0.5;
      if (on && !this.padDown.has(button)) {
        this.padDown.add(button);
        this.onAction(action);
      } else if (!on) this.padDown.delete(button);
    }
  }

  read(out: Controls): Controls {
    const { down, touch } = this;
    let steer = Number(down.has('right')) - Number(down.has('left')), brake = Number(down.has('brake') || touch.brake);
    let throttle = Number(down.has('gas') || touch.gas || (touch.autoGas && touch.used && !touch.brake));
    let boost = down.has('boost') || touch.boost, stabilise = down.has('stabilise');
    if (touch.steer) steer = touch.steer;
    const pad = this.gamepad;
    if (pad) {
      const x = pad.axes[0] ?? 0;
      if (Math.abs(x) > DEAD_ZONE) steer = Math.sign(x) * Math.pow((Math.abs(x) - DEAD_ZONE) / (1 - DEAD_ZONE), 1.4);
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      boost ||= (pad.buttons[0]?.value ?? 0) > 0.5 && this.driving();
      stabilise ||= (pad.buttons[1]?.value ?? 0) > 0.5;
    }
    out.steer = Math.max(-1, Math.min(1, steer));
    out.throttle = throttle;
    out.brake = brake;
    out.boost = boost;
    out.stabilise = stabilise;
    this.active ||= steer !== 0 || throttle > 0 || brake > 0 || boost;
    return out;
  }
}
