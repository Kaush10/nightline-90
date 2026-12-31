import { element } from './dom';
import type { Action, Input } from './input';

/** What a browser does with a thumb left on the glass: the loupe, the callout, selecting, panning, zooming and a late click. */
const BROWSER = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'gesturestart', 'gesturechange', 'contextmenu', 'selectstart'] as const;

// A touch the system has already taken back cannot be refused, and Chrome logs an error at anyone who tries.
const refuse = (e: Event) => { if (e.cancelable) e.preventDefault(); };

/** Keep every touch on the driving surfaces for the car. Menus sit outside them, or inside `but`, so their lists still scroll. */
export function seal(surfaces: readonly HTMLElement[], but = '', signal?: AbortSignal): void {
  const keep = (e: Event) => { if (!but || !(e.target as Element).closest(but)) refuse(e); };
  for (const surface of surfaces) for (const type of BROWSER) surface.addEventListener(type, keep, { passive: false, signal });
}

/** Seal buttons a thumb may rest on. The seal holds back the browser's click, so a finger that lifts off the button it landed on makes one. */
export function sealButtons(surface: HTMLElement, signal?: AbortSignal): void {
  seal([surface], '', signal);
  surface.addEventListener('touchend', ({ target, changedTouches }) => {
    const pressed = [...changedTouches].some((finger) => finger.target === target && document.elementFromPoint(finger.clientX, finger.clientY) === target);
    if (pressed) (target as HTMLElement).click();
  }, { signal });
}

/**
 * Keep the menus at their own size. Safari zooms on a double tap and on a pinch whatever touch-action says, and a zoom
 * picked up in a menu would follow the car onto the road. A control keeps its click, and a finger that scrolled a list
 * lifts with a touchend that can no longer be refused.
 */
function holdZoom(signal: AbortSignal): void {
  document.addEventListener('gesturestart', refuse, { passive: false, signal });
  document.addEventListener('touchend', (e) => { if (!(e.target as Element).closest('button, label, input')) refuse(e); }, { passive: false, signal });
}

/** Furthest a thumb slides from where it lands to full lock, the least of the pad that must lie beyond that, and how far the rail may overhang, px. */
const SLIDE = 74, MARGIN = 24, OVERHANG = 8;
/**
 * Where the rail settles for a thumb landing at `x`, and how far from there full lock is. Towards the edge of the glass it follows
 * the thumb as far off the pad as leaves full lock on the screen, so a thumb that lands wide does not start at full lock.
 */
export function layRail(x: number, left: number, width: number): { origin: number; reach: number } {
  const reach = Math.min(SLIDE, width / 2 - MARGIN);
  return { reach, origin: Math.max(Math.min(reach, left + reach - OVERHANG), Math.min(left + width - reach + OVERHANG, x)) };
}
type Pedal = 'boost' | 'gas' | 'brake';

/** Thumb steering on the left. Under the right thumb, Gas with Brake beside it and Boost straight above. */
export function bindTouch(input: Input, act: (action: Action) => void, signal: AbortSignal): void {
  const { touch } = input, surface = element('#touch'), view = element('#view');
  seal([view, surface], '', signal);
  sealButtons(element('.corner'), signal);
  holdZoom(signal);

  const pad = element('#steer-pad'), rail = element('#steer-rail'), knob = element('#steer-knob');
  let wheel: number | null = null, origin = 0, reach = 0, thumb = 0;
  const steer = (x: number) => {
    thumb = x;
    const t = Math.max(-1, Math.min(1, (x - origin) / reach));
    touch.steer = Math.sign(t) * Math.pow(Math.abs(t), 1.3);
    knob.style.transform = `translateX(${t * reach}px)`;
  };
  const centre = () => {
    wheel = null;
    touch.steer = null;
    pad.classList.remove('held');
    knob.style.transform = rail.style.transform = '';
  };
  const place = (x: number) => {
    const { left, width } = pad.getBoundingClientRect();
    ({ origin, reach } = layRail(x, left, width));
    rail.style.transform = `translateX(${origin - left - width / 2}px)`;
  };
  addEventListener('resize', () => {
    if (wheel === null) return;
    // Fit the drawing to the new pad but keep the same turn under a stationary thumb.
    const held = reach, turn = (thumb - origin) / held;
    place(origin);
    if (turn > -1) reach = Math.min(reach, Math.max(held, thumb / (1 + turn)));
    origin = thumb - turn * reach;
    steer(thumb);
  }, { signal });

  const pedals = (['boost', 'gas', 'brake'] as const).map((name) => ({ name, node: element(`#touch-${name}`) }));
  /** The pedal each thumb is on. */
  const thumbs = new Map<number, Pedal>();
  const press = () => {
    touch.boost = touch.gas = touch.brake = false;
    for (const pedal of thumbs.values()) touch[pedal] = true;
    // Boost is a shove on top of the gas, so the thumb that reaches up for it keeps the gas down.
    touch.gas ||= touch.boost;
    if (touch.gas) surface.classList.add('learnt');
    for (const { name, node } of pedals) node.classList.toggle('held', touch[name]);
  };
  const flash = element('#touch-flash'), camera = element('#touch-camera');
  addEventListener('pointerdown', (e) => {
    // The first touch after a key landed on the canvas. Input has just put the pads back under it.
    const target = e.target === view && e.pointerType === 'touch' ? document.elementFromPoint(e.clientX, e.clientY) : e.target;
    if (target === flash) return act('flash');
    if (target === camera) return act('camera');
    if (target === pad && wheel === null) {
      wheel = e.pointerId;
      place(e.clientX);
      pad.classList.add('held');
      touch.used = true;
      steer(e.clientX);
    }
    for (const { name, node } of pedals) if (node === target) {
      thumbs.set(e.pointerId, name);
      touch.used = true;
      press();
    }
  }, { signal });

  // On the window, because a thumb goes on driving after it slides off what it landed on.
  addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
    if (pointerId === wheel) return steer(x);
    const on = thumbs.get(pointerId);
    if (!on) return;
    // Between pedals, or past them all, the thumb keeps the one it had.
    const over = document.elementFromPoint(x, y);
    for (const { node, name } of pedals) if (node === over && name !== on) {
      thumbs.set(pointerId, name);
      press();
      return;
    }
  }, { signal });
  const lift = ({ pointerId }: PointerEvent) => {
    if (pointerId === wheel) centre();
    if (thumbs.delete(pointerId)) press();
  };
  addEventListener('pointerup', lift, { signal });
  addEventListener('pointercancel', lift, { signal });
  addEventListener('lostpointercapture', lift, { signal });
  input.handOver = (remote) => document.body.classList.toggle('remote', remote);
  input.letGo = () => {
    centre();
    thumbs.clear();
    press();
  };
  // Safari can lose a finger's own ending to a system gesture. The last one off the glass takes everything with it.
  for (const type of ['touchend', 'touchcancel'] as const) surface.addEventListener(type, (e) => {
    if (!e.touches.length) input.letGo();
  }, { signal });

  // Switches answer the thumb landing. Those in the corner wait for it to lift, so a brush does nothing.
  element('#touch-skip').addEventListener('click', () => act('track'), { signal });
  element('#touch-pause').addEventListener('click', () => act('pause'), { signal });
}
