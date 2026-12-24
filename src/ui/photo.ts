import type { Stage } from '../render/stage';

/** The DOM stays separate from the drawing buffer, including the photo controls. */
export function bindPhoto(stage: Stage, leave: () => void, capture: () => void): void {
  const canvas = stage.renderer.domElement, { photo } = stage.rig;
  let x = 0, y = 0;
  canvas.addEventListener('pointerdown', (event) => {
    if (!photo.active) return;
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
  document.querySelector('#photo-exit')!.addEventListener('click', leave);
}

export function savePhoto(stage: Stage): void {
  // Read before the browser discards the WebGL back buffer.
  stage.update(0, false);
  stage.render();
  stage.renderer.domElement.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.download = 'nightline-90.png';
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
}
