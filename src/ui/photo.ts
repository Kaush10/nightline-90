import type { Stage } from '../render/stage';

/** The DOM stays separate from the drawing buffer, including the photo controls. */
export function bindPhoto(stage: Stage, toggle: () => void, capture: () => void): void {
  const canvas = stage.renderer.domElement, { photo } = stage.rig;
  let x = 0, y = 0;
  const exposure = document.querySelector<HTMLInputElement>('#photo-ev')!;
  const lens = document.querySelector<HTMLInputElement>('#photo-mm')!;
  const freeze = document.querySelector<HTMLButtonElement>('#photo-freeze')!;
  const mark = (input: HTMLInputElement) => {
    const min = Number(input.min);
    input.style.setProperty('--level', `${(input.valueAsNumber - min) / (Number(input.max) - min) * 100}%`);
  };
  mark(exposure);
  mark(lens);
  exposure.addEventListener('input', () => {
    mark(exposure);
    photo.ev = exposure.valueAsNumber;
    document.querySelector<HTMLOutputElement>('[for=photo-ev]')!.value = `${photo.ev > 0 ? '+' : ''}${photo.ev.toFixed(1)} EV`;
  });
  lens.addEventListener('input', () => {
    mark(lens);
    photo.mm = lens.valueAsNumber;
    document.querySelector<HTMLOutputElement>('[for=photo-mm]')!.value = `${photo.mm} mm`;
  });
  freeze.addEventListener('click', (event) => {
    photo.freeze = !photo.freeze;
    freeze.ariaPressed = String(photo.freeze);
    if (event.detail) freeze.blur();
  });
  const grid = document.querySelector<HTMLButtonElement>('#photo-grid')!;
  grid.addEventListener('click', (event) => {
    grid.ariaPressed = String(grid.ariaPressed !== 'true');
    if (event.detail) grid.blur();
  });
  document.querySelector('#touch-photo')!.addEventListener('click', toggle);
  document.querySelector('#photo-hide')!.addEventListener('click', () => document.body.classList.add('clean'));
  canvas.addEventListener('pointerdown', (event) => {
    if (!photo.active) return;
    document.body.classList.remove('clean');
    canvas.setPointerCapture(event.pointerId);
    x = event.clientX;
    y = event.clientY;
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!photo.active || !canvas.hasPointerCapture(event.pointerId)) return;
    photo.orbit += (x - event.clientX) * .009;
    photo.height = Math.max(.35, Math.min(12, photo.height + (event.clientY - y) * .018));
    x = event.clientX;
    y = event.clientY;
  });
  canvas.addEventListener('wheel', (event) => {
    if (photo.active) photo.radius = Math.min(16, Math.max(4.2, photo.radius + event.deltaY * .01));
  });
  document.querySelector('#photo-save')!.addEventListener('click', capture);
  document.querySelector('#photo-exit')!.addEventListener('click', toggle);
}

export function savePhoto(stage: Stage): void {
  stage.capture((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.download = 'nightline-90.png';
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
}
