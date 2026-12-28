import { element } from './dom';
import type { Action, Input } from './input';

/** What a browser does with a thumb left on the glass: the loupe, the callout, selecting, panning, zooming and a late click. */
const BROWSER = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'gesturestart', 'gesturechange', 'contextmenu', 'selectstart'] as const;

// A touch the system has already taken back cannot be refused, and Chrome logs an error at anyone who tries.
const refuse = (e: Event) => { if (e.cancelable) e.preventDefault(); };

/** Keep every touch on the driving surfaces for the car. Menus sit outside them, or inside `but`, so their lists still scroll. */
export function seal(surfaces: readonly HTMLElement[], but = ''): void {
  const keep = (e: Event) => { if (!but || !(e.target as Element).closest(but)) refuse(e); };
  for (const surface of surfaces) for (const type of BROWSER) surface.addEventListener(type, keep, { passive: false });
}

/** Seal buttons a thumb may rest on. The seal holds back the browser's click, so a finger that lifts off the button it landed on makes one. */
export function sealButtons(surface: HTMLElement): void {
  seal([surface]);
  surface.addEventListener('touchend', ({ target, changedTouches: [finger] }) => {
    if (target === document.elementFromPoint(finger!.clientX, finger!.clientY)) (target as HTMLElement).click();
  });
}

/**
 * Keep the menus at their own size. Safari zooms on a double tap and on a pinch whatever touch-action says, and a zoom
 * picked up in a menu would follow the car onto the road. A control keeps its click, and a finger that scrolled a list
 * lifts with a touchend that can no longer be refused.
 */
function holdZoom(): void {
  document.addEventListener('gesturestart', refuse, { passive: false });
  document.addEventListener('touchend', (e) => { if (!(e.target as Element).closest('button, label, input')) refuse(e); }, { passive: false });
}

/** Furthest a thumb slides from where it lands to full lock, the least of the pad that must lie beyond that, and how far the rail may overhang, px. */
const SLIDE = 74, MARGIN = 24, OVERHANG = 8;
type Pedal = 'boost' | 'gas' | 'brake';

/** Thumb steering on the left. Under the right thumb, Gas with Brake beside it and Boost straight above. */
export function bindTouch(input: Input, act: (action: Action) => void): void {
  const { touch } = input, surface = element('#touch');
  seal([element('#view'), surface]);
  sealButtons(element('.corner'));
  holdZoom();

  const pad = element('#steer-pad'), rail = element('#steer-rail'), knob = element('#steer-knob');
  let wheel: number | null = null, origin = 0, reach = 0;
  const steer = (x: number) => {
    const t = Math.max(-1, Math.min(1, (x - origin) / reach));
    touch.steer = Math.sign(t) * Math.pow(Math.abs(t), 1.3);
    knob.style.transform = `translateX(${t * reach}px)`;
  };
  const centre = () => {
    wheel = null;
    touch.steer = 0;
    pad.classList.remove('held');
    knob.style.transform = rail.style.transform = '';
  };
  pad.addEventListener('pointerdown', (e) => {
    const { left, width } = pad.getBoundingClientRect();
    wheel = e.pointerId;
    reach = Math.min(SLIDE, width / 2 - MARGIN);
    // The rail comes to the thumb, so nobody has to look for it.
    origin = Math.max(left + reach - OVERHANG, Math.min(left + width - reach + OVERHANG, e.clientX));
    rail.style.transform = `translateX(${origin - left - width / 2}px)`;
    pad.classList.add('held');
    touch.used = true;
    steer(e.clientX);
  });

  const pedals = (['boost', 'gas', 'brake'] as const).map((name) => ({ name, node: element(`#touch-${name}`), box: new DOMRect() }));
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
  for (const { name, node } of pedals) node.addEventListener('pointerdown', (e) => {
    for (const pedal of pedals) pedal.box = pedal.node.getBoundingClientRect();
    thumbs.set(e.pointerId, name);
    touch.used = true;
    press();
  });

  // On the window, because a thumb goes on driving after it slides off what it landed on.
  addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
    if (pointerId === wheel) return steer(x);
    const on = thumbs.get(pointerId);
    if (!on) return;
    // Between pedals, or past them all, the thumb keeps the one it had.
    const over = pedals.find(({ box }) => x >= box.left && x < box.right && y >= box.top && y < box.bottom);
    if (!over || over.name === on) return;
    thumbs.set(pointerId, over.name);
    press();
  });
  const lift = ({ pointerId }: PointerEvent) => {
    if (pointerId === wheel) centre();
    if (thumbs.delete(pointerId)) press();
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
  input.letGo = () => {
    centre();
    thumbs.clear();
    press();
  };
  // Safari can lose a finger's own ending to a system gesture. The last one off the glass takes everything with it.
  for (const type of ['touchend', 'touchcancel'] as const) surface.addEventListener(type, (e) => {
    if (!e.touches.length) input.letGo();
  });

  // Switches answer the thumb landing. Those in the corner wait for it to lift, so a brush does nothing.
  element('#touch-flash').addEventListener('pointerdown', () => act('flash'));
  element('#touch-camera').addEventListener('pointerdown', () => act('camera'));
  element('#touch-skip').addEventListener('click', () => act('track'));
  element('#touch-pause').addEventListener('click', () => act('pause'));
}
