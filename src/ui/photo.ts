import type { PhotoRig, Preset } from '../render/photoRig';
import type { Stage } from '../render/stage';
import type { CarId } from '../sim/cars';
import type { Pose } from '../sim/sim';
import { routeDistrict } from '../world/fork';
import { bindDrag } from './drag';

/** The sliders: what each one says, what it moves, and which part of a preset's framing it holds. */
const DIALS: readonly { readonly id: string; readonly text: (value: number) => string; readonly set: (photo: PhotoRig, value: number) => void; readonly holds?: 'mm' | 'roll' }[] = [
  { id: 'photo-mm', text: (v) => `${v} mm`, set: ({ goal }, v) => { goal.mm = v; }, holds: 'mm' },
  { id: 'photo-roll', text: (v) => `${v}°`, set: ({ goal }, v) => { goal.roll = v; }, holds: 'roll' },
  { id: 'photo-ev', text: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`, set: (photo, v) => { photo.ev = v; } },
  { id: 'photo-rain', text: (v) => `${v}%`, set: (photo, v) => { photo.rain = v / 100; } },
];

/** Moved by hand, the framing is no preset's any more. */
export const loosen = (): void => { for (const preset of document.querySelectorAll<HTMLInputElement>('[name=photo-preset]')) preset.checked = false; };

/** The DOM stays separate from the drawing buffer, including the photo controls. */
export function bindPhoto(stage: Stage, toggle: () => void, capture: () => void): () => void {
  const canvas = stage.renderer.domElement, { photo } = stage.rig, { signal } = stage, { classList } = document.body;
  const presets = document.querySelectorAll<HTMLInputElement>('[name=photo-preset]');
  const dials = DIALS.map(({ id, text, set, holds }) => {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!, output = document.querySelector<HTMLOutputElement>(`[for=${id}]`)!;
    const turn = () => {
      const min = Number(input.min), value = input.valueAsNumber;
      input.style.setProperty('--level', `${(value - min) / (Number(input.max) - min) * 100}%`);
      input.setAttribute('aria-valuetext', output.value = text(value));
      set(photo, value);
    };
    input.addEventListener('input', () => {
      turn();
      if (holds) loosen();
    }, { signal });
    turn();
    return { input, turn, holds };
  });
  // Not on change: the one already picked can be taken again, for the road as it is now.
  for (const preset of presets) preset.addEventListener('click', () => {
    photo.take(preset.value as Preset, stage.rig.open);
    for (const { input, turn, holds } of dials) if (holds) {
      input.valueAsNumber = photo.goal[holds];
      turn();
    }
  }, { signal });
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
    for (const preset of presets) preset.checked = preset.defaultChecked;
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
      loosen();
      if (shiftKey || buttons & 2) photo.pan(right / innerHeight, down / innerHeight);
      else photo.turn(right * -.009, down * .018);
    },
    pinch(scale, right, down) {
      if (!photo.active) return;
      loosen();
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

/** After the car and the district, both by the short names the game knows them by. */
export const photoName = (car: CarId, { s, d }: Pick<Pose, 's' | 'd'>): string => `nightline-90-${car}-${routeDistrict(s, d).id}.png`;

export function savePhoto(stage: Stage, done: (message: string) => void): void {
  // Encoding takes a while, and the car may be driving again by the end of it.
  const name = photoName(stage.style.car, stage.shown.pose);
  stage.capture(async (blob, width, height) => {
    if (!blob) return done('The photo could not be saved');
    const saved = `Saved ${width} × ${height} PNG`;
    // On a phone or a tablet the way into the photo library is the share sheet. A game on the Home Screen has no way back from a download.
    if (matchMedia('(pointer: coarse)').matches) {
      const files = [new File([blob], name, { type: blob.type })];
      if (navigator.canShare?.({ files })) try {
        await navigator.share({ files });
        return done(saved);
      } catch (error) {
        if ((error as DOMException).name === 'AbortError') return;
      }
      if (matchMedia('(display-mode: standalone)').matches) return done('The photo could not be saved');
    }
    const a = document.createElement('a');
    a.download = name;
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    done(saved);
  });
}
