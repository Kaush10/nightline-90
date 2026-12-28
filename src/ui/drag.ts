/** A finger or mouse that travels less than this is a tap, px. */
const TAP = 6;

export interface Hand {
  /** May this press, or this turn of the wheel, take hold? */
  grab(event: MouseEvent): boolean;
  /** One finger or the mouse has moved, px. */
  drag(right: number, down: number, event: PointerEvent): void;
  /** Two fingers have moved: how much further off that puts the lens, and how far their middle went, px. */
  pinch(scale: number, right: number, down: number): void;
  /** The number of fingers down has changed. */
  hold?(fingers: number): void;
  tap?(): void;
}

/** Drag, pinch and wheel on a picture. Returns what lets go of both fingers. */
export function bindDrag(node: HTMLElement, hand: Hand, signal: AbortSignal): () => void {
  const fingers = new Map<number, { x: number; y: number }>();
  let travel = 0;
  node.addEventListener('pointerdown', (event) => {
    if (fingers.size === 2 || !hand.grab(event)) return;
    const { pointerId, clientX: x, clientY: y, button } = event;
    node.setPointerCapture(pointerId);
    travel = fingers.size || button !== 0 ? TAP : 0;
    fingers.set(pointerId, { x, y });
    hand.hold?.(fingers.size);
  }, { signal });
  node.addEventListener('pointermove', (event) => {
    const { pointerId, clientX: x, clientY: y } = event, finger = fingers.get(pointerId);
    if (!finger) return;
    const dx = x - finger.x, dy = y - finger.y;
    travel += Math.hypot(dx, dy);
    let other: { x: number; y: number } | undefined;
    if (fingers.size > 1) for (const f of fingers.values()) if (f !== finger) { other = f; break; }
    if (other) hand.pinch(Math.hypot(finger.x - other.x, finger.y - other.y) / Math.max(1, Math.hypot(x - other.x, y - other.y)), dx / 2, dy / 2);
    else hand.drag(dx, dy, event);
    finger.x = x;
    finger.y = y;
  }, { signal });
  const lift = ({ pointerId }: PointerEvent) => {
    if (!fingers.delete(pointerId)) return false;
    hand.hold?.(fingers.size);
    return true;
  };
  node.addEventListener('pointerup', (event) => {
    if (lift(event) && travel < TAP) hand.tap?.();
  }, { signal });
  node.addEventListener('pointercancel', lift, { signal });
  node.addEventListener('lostpointercapture', lift, { signal });
  // A pinch on a trackpad arrives as a wheel too, and would zoom the page.
  node.addEventListener('wheel', (event) => {
    if (!hand.grab(event)) return;
    event.preventDefault();
    hand.pinch(Math.exp(event.deltaY * .0015), 0, 0);
  }, { passive: false, signal });
  const release = () => {
    for (const id of fingers.keys()) if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
    fingers.clear();
    hand.hold?.(0);
  };
  window.addEventListener('blur', release, { signal });
  document.addEventListener('visibilitychange', release, { signal });
  return release;
}
