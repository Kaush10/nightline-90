import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig } from '../src/render/cameraRig';
import type { Hero } from '../src/render/hero';
import { Rush } from '../src/render/rush';
import { autopilot, Sim } from '../src/sim/sim';
import { makeControls } from '../src/sim/player';
import { makeFrame, Track } from '../src/world/track';

const track = new Track();

/** Two seconds of boost and two of cruising, `fps` frames a second, with a hair's breadth pass in the middle of each. What the lens and the film were asked for, frame by frame. */
function burst(fps: number, calm = false) {
  const sim = new Sim(track), camera = new PerspectiveCamera(60, 16 / 9), rush = new Rush(), rig = new CameraRig(track, camera, rush, () => false);
  const body = { position: new Vector3(), right: new Vector3(), up: new Vector3(), fwd: new Vector3() }, hero = { body } as unknown as Hero;
  const controls = makeControls(), frame = makeFrame(), dt = 1 / fps, fov: number[] = [], haste: number[] = [], surge: number[] = [];
  sim.reset(3000, 1, 60);
  sim.player.boost = 1;
  rig.calm = calm;
  rig.cut(sim, 'drive');
  for (let i = 0; i < 4 * fps; i++) {
    autopilot(sim, 60, controls);
    controls.boost = i < 2 * fps;
    sim.advance(dt, controls);
    if (i === fps || i === 3 * fps) {
      rig.kick(3.4);
      rush.startle(1);
    }
    const { s, d } = sim.pose, at = track.sampleAt(s, d, frame);
    body.position.set(at.px + at.rx * d, at.py + at.ry * d, at.pz + at.rz * d);
    body.right.set(at.rx, at.ry, at.rz);
    body.up.set(at.ux, at.uy, at.uz);
    body.fwd.set(at.fx, at.fy, at.fz);
    rush.step(sim, dt, calm);
    rig.update(sim, hero, dt);
    fov.push(camera.fov);
    haste.push(rush.haste);
    surge.push(rush.surge);
  }
  return { fov, haste, surge };
}

const widest = (values: number[]) => values.reduce((most, value, i) => i ? Math.max(most, Math.abs(value - values[i - 1]!)) : most, 0);

describe('a boost', () => {
  it('opens the lens and lets it go again without a jolt, even through a needle\'s eye', () => {
    const { fov, haste } = burst(60);
    expect(Math.max(...fov) - fov[0]!).toBeGreaterThan(6);
    expect(Math.max(...fov) - fov.at(-1)!).toBeGreaterThan(3);
    expect(widest(fov)).toBeLessThan(.7);
    expect(widest(haste)).toBeLessThan(.04);
  });

  it('swells the same on a fast screen and a slow one', () => {
    const slow = burst(30).surge, fast = burst(120).surge;
    for (let i = 0; i < slow.length; i++) expect(fast[i * 4 + 3]).toBeCloseTo(slow[i]!, 1);
  });

  it('moves the lens far less when less motion is asked for', () => {
    const range = ({ fov }: { fov: number[] }) => Math.max(...fov) - Math.min(...fov);
    expect(range(burst(60, true))).toBeLessThan(range(burst(60)) * .6);
  });
});
