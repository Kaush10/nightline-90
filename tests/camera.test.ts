import { BufferGeometry, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Backdrop } from '../src/render/backdrop';
import { CAMERA_MODES, type CameraMode, CameraRig } from '../src/render/cameraRig';
import type { Hero } from '../src/render/hero';
import { type Preset, PRESETS } from '../src/render/photoRig';
import { Rush } from '../src/render/rush';
import { Sh } from '../src/render/showRig';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim } from '../src/sim/sim';
import { DISTRICTS, TUNNEL_SHAPE } from '../src/world/corridor';
import { DECK, KENNEDY_SPLIT, pavement, tunnelAt } from '../src/world/fork';
import { HAZARDS } from '../src/world/hazards';
import { laneCentre } from '../src/world/lanes';
import { makeFrame, makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track(), FRAME = 1 / 120;

/** The simulation and its camera, with the car placed as the game places it. */
function road(mode: CameraMode, s: number, lane: number, speed: number) {
  const sim = new Sim(track), camera = new PerspectiveCamera(60, 16 / 9), rush = new Rush(), rig = new CameraRig(track, camera, rush, () => false), f = makeFrame();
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
    rush.step(sim, FRAME, rig.calm);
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
  return { sim, camera, rig, body, hero, step, lens };
}

describe('changing views', () => {
  it('frames the same grid after a drive as it does from the hub', () => {
    const { rig, sim, camera, hero } = road('close', 3000, 2, 44);
    const grid = (from: 'hub' | 'drive') => {
      rig.cut(sim, from);
      for (let i = 0; i < 30; i++) rig.update(sim, hero, .1);
      rig.cut(sim, 'grid');
      rig.go('drive', 1.5);
      rig.update(sim, hero, FRAME);
      return [camera.fov, ...camera.position.toArray()];
    };
    expect(grid('drive')).toEqual(grid('hub'));
  });

  it('starts a cockpit restart on the grid before moving back into the seat', () => {
    const { rig, sim, step } = road('cockpit', 3000, 2, 44);
    rig.cut(sim, 'grid');
    rig.go('drive', 1.5);
    step();
    expect(rig.rigid).toBe(false);
    for (let i = 0; i < 180; i++) step();
    expect(rig.seated).toBe(true);
  });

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

describe('the cameras of a replay', () => {
  it('frames a paused hood replay the same after a fast or slow section', () => {
    const { rig, hero, sim, camera } = road('hood', 1000, 1, 60);
    rig.replay = 'hood';
    const seek = (speed: number) => {
      sim.reset(1000, 1, speed);
      rig.update(sim, hero, 2);
      sim.reset(1000, 1, 60);
      rig.cut(sim);
      rig.update(sim, hero, 0);
      return camera.fov;
    };
    expect(seek(90)).toBeCloseTo(seek(10));
  });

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

describe('the garage', () => {
  /** The lens against the road under it and the car. */
  function sight({ sim, camera, body }: ReturnType<typeof road>) {
    const { s, d } = sim.pose, f = track.sampleAt(s, d, makeFrame()), away = camera.position.clone().sub(body.position);
    const at = track.wrap(s + away.dot(new Vector3(f.fx, f.fy, f.fz))), across = d + away.dot(new Vector3(f.rx, f.ry, f.rz)), { left, right } = pavement(at, d, sectionAt(at, makeSection()), { left: 0, right: 0 });
    return { at, across, left, right, above: away.dot(body.up), ahead: Math.abs(away.dot(body.fwd)), beside: Math.abs(away.dot(body.right)) };
  }

  it.each([...DISTRICTS.map(({ id, start }) => [id, start + 900, id === 'wacker' ? 1 : 2] as const), ['the deck over Wacker', 20400, 3], ['the Kennedy locals', 12000, 3], ['the flyover', 15900, 4]] as const)('turns the car all the way round in %s with the lens on the road, clear of the car', (id, s, lane) => {
    const view = road('close', s, lane, 41), { sim, camera, rig, body, step } = view, { show } = rig;
    sim.traffic.crowd = 0;
    rig.cut(sim, 'garage');
    step();
    const bearing = () => {
      const { x, z } = view.lens();
      return Math.atan2(x, z);
    };
    let turned = 0, before = view.lens(), looking = camera.quaternion.clone(), was = bearing();
    // Down low, up high, right in, right out, and round twice at each.
    for (const [lift, scale] of [[-999, .01], [999, 1], [0, 99], [-999, 1]] as const) {
      show.held = true;
      show.turn(0, lift);
      show.dolly(scale);
      for (let i = 0; i < 480; i++) {
        const from = show.f[Sh.Yaw]!;
        show.turn(-3, 0);
        step();
        turned += show.f[Sh.Yaw]! - from;
        const { at, across, left, right, above, ahead, beside } = sight(view), where = `${id} after ${turned.toFixed(1)} rad, at ${sim.pose.s.toFixed()} m`;
        expect(across, where).toBeGreaterThan(left);
        expect(across, where).toBeLessThan(right);
        expect(above, where).toBeGreaterThan(.3);
        if (tunnelAt(at, across)) expect(above, where).toBeLessThan(TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam);
        const { length, width } = sim.player.tune;
        expect(ahead > length / 2 + .3 || beside > width / 2 + .3 || above > 1.9, `${where}: ${ahead.toFixed(2)}, ${beside.toFixed(2)}, ${above.toFixed(2)}`).toBe(true);
        const middle = body.position.clone().project(camera);
        expect(Math.abs(middle.y), where).toBeLessThan(.9);
        const lens = view.lens();
        expect(lens.distanceTo(before), where).toBeLessThan(.8);
        expect(looking.angleTo(camera.quaternion), where).toBeLessThan(.15);
        // The drag turns the car all the time, with none of it lost against a wall.
        if (i % 12 === 11) {
          const now = bearing();
          expect(Math.atan2(Math.sin(was - now), Math.cos(was - now)), where).toBeGreaterThan(.03);
          was = now;
        }
        before = lens;
        looking = camera.quaternion.clone();
      }
    }
    expect(turned).toBeGreaterThan(8 * Math.PI);
  });

  it.each([['its road narrows', DECK.from - 300, 1, 0], ['it changes lanes underground', DECK.from + 900, 1, -3.7]] as const)('swings round to the open side of the car when %s, and keeps the angle it was turned to', (_, s, lane, over) => {
    const { sim, camera, rig, body, step, lens } = road('close', s, lane, 41);
    const hold = (across: number) => {
      sim.player.d = laneCentre(lane) + across;
      step();
    };
    sim.traffic.crowd = 0;
    rig.cut(sim, 'garage');
    for (let i = 0; i < 60; i++) hold(0);
    rig.show.held = true;
    rig.show.turn(40, 0);
    for (let i = 0; i < 60; i++) hold(0);
    rig.show.held = false;
    const angle = () => Math.atan2(lens().x, -lens().z), from = angle();
    let before = lens(), looking = camera.quaternion.clone();
    for (let i = 0; i < 1500; i++) {
      // Held short of the turntable, so nothing but the road moves the lens.
      rig.show.f[Sh.Idle] = 0;
      hold(over * Math.min(1, i / 240));
      const at = lens();
      expect(at.distanceTo(before)).toBeLessThan(.3);
      expect(looking.angleTo(camera.quaternion)).toBeLessThan(.06);
      expect(Math.abs(body.position.clone().project(camera).y)).toBeLessThan(.9);
      before = at;
      looking = camera.quaternion.clone();
    }
    const { s: at, d } = sim.pose, { left, right } = pavement(at, d, sectionAt(at, makeSection()), { left: 0, right: 0 });
    expect(Math.sign(lens().x)).toBe(right - d > d - left ? 1 : -1);
    expect(Math.sign(from)).toBe(-Math.sign(angle()));
    // Along the wall it stands a little nearer the end of the car than it would in the open.
    expect(Math.abs(Math.abs(angle()) - Math.abs(from))).toBeLessThan(.45);
  });

  it('waits for the hand to let go before crossing to the open side of the Kennedy split', () => {
    const { sim, rig, step, lens } = road('close', KENNEDY_SPLIT.from - 150, 1, 41);
    sim.traffic.crowd = 0;
    rig.cut(sim, 'garage');
    rig.show.held = true;
    const stay = (seconds: number) => {
      for (let i = 0; i < seconds / FRAME; i++) {
        sim.player.d = laneCentre(1);
        step();
      }
    };
    stay(4);
    expect(sim.pose.s).toBeGreaterThan(KENNEDY_SPLIT.from);
    expect(lens().x).toBeGreaterThan(0);
    rig.show.held = false;
    stay(2);
    expect(lens().x).toBeLessThan(0);
  });

  it('coasts after a flick, comes to rest, then turns slowly by itself the way it was thrown', () => {
    const { sim, rig, step } = road('close', 1000, 1, 41), { show: { f }, show } = rig;
    rig.cut(sim, 'garage');
    show.held = true;
    for (let i = 0; i < 12; i++) {
      show.turn(8, 0);
      step();
    }
    show.held = false;
    const thrown = f[Sh.Spin]!, at = f[Sh.Yaw]!;
    expect(thrown).toBeLessThan(-3);
    for (let i = 0; i < 240; i++) {
      const before = Math.abs(f[Sh.Spin]!);
      step();
      expect(Math.abs(f[Sh.Spin]!)).toBeLessThan(before);
    }
    expect(f[Sh.Yaw]! - at).toBeLessThan(-1);
    expect(Math.abs(f[Sh.Spin]!)).toBeLessThan(.05);
    for (let i = 0; i < 1200; i++) step();
    expect(f[Sh.Spin]).toBeCloseTo(-.12, 2);
  });

  it('seats the driver from any angle and back without a jump, and the head turns only as far as the cabin is built', () => {
    const { sim, camera, rig, body, step, lens } = road('close', 1000, 1, 41), { show } = rig;
    rig.cut(sim, 'garage');
    show.turn(-420, 60);
    for (let i = 0; i < 60; i++) step();
    let before = lens(), looking = camera.quaternion.clone();
    const swing = () => {
      for (let i = 0; i < 240; i++) {
        step();
        expect(lens().distanceTo(before)).toBeLessThan(.25);
        expect(looking.angleTo(camera.quaternion)).toBeLessThan(.08);
        before = lens();
        looking = camera.quaternion.clone();
      }
    };
    rig.go('cabin', 1.15);
    swing();
    expect(rig.seated).toBe(true);
    /** How far to the right of the bonnet the driver looks. */
    const glance = () => {
      const gaze = camera.getWorldDirection(new Vector3());
      return Math.atan2(gaze.dot(body.right), gaze.dot(body.fwd));
    };
    for (const way of [1, -1]) {
      show.held = true;
      show.turn(way * -9999, 0);
      for (let i = 0; i < 90; i++) step();
      expect(glance() * way).toBeCloseTo(.75, 1);
      // Let go, and the driver looks back at the road.
      show.held = false;
      for (let i = 0; i < 1200; i++) step();
      expect(glance()).toBeCloseTo(0, 1);
    }
    before = lens();
    looking = camera.quaternion.clone();
    rig.go('garage', 1.15);
    swing();
    expect(rig.seated).toBe(false);
  });

  it('finishes the garage cut at once beside the Lower Wacker divider in reduced motion', () => {
    const { sim, rig, hero, camera } = road('close', 20400, 1, 41);
    rig.calm = true;
    rig.cut(sim, 'hub');
    rig.update(sim, hero, 5);
    rig.go('garage', 1.5);
    rig.update(sim, hero, FRAME);
    const first = camera.position.clone();
    rig.update(sim, hero, 2);
    expect(camera.position.distanceTo(first)).toBeLessThan(.01);
  });

  it('cuts between views and holds still in calm motion', () => {
    const { sim, rig, step, lens } = road('close', 1000, 1, 41), { show } = rig;
    rig.calm = true;
    rig.cut(sim, 'garage');
    rig.go('cabin', 1.15);
    step();
    expect(rig.seated).toBe(true);
    rig.go('garage', 1.15);
    step();
    expect(rig.seated).toBe(false);
    const there = lens();
    step();
    expect(lens().distanceTo(there)).toBeLessThan(.02);
    show.held = true;
    show.turn(-100, 0);
    show.held = false;
    const at = show.f[Sh.Yaw]!;
    for (let i = 0; i < 900; i++) step();
    expect(show.f[Sh.Yaw]).toBe(at);
  });
});

describe('the menus', () => {
  it.each([['Lower Wacker', 'hub', DECK, 1], ['the Kennedy express', 'hub', KENNEDY_SPLIT, 1], ['Lower Wacker', 'drawer', DECK, 1], ['the Kennedy express', 'drawer', KENNEDY_SPLIT, 1], ['Lower Wacker', 'radio', DECK, 1], ['Lower Wacker', 'career', DECK, 1]] as const)('come in to %s with the %s lens beside the car, never behind the end of the divider', (_, shot, split, lane) => {
    const { sim, camera, rig, body, step, lens } = road('close', split.from - 120, lane, 41), f = makeFrame(), edges = { left: 0, right: 0 };
    sim.traffic.crowd = 0;
    rig.cut(sim, shot);
    step();
    let before = lens();
    for (let i = 0; i < 1200; i++) {
      step();
      const { s, d } = sim.pose, at = lens();
      expect(at.distanceTo(before), `at ${s.toFixed()} m`).toBeLessThan(.1);
      before = at;
      if (Math.abs(s - split.from) > 15) continue;
      const past = track.wrap(split.from + 1), { right } = pavement(past, d, sectionAt(past, makeSection()), edges);
      track.sampleAt(s, d, f);
      expect(d + camera.position.clone().sub(body.position).dot(new Vector3(f.rx, f.ry, f.rz)), `at ${s.toFixed()} m`).toBeLessThan(right);
    }
  });
});

describe('photo mode', () => {
  const presets = Object.keys(PRESETS) as Preset[];

  it('eases to each preset the short way round, or goes straight there without motion', () => {
    const { rig: { photo }, step, lens } = road('close', 3000, 2, 60);
    photo.open(0);
    for (const preset of presets) {
      photo.take(preset, 1);
      photo.glide(FRAME, true);
      step(false);
      const there = lens();
      // Three times round the car by hand, and back.
      photo.turn(19, 0);
      photo.glide(FRAME, true);
      step(false);
      photo.take(preset, 1);
      let before = lens(), swept = 0;
      for (let i = 0; i < 90; i++) {
        photo.glide(FRAME, false);
        step(false);
        const at = lens();
        swept += Math.abs(Math.atan2(at.x * before.z - at.z * before.x, at.x * before.x + at.z * before.z));
        before = at;
      }
      expect(swept, preset).toBeLessThan(Math.PI + .1);
      expect(before.distanceTo(there), preset).toBeLessThan(.05);
    }
  });

  it('has the default framing under Hero, whichever side of the car is open', () => {
    const { rig: { photo } } = road('close', 1000, 1, 60), opening = { ...photo.goal };
    for (const side of [1, -1] as const) {
      photo.take('low', side);
      photo.take('hero', side);
      expect(photo.goal).toEqual(opening);
    }
    photo.take('low', 1);
    photo.reset();
    expect(photo.goal).toEqual(opening);
  });

  it.each([0, 1])('shoots Low and Side from the open side of a narrow tunnel, not over the roof, in lane %i of Lower Wacker', (lane) => {
    const { rig, step, lens } = road('close', (DECK.from + DECK.to) / 2, lane, 40);
    rig.photo.open(0);
    for (const preset of ['low', 'side'] as const) {
      rig.photo.take(preset, rig.open);
      rig.photo.glide(FRAME, true);
      step(false);
      const { x, y } = lens();
      expect(Math.sign(x), preset).toBe(lane ? -1 : 1);
      expect(y, preset).toBeLessThan(1.6);
    }
  });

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

  it('keeps the lens over the road, under the roof and out of the car, however it is dragged and from every preset, all the way round the loop', () => {
    const { sim, camera, rig, body, step } = road('close', 1000, 1, 60), { photo } = rig, f = makeFrame(), section = makeSection(), edges = { left: 0, right: 0 };
    const roof = TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam, away = new Vector3();
    sim.traffic.crowd = 0;
    photo.active = true;
    for (let s = 60; s < track.length - 60; s += 97) {
      const lane = s % 2 ? 0 : Math.floor(sectionAt(s, section).lanes + .03) - 1;
      sim.reset(s, lane, 60);
      const drags = ([[0, -99, .01], [Math.PI / 2, 99, .01], [Math.PI, -99, 99], [-Math.PI / 2, -99, 99]] as const).map(([orbit, lift, nearer]) => () => {
        photo.reset();
        photo.turn(orbit - photo.goal.orbit, lift);
        photo.dolly(nearer);
      });
      for (const frame of [...drags, ...presets.map((preset) => () => photo.take(preset, rig.open))]) {
        frame();
        photo.glide(FRAME, true);
        step(false);
        const { orbit } = photo.goal, { pose } = sim, radius = Math.max(photo.goal.radius, sim.player.tune.length / 2 + 1.7), at = track.wrap(pose.s - Math.cos(orbit) * radius);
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
