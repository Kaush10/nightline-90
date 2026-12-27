import type { PhotoRig } from '../render/photoRig';
import type { Stage } from '../render/stage';

/** The sliders: what each one says, and what it moves. */
const DIALS: readonly { readonly id: string; readonly text: (value: number) => string; readonly set: (photo: PhotoRig, value: number) => void }[] = [
  { id: 'photo-mm', text: (v) => `${v} mm`, set: ({ goal }, v) => { goal.mm = v; } },
  { id: 'photo-roll', text: (v) => `${v}°`, set: ({ goal }, v) => { goal.roll = v; } },
  { id: 'photo-ev', text: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`, set: (photo, v) => { photo.ev = v; } },
  { id: 'photo-rain', text: (v) => `${v}%`, set: (photo, v) => { photo.rain = v / 100; } },
];
/** A finger or mouse that travels less than this is a tap, px. */
const TAP = 6;

/** The DOM stays separate from the drawing buffer, including the photo controls. */
export function bindPhoto(stage: Stage, toggle: () => void, capture: () => void): () => void {
  const canvas = stage.renderer.domElement, { photo } = stage.rig, { classList } = document.body;
  const dials = DIALS.map(({ id, text, set }) => {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!, output = document.querySelector<HTMLOutputElement>(`[for=${id}]`)!;
    const turn = () => {
      const min = Number(input.min), value = input.valueAsNumber;
      input.style.setProperty('--level', `${(value - min) / (Number(input.max) - min) * 100}%`);
      input.setAttribute('aria-valuetext', output.value = text(value));
      set(photo, value);
    };
    input.addEventListener('input', turn);
    turn();
    return { input, turn };
  });
  const press = (selector: string, act: (button: HTMLButtonElement) => void) => {
    const button = document.querySelector<HTMLButtonElement>(selector)!;
    button.addEventListener('click', (event) => {
      act(button);
      // A mouse or a finger leaves the keyboard to the camera.
      if (event.detail) button.blur();
    });
  };
  press('#photo-freeze', (button) => { button.ariaPressed = String(photo.freeze = !photo.freeze); });
  press('#photo-grid', (button) => { button.ariaPressed = String(button.ariaPressed !== 'true'); });
  press('#photo-reset', () => {
    photo.reset();
    for (const { input, turn } of dials) {
      input.value = input.defaultValue;
      turn();
    }
  });
  press('#photo-hide', () => classList.add('clean'));
  press('#photo-save', capture);
  for (const selector of ['#touch-photo', '#pause-photo', '#photo-exit']) press(selector, toggle);

  /** Where each finger on the picture is. One turns the camera, and two aim it and pinch it nearer. */
  const fingers = new Map<number, { x: number; y: number }>();
  let travel = 0;
  canvas.addEventListener('pointerdown', ({ pointerId, clientX: x, clientY: y, button }) => {
    if (!photo.active && !classList.contains('clean')) return;
    canvas.setPointerCapture(pointerId);
    travel = fingers.size || button !== 0 ? TAP : 0;
    fingers.set(pointerId, { x, y });
  });
  canvas.addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y, buttons, shiftKey }) => {
    const finger = fingers.get(pointerId);
    if (!finger) return;
    const dx = x - finger.x, dy = y - finger.y;
    travel += Math.hypot(dx, dy);
    if (photo.active) {
      const other = fingers.size > 1 && [...fingers.values()].find((f) => f !== finger);
      if (other) {
        photo.dolly(Math.hypot(finger.x - other.x, finger.y - other.y) / Math.max(1, Math.hypot(x - other.x, y - other.y)));
        photo.pan(dx / 2 / innerHeight, dy / 2 / innerHeight);
      } else if (shiftKey || buttons & 2) photo.pan(dx / innerHeight, dy / innerHeight);
      else photo.turn(dx * -.009, dy * .018);
    }
    finger.x = x;
    finger.y = y;
  });
  const lift = ({ pointerId }: PointerEvent) => fingers.delete(pointerId);
  // A tap on the picture brings hidden controls back, here and in a replay.
  canvas.addEventListener('pointerup', (event) => {
    if (lift(event) && travel < TAP) classList.remove('clean');
  });
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('lostpointercapture', lift);
  canvas.addEventListener('wheel', ({ deltaY }) => {
    if (photo.active) photo.dolly(Math.exp(deltaY * .0015));
  }, { passive: true });

  // A key can change modes while a drag is still held.
  return () => {
    for (const id of fingers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    fingers.clear();
    classList.remove('clean');
  };
}

export function savePhoto(stage: Stage, done: (message: string) => void): void {
  stage.capture((blob, width, height) => {
    if (!blob) return done('The photo could not be saved');
    const a = document.createElement('a');
    a.download = 'nightline-90.png';
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    done(`Saved ${width} × ${height} PNG`);
  });
}
