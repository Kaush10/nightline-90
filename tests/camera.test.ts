import { BufferGeometry, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Backdrop } from '../src/render/backdrop';
import { CAMERA_MODES, type CameraMode, CameraRig } from '../src/render/cameraRig';
import type { Hero } from '../src/render/hero';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim } from '../src/sim/sim';
import { DISTRICTS, TUNNEL_SHAPE } from '../src/world/corridor';
import { pavement, tunnelAt } from '../src/world/fork';
import { HAZARDS } from '../src/world/hazards';
import { laneCentre } from '../src/world/lanes';
import { makeFrame, makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track(), FRAME = 1 / 120;

/** The simulation and its camera, with the car placed as the game places it. */
function road(mode: CameraMode, s: number, lane: number, speed: number) {
  const sim = new Sim(track), camera = new PerspectiveCamera(60, 16 / 9), rig = new CameraRig(track, camera, () => false), f = makeFrame();
  const body = { position: new Vector3(), right: new Vector3(), up: new Vector3(), fwd: new Vector3() };
  const hero = { eye: new Vector3(-.37, 1.12, -.1), bonnet: new Vector3(0, 1.05, -1.02), body } as unknown as Hero;
  const place = () => {
    const { pose: { s, d, psi } } = sim, c = Math.cos(psi), n = Math.sin(psi);
    track.sampleAt(s, d, f);
    body.position.set(f.px + f.rx * d, f.py + f.ry * d, f.pz + f.rz * d);
    body.fwd.set(f.fx * c + f.rx * n, f.fy * c + f.ry * n, f.fz * c + f.rz * n);
    body.up.set(f.ux, f.uy, f.uz);
    body.right.crossVectors(body.fwd, body.up);
  };
  const controls = makeControls();
  const step = (drive = true) => {
    sim.advance(FRAME, drive ? autopilot(sim, speed, controls) : makeControls());
    place();
    rig.update(sim, hero, FRAME);
  };
  /** The lens from the middle of the car: right, up, ahead. */
  const lens = () => {
    const away = camera.position.clone().sub(body.position);
    return new Vector3(away.dot(body.right), away.dot(body.up), away.dot(body.fwd));
  };
  sim.reset(s, lane, speed);
  rig.mode = mode;
  rig.cut(sim, 'drive');
  step();
  return { sim, camera, rig, body, step, lens };
}

describe('changing views', () => {
  it.each(CAMERA_MODES.flatMap((from) => CAMERA_MODES.filter((to) => to !== from).map((to) => [from, to] as const)))('moves from %s to %s without a jump, even after crossing the road', (from, to) => {
    const { sim, camera, rig, step, lens } = road(from, 3000, 0, 60);
    for (let i = 0; i < 90; i++) step();
    // Three lanes over since the boom last moved.
    sim.player.d += 11;
    for (let i = 0; i < 90; i++) step();
    rig.view(to);
    let before = lens(), looking = camera.quaternion.clone(), fov = camera.fov;
    for (let i = 0; i < 72; i++) {
      step();
      const at = lens();
      expect(at.distanceTo(before)).toBeLessThan(.4);
      expect(looking.angleTo(camera.quaternion)).toBeLessThan(.03);
      expect(Math.abs(camera.fov - fov)).toBeLessThan(1);
      expect(Math.abs(at.x)).toBeLessThan(.7);
      before = at;
      looking = camera.quaternion.clone();
      fov = camera.fov;
    }
    expect(rig.settled).toBe(true);
    expect(rig.seated).toBe(to === 'cockpit');
    expect(before.z).toBeCloseTo({ close: -6, far: -9.1, cockpit: .1, hood: 1.02 }[to], 0);
  });

  it('stays smooth when the key is pressed faster than the camera can move', () => {
    const { rig, step, lens } = road('close', 3000, 2, 60);
    let before = lens();
    for (let i = 0; i < 240; i++) {
      if (i % 13 === 0) rig.view(CAMERA_MODES[(CAMERA_MODES.indexOf(rig.mode) + 1) % 4]!);
      step();
      expect(lens().distanceTo(before)).toBeLessThan(.4);
      before = lens();
    }
  });
});

describe('the view of a wreck', () => {
  it.each(DISTRICTS.flatMap(({ id, start }) => (['close', 'cockpit'] as const).map((mode) => [id, mode, start] as const)))('keeps the car in frame and the lens on the road in %s, from %s', (id, mode, start) => {
    const edges = { left: 0, right: 0 }, section = makeSection();
    for (const [lane, turn] of [[0, -.1], [1, .1]] as const) {
      const { sim, camera, rig, body, step } = road(mode, track.wrap(start + 620), lane, 62);
      for (let i = 0; i < 120; i++) step();
      sim.player.damage = 1;
      sim.player.psi = turn;
      step();
      expect(sim.wrecked).toBe(true);
      rig.go('wreck', 1.6);
      step(false);
      const looking = camera.quaternion.clone();
      for (let i = 0; i < 960; i++) {
        step(false);
        expect(looking.angleTo(camera.quaternion)).toBeLessThan(.035);
        looking.copy(camera.quaternion);
        const at = body.position.clone().project(camera);
        expect(Math.max(Math.abs(at.x), Math.abs(at.y))).toBeLessThan(.9);
        const away = camera.position.clone().sub(body.position), f = track.sampleAt(sim.pose.s, sim.pose.d, makeFrame());
        const s = track.wrap(sim.pose.s + away.x * f.fx + away.y * f.fy + away.z * f.fz), { left, right } = pavement(s, sim.pose.d, sectionAt(s, section), edges);
        const d = sim.pose.d + away.x * f.rx + away.y * f.ry + away.z * f.rz;
        expect(d).toBeGreaterThan(left);
        expect(d).toBeLessThan(right);
        expect(away.y).toBeLessThan(5);
      }
      expect(id).toBeTruthy();
    }
  });
});

describe('the roadside cameras of a replay', () => {
  it('stand over the car\'s own road, clear of barrels and the tunnel roof, all the way round the loop', () => {
    const { sim, camera, rig, body, step } = road('close', 1000, 1, 60), f = makeFrame(), section = makeSection(), edges = { left: 0, right: 0 };
    const roof = TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam, away = new Vector3();
    rig.replay = 'gantry';
    sim.traffic.crowd = 0;
    let low = 0, high = 0;
    for (let s = 60; s < track.length - 60; s += 31) {
      const lane = s % 2 ? 0 : Math.floor(sectionAt(s, section).lanes + .03) - 1;
      sim.reset(s, lane, 60);
      // A clip can end anywhere, on either side of the road.
      rig.finish = track.wrap(s + s % 700);
      rig.finishD = laneCentre(lane);
      step(false);
      const { post } = rig, { d } = sim.pose, { left, right } = pavement(post, d, sectionAt(post, section), edges);
      track.sampleAt(post, d, f);
      away.copy(camera.position).sub(new Vector3(f.px, f.py, f.pz));
      const across = away.x * f.rx + away.y * f.ry + away.z * f.rz, above = away.x * f.ux + away.y * f.uy + away.z * f.uz;
      expect(across, `at ${s}`).toBeGreaterThan(left);
      expect(across, `at ${s}`).toBeLessThan(right);
      expect(above, `at ${s}`).toBeGreaterThan(.4);
      expect(above, `at ${s}`).toBeLessThan(roof);
      expect(body.position.clone().project(camera).length(), `at ${s}`).toBeLessThan(1.3);
      if (above > 2) {
        high++;
        continue;
      }
      low++;
      for (const { s: at, d, halfLength, halfWidth, kind } of HAZARDS) {
        if (Math.abs(track.delta(at, post)) < halfLength + .4) expect(Math.abs(across - d), `${kind} at ${at}`).toBeGreaterThan(halfWidth + .2);
      }
    }
    expect(Math.min(low, high)).toBeGreaterThan(200);
  });
});

describe('photo mode', () => {
  it('opens on the selected framing and resets without finishing a previous drag', () => {
    const { sim, camera, rig: { photo } } = road('close', 1000, 1, 60), target = new Vector3();
    const eye = () => {
      photo.aim(sim, camera.aspect, camera.position, target, camera.up);
      return camera.position.clone();
    };
    const opening = eye();
    photo.turn(1, 3);
    photo.glide(FRAME, false);
    const moving = eye();
    photo.open(sim.time);
    const framed = eye();
    expect(framed).not.toEqual(moving);
    photo.glide(FRAME, false);
    expect(eye()).toEqual(framed);
    photo.reset();
    expect(eye()).toEqual(opening);
  });

  it('levels road bank along the shore while driving and preserves Dutch tilt in photo mode', () => {
    const backdrop = new Backdrop(track, new BufferGeometry()), glow = new Vector3();
    for (const s of [25500, 32800]) {
      const { sim, camera, rig, step } = road('close', s, 2, 50);
      step(false);
      backdrop.update(camera, glow, s, false);
      expect(Math.abs(camera.matrixWorld.elements[1]!)).toBeLessThan(.001);

      rig.photo.open(sim.time);
      for (const deg of [-14, 14]) {
        rig.photo.goal.roll = deg;
        rig.photo.glide(1, true);
        step(false);
        backdrop.update(camera, glow, s, false, rig.photo.tilt);
        const actual = Math.atan2(camera.matrixWorld.elements[1]!, camera.matrixWorld.elements[5]!) * 180 / Math.PI;
        expect(actual).toBeCloseTo(-deg, 1);
      }
      rig.photo.active = false;
    }
  });

  it('keeps the lens over the road, under the roof and out of the car, however it is dragged, all the way round the loop', () => {
    const { sim, camera, rig: { photo }, body, step } = road('close', 1000, 1, 60), f = makeFrame(), section = makeSection(), edges = { left: 0, right: 0 };
    const roof = TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam, away = new Vector3();
    sim.traffic.crowd = 0;
    photo.active = true;
    for (let s = 60; s < track.length - 60; s += 97) {
      const lane = s % 2 ? 0 : Math.floor(sectionAt(s, section).lanes + .03) - 1;
      sim.reset(s, lane, 60);
      for (const [orbit, lift, nearer] of [[0, -99, .01], [Math.PI / 2, 99, .01], [Math.PI, -99, 99], [-Math.PI / 2, -99, 99]] as const) {
        photo.reset();
        photo.turn(orbit - photo.goal.orbit, lift);
        photo.dolly(nearer);
        photo.glide(FRAME, true);
        step(false);
        const { pose } = sim, radius = Math.max(photo.goal.radius, sim.player.tune.length / 2 + 1.7), at = track.wrap(pose.s - Math.cos(orbit) * radius);
        const { left, right } = pavement(at, pose.d, sectionAt(at, section), edges), where = `at ${s}, from ${orbit.toFixed(1)}`;
        track.sampleAt(at, pose.d, f);
        away.copy(camera.position).sub(new Vector3(f.px, f.py, f.pz));
        const across = away.x * f.rx + away.y * f.ry + away.z * f.rz, above = away.x * f.ux + away.y * f.uy + away.z * f.uz;
        expect(across, where).toBeGreaterThan(left);
        expect(across, where).toBeLessThan(right);
        expect(above, where).toBeGreaterThan(.3);
        if (tunnelAt(at, across)) expect(above, where).toBeLessThan(roof);
        expect(camera.position.distanceTo(body.position), where).toBeGreaterThan(sim.player.tune.length / 2);
        for (const h of HAZARDS) {
          if (Math.abs(track.delta(h.s, at)) < h.halfLength && Math.abs(h.d - across) < h.halfWidth) expect(above, `${h.kind} ${where}`).toBeGreaterThan(1.4);
        }
      }
    }
  });
});
