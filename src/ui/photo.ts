import type { PhotoRig } from '../render/photoRig';
import type { Stage } from '../render/stage';
import { bindDrag } from './drag';

/** The sliders: what each one says, and what it moves. */
const DIALS: readonly { readonly id: string; readonly text: (value: number) => string; readonly set: (photo: PhotoRig, value: number) => void }[] = [
  { id: 'photo-mm', text: (v) => `${v} mm`, set: ({ goal }, v) => { goal.mm = v; } },
  { id: 'photo-roll', text: (v) => `${v}°`, set: ({ goal }, v) => { goal.roll = v; } },
  { id: 'photo-ev', text: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`, set: (photo, v) => { photo.ev = v; } },
  { id: 'photo-rain', text: (v) => `${v}%`, set: (photo, v) => { photo.rain = v / 100; } },
];

/** The DOM stays separate from the drawing buffer, including the photo controls. */
export function bindPhoto(stage: Stage, toggle: () => void, capture: () => void): () => void {
  const canvas = stage.renderer.domElement, { photo } = stage.rig, { signal } = stage, { classList } = document.body;
  const dials = DIALS.map(({ id, text, set }) => {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!, output = document.querySelector<HTMLOutputElement>(`[for=${id}]`)!;
    const turn = () => {
      const min = Number(input.min), value = input.valueAsNumber;
      input.style.setProperty('--level', `${(value - min) / (Number(input.max) - min) * 100}%`);
      input.setAttribute('aria-valuetext', output.value = text(value));
      set(photo, value);
    };
    input.addEventListener('input', turn, { signal });
    turn();
    return { input, turn };
  });
  const press = (selector: string, act: (button: HTMLButtonElement) => void) => {
    const button = document.querySelector<HTMLButtonElement>(selector)!;
    button.addEventListener('click', (event) => {
      act(button);
      // A mouse or a finger leaves the keyboard to the camera.
      if (event.detail) button.blur();
    }, { signal });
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

  const release = bindDrag(canvas, {
    grab: () => photo.active || classList.contains('clean'),
    drag(right, down, { shiftKey, buttons }) {
      if (!photo.active) return;
      if (shiftKey || buttons & 2) photo.pan(right / innerHeight, down / innerHeight);
      else photo.turn(right * -.009, down * .018);
    },
    pinch(scale, right, down) {
      if (!photo.active) return;
      photo.dolly(scale);
      photo.pan(right / innerHeight, down / innerHeight);
    },
    // A tap on the picture brings hidden controls back, here and in a replay.
    tap: () => classList.remove('clean'),
  }, signal);

  // A key can change modes while a drag is still held.
  return () => {
    release();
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
