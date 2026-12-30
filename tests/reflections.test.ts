import { PerspectiveCamera, Vector3 } from 'three';
import { beforeEach, expect, it } from 'vitest';
import { LastLook } from '../src/render/lastLook';

const camera = new PerspectiveCamera(60, 1.6, .12, 9200), START = new Vector3(12000, 2.1, -8000), STEP = 1 / 60;
let look: LastLook;
const see = (eye: Vector3, yaw = 0, pitch = -.06, roll = 0, inside = false) => {
  camera.position.copy(eye);
  camera.rotation.set(pitch, yaw, roll, 'YXZ');
  camera.updateMatrixWorld();
  return look.next(camera, inside);
};
/** Where on the screen the wet road at y = 0 shows something. */
const mirrored = ({ x, y, z }: Vector3) => new Vector3(x, -y, z).project(camera).multiplyScalar(.5).addScalar(.5);
/** What `before` in road.frag.glsl makes of a place on the screen, from what the last mirror holds there: how deep the image was, and the velocity of its source. */
const before = (screen: Vector3, depth: number, velocity: Vector3) => {
  const [x, y, middle, lens, east, south] = [0, 3, 6, 9, 12, 15].map((o) => new Vector3().fromArray(look.uBefore.value, o)) as [Vector3, Vector3, Vector3, Vector3, Vector3, Vector3];
  const way = x.multiplyScalar(screen.x).addScaledVector(y, screen.y).add(middle);
  const shift = lens.addScaledVector(east, -velocity.x).addScaledVector(south, -velocity.z).divideScalar(depth);
  return new Vector3(way.x / way.z * (1 - shift.z) + shift.x, way.y / way.z * (1 - shift.z) + shift.y);
};

beforeEach(() => {
  look = new LastLook();
  look.drive(STEP, START);
  see(START);
});

it('finds in the last mirror what stands, what drives and our own car, through a turn and a bump', () => {
  const ours = new Vector3(9, 0, -65), still = new Vector3();
  const sources = ([
    ['a barrel', [-6, 1, -14], still],
    ['a sign over the road', [2, 6, -40], still],
    ['a slower car', [3.7, .8, -18], new Vector3(4, 0, -40)],
    ['our own tail lamps', [.7, .75, -6.5], ours],
  ] as const).map(([name, [x, y, z], velocity]) => {
    const source = new Vector3(START.x + x, y, START.z + z);
    return { name, source, velocity, was: mirrored(source), depth: -new Vector3(source.x, -y, source.z).applyMatrix4(camera.matrixWorldInverse).z };
  });
  look.drive(STEP, START.clone().addScaledVector(ours, STEP));
  expect(see(START.clone().addScaledVector(ours, STEP).add(new Vector3(.03, .05, 0)), .012, -.052, .01)).toBe(true);
  for (const { name, source, velocity, was, depth } of sources) {
    const now = mirrored(source.addScaledVector(velocity, STEP)), found = before(now, depth, velocity);
    expect(Math.hypot((found.x - was.x) * 1440, (found.y - was.y) * 900), name).toBeLessThan(.02);
    if (velocity !== ours) expect(Math.hypot((now.x - was.x) * 1440, (now.y - was.y) * 900), name).toBeGreaterThan(5);
  }
});

it('takes the other cars up a hill at the slope our own climbs', () => {
  const climb = new Vector3(0, 3, -60), eye = START.clone().addScaledVector(climb, STEP);
  look.drive(STEP, eye);
  see(eye);
  const [lens, south] = [9, 15].map((o) => new Vector3().fromArray(look.uBefore.value, o)) as [Vector3, Vector3];
  expect(lens.addScaledVector(south, 60).length()).toBeLessThan(1e-5);
});

it('lies still while the game is paused, and drops the mirror on a cut', () => {
  expect(see(START)).toBe(true);
  const middle = new Vector3(.3, .2, 0), found = before(middle, 10, new Vector3(0, 0, -60));
  expect(found.distanceTo(middle)).toBeLessThan(1e-6);
  expect(see(START, 0, 0, 0, true), 'into the cockpit').toBe(false);
  expect(see(START, 0, 0, 0, true)).toBe(true);
  expect(see(START.clone().setZ(-8005), 0, 0, 0, true), 'a jump along the road').toBe(false);
  look.forget();
  expect(see(START.clone().setZ(-8005), 0, 0, 0, true), 'a mirror emptied for a new size').toBe(false);
  camera.fov = 70;
  expect(see(START.clone().setZ(-8005), 0, 0, 0, true), 'another lens').toBe(false);
  camera.fov = 60;
});

it('takes a restart for a cut, not for a car at great speed', () => {
  look.drive(STEP, new Vector3(-20000, 0, 15000));
  expect(look.velocity.length()).toBe(0);
  look.drive(STEP, new Vector3(-20000, 0, 14999));
  expect(look.velocity.length()).toBeCloseTo(60);
});
