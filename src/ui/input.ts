import type { Controls } from '../sim/player';

export type Action = 'camera' | 'flash' | 'restart' | 'pause' | 'confirm';

const HELD: Readonly<Record<string, 'left' | 'right' | 'gas' | 'brake' | 'boost' | 'stabilise'>> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'stabilise',
};
const PRESSED: Readonly<Record<string, Action>> = { KeyC: 'camera', KeyH: 'flash', KeyR: 'restart', Escape: 'pause', KeyP: 'pause', Enter: 'confirm' };
/** Standard-mapping gamepad buttons. */
const PAD: readonly (readonly [number, Action])[] = [[2, 'flash'], [3, 'camera'], [8, 'restart'], [9, 'pause'], [0, 'confirm']];
const DEAD_ZONE = 0.12;

/** Keyboard, gamepad and touch merged into one set of controls. */
export class Input {
  /** True once the player has touched the steering or pedals, so the title autopilot can let go. */
  active = false;
  readonly touch = { steer: 0, brake: false, boost: false, used: false };
  private readonly down = new Set<string>();
  private readonly padDown = new Set<number>();

  constructor(private readonly onAction: (action: Action) => void, private readonly driving: () => boolean) {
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
      // A focused button already answers Enter by itself.
      if (action === 'confirm' && document.activeElement instanceof HTMLButtonElement) return;
      if (action !== 'confirm') e.preventDefault();
      this.onAction(action);
    });
    addEventListener('keyup', (e) => {
      const held = HELD[e.code];
      if (held) this.down.delete(held);
    });
    addEventListener('blur', () => this.down.clear());
  }

  release(): void {
    this.down.clear();
    this.touch.steer = 0;
    this.touch.brake = this.touch.boost = this.active = false;
  }

  private pad(): Gamepad | null | undefined {
    return navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
  }

  /** Turn gamepad button presses into actions. Runs every frame, so menus answer the gamepad too. */
  poll(): void {
    const pad = this.pad();
    if (!pad) return;
    for (const [button, action] of PAD) {
      const on = (pad.buttons[button]?.value ?? 0) > 0.5;
      if (on && !this.padDown.has(button)) {
        this.padDown.add(button);
        this.onAction(action);
      } else if (!on) this.padDown.delete(button);
    }
  }

  read(out: Controls): Controls {
    const { down, touch } = this, has = (k: string) => (down.has(k) ? 1 : 0);
    let steer = has('right') - has('left'), brake = Math.max(has('brake'), touch.brake ? 1 : 0);
    let throttle = Math.max(has('gas'), touch.used && !touch.brake ? 1 : 0);
    let boost = down.has('boost') || touch.boost, stabilise = down.has('stabilise');
    if (touch.steer) steer = touch.steer;
    const pad = this.pad();
    if (pad) {
      const x = pad.axes[0] ?? 0, value = (i: number) => pad.buttons[i]?.value ?? 0;
      if (Math.abs(x) > DEAD_ZONE) steer = Math.sign(x) * Math.pow((Math.abs(x) - DEAD_ZONE) / (1 - DEAD_ZONE), 1.4);
      throttle = Math.max(throttle, value(7));
      brake = Math.max(brake, value(6));
      boost ||= value(0) > 0.5 && this.driving();
      stabilise ||= value(1) > 0.5;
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
