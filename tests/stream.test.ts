import { PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { InstanceStream, View } from '../src/render/stream';

it('reuses one range across partial uploads after the renderer clears it', () => {
  const data = new Float32Array(100), stream = new InstanceStream(data, 5);
  stream.upload(20);
  const range = stream.updateRanges[0];
  stream.clearUpdateRanges();
  stream.upload(9, 3);
  expect(stream.updateRanges[0]).toBe(range);
  expect(range).toEqual({ start: 15, count: 30 });
  expect(stream.array).toBe(data);
});

it('keeps edge lights in view when the camera turns without replacing the plane vectors', () => {
  const camera = new PerspectiveCamera(90, 1), view = new View();
  view.set(camera);
  const { forward, right } = view;
  expect(view.outside(11, 0, -10, 1)).toBe(false);
  expect(view.outside(12, 0, -10, 1)).toBe(true);
  camera.rotation.y = Math.PI;
  camera.updateMatrixWorld();
  view.set(camera);
  expect(view.outside(0, 0, -10, 1)).toBe(true);
  expect(view.forward).toBe(forward);
  expect(view.right).toBe(right);
});
