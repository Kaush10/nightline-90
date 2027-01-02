import { type Mesh, NoToneMapping, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer, type IUniform } from 'three';
import { ACCENTS, GLOWS, type Style } from '../career/shop';
import { carOf, fitted, type Stages } from '../sim/cars';
import { Po, Sim, type SimEvent } from '../sim/sim';
import { St } from '../sim/storm';
import { DECK, tunnelAt, upperDeck } from '../world/fork';
import { FORK, TUNNEL } from '../world/corridor';
import { Track } from '../world/track';
import { loadModels } from './load';
import { setAtmosphere } from './atmosphere';
import { Backdrop } from './backdrop';
import { CameraRig } from './cameraRig';
import { Dash } from './dash';
import { CLOSE, Effects } from './effects';
import { LOOKS } from './garage';
import { Hero } from './hero';
import { LampField } from './lamps';
import { LightField, TUNNEL_RANGE } from './lightField';
import { Movers } from './movers';
import { Pipeline } from './pipeline';
import { AutoQuality, displayInterval, largeOutput, LEVELS } from './quality';
import { type RoadSurface, showRoad } from './roadMesh';
import { Rush } from './rush';
import { BACK, MAX_RANGE, Scenery } from './scenery';
import { addMover, materialUniforms, mover, packFrame, plainMesh, resetMovers, resetSpill, routeDefines, shader, shared } from './shaders';
import { Sc, ShowCar } from './showCar';
import { signAtlas } from './signAtlas';
import { View } from './stream';
import { SkywayTraffic } from './skywayTraffic';
import { TrapLights } from './traps';
import { Vehicles } from './vehicles';
import { Works } from './works';
import { breakers, Decals, lake, Rain, Spray, SURF } from './weather';

const EXPOSURE = 1.38;
/** Scenery buffers refill each time the player has moved this far. */
const WINDOW_STEP = 24;

/** Everything drawn. Built once from the corridor and the asset kits, then told the simulation's state each frame. */
export class Stage {
  readonly camera = new PerspectiveCamera(60, 1, 0.12, 9200);
  readonly rush = new Rush();
  readonly rig: CameraRig;
  readonly hero: Hero;
  /** What is being done to it in the garage. */
  readonly showCar = new ShowCar();
  readonly movers: Movers;
  readonly pipeline: Pipeline;
  readonly effects: Effects;
  /** Fixed quality level, or null to let the scaler choose. */
  manual: number | null = null;
  native4K = false;
  /** What the player's car is wearing. */
  style: Style = { car: 'gt90', paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta' };
  metric = false;
  readonly field: LampField;
  private readonly world = new Scene();
  private readonly cabin = new Scene();
  private readonly scenery: Scenery;
  private readonly vehicles: Vehicles;
  private readonly lights: LightField;
  private readonly road: RoadSurface;
  private readonly backdrop: Backdrop;
  private readonly surf: Mesh;
  private readonly water = lake();
  private readonly rain: Rain;
  private readonly skyways: SkywayTraffic;
  private readonly ramp: Mesh;
  private readonly upper: Mesh;
  private readonly spray = new Spray();
  private readonly decals = new Decals();
  private readonly works: Works;
  private readonly traps: TrapLights;
  /** The wave standing over the lake wall: where along it, and how high. */
  private readonly surge = new Vector2();
  private readonly dash: Dash;
  private readonly tables: (IUniform & { needsUpdate?: boolean })[];
  private readonly view = new View();
  /** The middle of the window of road that is loaded, and which way along it most of that lies. */
  private windowS: number | null = null;
  private windowUpper = false;
  private readonly drift = new Vector2();
  private partial = 0;
  private facing: 1 | -1 = 1;
  /** The world on screen: the live one, or a replay's copy of it. */
  shown: Sim;
  private width = 0;
  private height = 0;
  private capturing = false;

  static async create(canvas: HTMLCanvasElement, startLevel: number, signal: AbortSignal): Promise<Stage> {
    const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    signal.addEventListener('abort', () => renderer.dispose(), { once: true });
    const small = renderer.capabilities.maxTextureSize < 8192 || matchMedia('(pointer: coarse)').matches;
    const [kits, signs, interval] = await Promise.all([
      loadModels(signal),
      signAtlas(small ? 256 : 512, Math.min(8, renderer.capabilities.getMaxAnisotropy())),
      displayInterval(),
    ]);
    signal.throwIfAborted();
    const track = new Track(kits.track);
    return new Stage(renderer, track, new Sim(track), kits, signs, new AutoQuality(startLevel, interval), signal);
  }

  private constructor(
    readonly renderer: WebGLRenderer, private readonly track: Track, readonly sim: Sim,
    kits: Awaited<ReturnType<typeof loadModels>>,
    signs: Awaited<ReturnType<typeof signAtlas>>, readonly quality: AutoQuality, readonly signal: AbortSignal,
  ) {
    this.shown = sim;
    renderer.toneMapping = NoToneMapping;
    renderer.info.autoReset = false;
    renderer.setPixelRatio(1);
    this.dash = new Dash(track);
    this.pipeline = new Pipeline(renderer);
    const uniforms: Record<string, IUniform> = {
      uSigns: { value: signs.texture }, uSignRects: { value: signs.rects }, ...this.dash.uniforms,
    };
    this.tables = [materialUniforms.uMatColor, materialUniforms.uMatEmit, materialUniforms.uMatFx, uniforms.uSignRects!];
    const field = this.field = new LampField(track, kits.scene.street);
    this.road = kits.road;
    this.scenery = new Scenery(track, kits.scene, kits.models, uniforms);
    this.lights = new LightField(track, kits.scene, MAX_RANGE + BACK);
    this.vehicles = new Vehicles(kits.models, kits.cars, field, uniforms);
    this.hero = new Hero(kits.cars, track, field, uniforms);
    this.movers = new Movers(track, kits.models, this.scenery.material);
    this.backdrop = new Backdrop(track, kits.skyline);
    this.rig = new CameraRig(track, this.camera, this.rush, (s, d) => field.crossing(s) > 0 || field.open(s, d) < 1);
    this.rain = new Rain(track);
    this.surf = breakers(track, this.surge);
    this.works = new Works(track);
    this.traps = new TrapLights(track);
    this.skyways = new SkywayTraffic(track);
    this.effects = new Effects(track, this.hero, this.vehicles.rival, this.rush);
    this.lights.pillars.onAfterRender = () => {
      this.scenery.probe.drawPending(renderer);
      this.pipeline.beginWorld();
    };
    const pavement = { vert: 'road', defines: routeDefines, doubleSided: true, uniforms: { uStreaks: this.pipeline.roadLight, ...this.pipeline.reflections } };
    const ramp = shader({ ...pavement, onTop: true });
    this.ramp = plainMesh(kits.ramp, ramp, 21);
    this.upper = plainMesh(kits.upper, ramp, 21);
    this.world.matrixWorldAutoUpdate = this.cabin.matrixWorldAutoUpdate = false;
    this.world.add(this.cabin, this.lights.pillars,
      plainMesh(this.road.geometry, shader(pavement), 20), this.ramp, this.upper, this.backdrop.skyline, this.backdrop.sky,
      ...this.scenery.meshes, ...this.vehicles.meshes, ...this.movers.meshes, ...this.hero.exterior, ...this.hero.ghost,
      this.decals.shadows, this.decals.pools, this.lights.halos, this.spray.mesh, ...this.effects.meshes, this.rain.mesh, this.surf, this.water,
    );
    this.cabin.add(...this.hero.interior);
    // All draw priorities are fixed, including the two glazing faces.
    // Three still separates opaque and blended lists. Sort the source once.
    this.world.children.sort((a, b) => a.renderOrder - b.renderOrder);
    renderer.sortObjects = false;
  }

  /** Put the player in a car, dressed and tuned, at speed and in place. */
  wear(style: Style, stages: Stages): void {
    const { car, paint, wheels, glow, accent } = style;
    this.style = { car, paint, wheels, glow, accent };
    this.hero.wear(style);
    this.sim.player.tune = fitted(carOf(style.car).tune, stages);
    this.effects.setGlow(GLOWS[style.glow].color, style.glow === 'spectrum');
  }

  get level() {
    return LEVELS[this.manual ?? this.quality.level]!;
  }

  /** Match the drawing buffer to the element, within the current level's pixel budget. */
  resize(cssWidth: number, cssHeight: number, density: number, exporting = false): void {
    const wanted = cssWidth * cssHeight * density * density, k = Math.min(1, Math.sqrt((this.level.pixels * 1e6) / wanted)) * density;
    const width = Math.max(2, Math.round(cssWidth * k)), height = Math.max(2, Math.round(cssHeight * k));
    if (!exporting) this.rig.panel = cssHeight <= 560 ? Math.min(350 / cssWidth, .45) : 0;
    this.setBuffer(width, height, exporting);
  }

  private setBuffer(width: number, height: number, exporting: boolean): void {
    const scale = !exporting && !this.native4K && largeOutput(width, height) ? 2 : 1;
    // Four samples per pixel for a 1080p scene and two for 1440p. Finer pixels can do without.
    const area = width * height / (scale * scale), most = area < 2.2e6 ? 4 : area < 3.8e6 ? 2 : 0;
    this.pipeline.resize(Math.round(width / scale), Math.round(height / scale), exporting ? 4 : Math.min(this.level.samples, most));
    shared.uFrame.value[31] = 1 / this.pipeline.width;
    shared.uFrame.value[35] = 1 / this.pipeline.height;
    shared.uFrame.value[39] = scale;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Snapshot the drawing buffer before restoring the viewport and scaler. The picture has the shape of the screen it was framed on. */
  capture(receive: (blob: Blob | null, width: number, height: number) => void): void {
    if (this.capturing || this.signal.aborted) return;
    const { width, height, manual } = this;
    try {
      this.manual = 0;
      this.resize(width, height, 3840 / Math.max(width, height), true);
      // The first pass at this shape fills the road's mirror. The second is the photograph.
      for (let pass = 0; pass < 2; pass++) {
        this.update(0);
        this.render();
      }
      const { width: wide, height: high } = this;
      this.renderer.domElement.toBlob((blob) => {
        this.capturing = false;
        if (!this.signal.aborted) receive(blob, wide, high);
      }, 'image/png');
      this.capturing = true;
    } catch {
      receive(null, width, height);
    } finally {
      this.manual = manual;
      // These dimensions already include the pixel budget and rounding.
      this.setBuffer(width, height, false);
      this.update(0);
      this.render();
    }
  }

  /** Put a knocked barrel back, or take one away. */
  knock(hazard: number | null): void {
    this.scenery.knock(hazard, this.windowS ?? this.shown.pose.s);
    this.works.knock(hazard);
  }

  /** Draw what an event throws up, knocks over or does to the car. */
  picture(e: SimEvent): void {
    const { shown: sim, effects, hero } = this, { body } = hero;
    switch (e.kind) {
      case 'near-miss':
        return effects.gust(sim, body, e.side, CLOSE[e.grade]);
      case 'needle':
        effects.gust(sim, body, -1, 1);
        return effects.gust(sim, body, 1, 1);
      case 'bump':
        return effects.impact(sim, body, e.side, e.along, e.force);
      case 'barrel':
        this.knock(e.index);
        return effects.impact(sim, body, 0, 2.2, .1);
      case 'wreck':
        effects.shatter(sim, body, e.side, e.along);
        return hero.crumple(e.side, e.along);
      case 'crunch':
        effects.impact(sim, body, e.side, e.along, e.force);
        return effects.break(sim, body, e.side, e.along, Math.round(18 * e.force), e.force);
      case 'flash':
        return hero.flash();
      case 'wave':
        return effects.wave(sim);
      case 'trap':
        return this.traps.trip(e.district, sim.time);
      case 'beaten':
        return this.rush.startle(1);
      case 'thunder': case 'pass': case 'slipstream': case 'tier': case 'flyover': case 'route': case 'overtake': case 'challenge': case 'duel': case 'lost': case 'clear-lane':
        return;
    }
    const _exhaustive: never = e;
    return _exhaustive;
  }

  cutLights(): void {
    this.partial = 0;
    this.hero.sweep.cut();
    this.vehicles.rival.sweep.cut();
  }

  /** A fresh start or a seek rebuilds the same picture from scratch. */
  resetPicture(): void {
    this.knock(null);
    if (this.shown === this.sim) this.traps.reset();
    this.effects.clear();
    this.hero.mend();
    this.cutLights();
    this.drift.set(0, 0);
    this.pipeline.shock.value = this.pipeline.impact.value.z = 0;
  }

  /** Advance the cars and the rain they drive through, even when winding the replay forward unseen. */
  placeCars(dt: number, partial = 0): void {
    const { shown: sim, hero, rig } = this;
    hero.place(sim, dt, rig.calm, this.showCar.beams, this.rush.surge);
    // Sample fractional frames from the last whole one, however many times the display refreshes.
    const elapsed = this.partial + dt;
    this.partial = partial;
    hero.light(sim.pose.v, elapsed, rig.calm, !partial);
    this.vehicles.rival.light(sim, elapsed, rig.calm, !partial);
    const { right } = hero.body, wind = sim.storm.wind, gust = shared.uGust.value;
    gust.x = right.x * wind;
    gust.y = right.z * wind;
    gust.z = this.drift.x + gust.x * elapsed;
    gust.w = this.drift.y + gust.y * elapsed;
    if (!partial) this.drift.set(gust.z, gust.w);
  }

  /** Bring the picture up to date with the simulation. `dt` is game time, and `gap` the time on the clock when the two part company. */
  update(dt: number, gap = dt): void {
    const { shown: sim, track, hero, showCar, rig, rush, camera } = this, pf = sim.pose.f, sf = sim.storm.f, frame = shared.uFrame.value;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, poseV = pf[Po.V]!, simTime = sim.f[2]!;
    showCar.step(dt, sim.player, LOOKS[this.style.car].red, rig.calm);
    if (sim === this.sim || !dt) rush.step(sim, dt, rig.calm);
    shared.uStrip.value.fromArray(ACCENTS[this.style.accent].glow).multiplyScalar(1 + 1.5 * rush.thrill + 1.1 * rush.surge);
    if (sim === this.sim || !dt) this.placeCars(dt, this.partial);
    rig.update(sim, hero, gap);
    hero.pose(sim, camera.position, rig.seated && !sim.wrecked);
    hero.trace(sim, camera.position);

    // The surroundings are those of the car, or of the lens when it is watching from the roadside.
    const { trackside, photo } = rig, at = trackside ? rig.post : poseS;
    const facing = trackside ? rig.facing : photo.active ? photo.facing : 1;
    const upper = upperDeck(at, poseD);
    this.backdrop.update(camera, shared.uGlowDir.value, at, upper, photo.active ? photo.tilt : 0);
    this.view.set(camera);
    this.backdrop.cull(this.view);
    const moved = this.windowS === null || upper !== this.windowUpper || facing !== this.facing || Math.abs(track.delta(this.windowS, at)) >= WINDOW_STEP;
    if (moved) {
      this.windowS = at;
      this.windowUpper = upper;
      this.facing = facing;
      const on = facing > 0, inside = tunnelAt(at, poseD) > 0;
      // The roof hides every lamp beyond the tunnel, and streaks on the road would show through it.
      const lit = inside ? Math.min(MAX_RANGE, (on ? TUNNEL.to - at : at - TUNNEL.from) + 220) : MAX_RANGE;
      const paved = inside && (on ? TUNNEL.to - at : at - TUNNEL.from) > 440 ? TUNNEL_RANGE : 1450;
      const before = on ? 1900 : 140, after = on ? 140 : 1900;
      this.lights.setWindow(at - (on ? BACK : lit), at + (on ? lit : BACK), at, upper);
      this.upper.visible = at > DECK.from - before && at < DECK.to + after && (upper || at < TUNNEL.from + 60 || at > TUNNEL.to - 60);
      this.ramp.visible = at > FORK.from - before && at < FORK.to + after;
      const first = Math.max(0, Math.floor((at - (on ? BACK : 800) - SURF.start) / SURF.step));
      const last = Math.min((SURF.end - SURF.start) / SURF.step, Math.ceil((at + (on ? 800 : BACK) - SURF.start) / SURF.step));
      this.surf.visible = last > first;
      this.water.visible = at > SURF.start - 560 && at < 36800;
      this.surf.geometry.setDrawRange(first * 6, Math.max(0, last - first) * 6);
      showRoad(this.road, track, at - (on ? BACK : paved), at + (on ? paved : BACK));
    }

    if (moved || this.scenery.moved(this.view)) this.scenery.setWindow(at, this.view, facing);
    const { data } = this.lights;
    let slot = this.lights.start;
    resetSpill(hero.body.position);
    resetMovers();
    const { last } = this.pipeline;
    last.drive(dt, hero.body.position);
    if (!rig.seated || sim.wrecked) {
      const { position, fwd } = hero.body, { length, width } = sim.player.tune;
      mover[0] = position.x - camera.position.x; mover[1] = position.z - camera.position.z; mover[2] = fwd.x; mover[3] = fwd.z;
      mover[4] = length; mover[5] = width; mover[6] = 1.6;
      mover[7] = last.velocity.x; mover[8] = last.velocity.z;
      addMover();
    }
    this.decals.begin();
    this.spray.begin();
    const forward = !rig.photo.active && rig.settled;
    // Traffic is free to cross in front of a roadside lens. From anywhere else it is left out when it hides the car.
    slot = this.vehicles.update(sim, data, slot, this.decals, this.spray, this.level.reach, this.view,
      forward || trackside ? camera.position : hero.body.position, forward && !trackside, at, facing);
    slot = this.movers.update(poseS, poseV, camera.position, dt, data, slot, forward && !trackside);
    slot = this.skyways.write(poseS, simTime, camera.position, data, slot);
    slot = this.works.write(at, facing, simTime, data, slot);
    slot = this.traps.write(at, simTime, rig.calm, data, slot);
    if (!rig.rigid) slot = hero.writeLights(data, slot, sim, showCar.f[Sc.Rev]!, rush);
    const { position: p, fwd, right } = hero.body;
    if (poseV > 14 && !rig.rigid) this.spray.player(hero, poseV, 1.25 * (1 - .93 * tunnelAt(poseS, poseD)));
    this.decals.end(hero, sim.player.tune);
    this.spray.end();
    this.lights.end(slot);
    this.effects.update(sim, hero.body, dt, rig.driving && !photo.active);

    this.surge.set(sf[St.Wave]! - SURF.start, sim.storm.crest);
    // In calm motion a strike is one low swell of light, with no flicker in it.
    const g = sf[rig.calm ? St.Glow : St.Flash]!;
    const clampedG = g < .002 ? 0 : g;
    frame[19] = clampedG;
    frame[75] = sf[St.Power]! < 1 ? 0 : 1;
    if (clampedG) shared.uCell.value.copy(fwd).addScaledVector(right, sf[St.Bearing]!).setY(.18).normalize();
    const { postData, impact, shock } = this.pipeline, still = trackside || photo.active;
    frame[23] = photo.active ? photo.rainTime : simTime % 3600;
    // A long lens looks along the wet road and sees little but its shine. Stop down for that.
    postData[5] = EXPOSURE * (photo.active ? 2 ** photo.ev : trackside ? .65 : 1)
      * (1 + (rig.calm ? .1 : .4) * this.traps.pop(simTime));
    postData[0] = impact.value.x;
    postData[1] = impact.value.y;
    postData[2] = still ? 0 : impact.value.z;
    postData[3] = still ? 0 : rush.haste + (rig.calm ? 0 : .5 * rush.thrill ** 2);
    postData[4] = still ? 0 : shock.value;
    postData[8] = rush.surge;
    const storm = sf[St.Intensity]!;
    this.rain.setDensity(this.level.rain * storm * (photo.active ? photo.rain : 1));
    this.rain.shelter(at, camera.position, upper);
    setAtmosphere(track, at, storm, upper);
    frame[3] = simTime % 3600;
    shared.uCam.value.copy(camera.position);
    const lift = this.up.copy(camera.position).sub(p).dot(hero.body.up);
    if (trackside) shared.uCamFoot.value.copy(rig.foot);
    else shared.uCamFoot.value.copy(camera.position).addScaledVector(hero.body.up, -lift);
    // Rain falls straight past a lens that is standing still.
    shared.uVelocity.value.copy(fwd).multiplyScalar(trackside ? 0 : poseV);
    frame[7] = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this.pipeline.height;
    if (rig.seated) this.dash.update(sim, showCar, this.style.car, ACCENTS[this.style.accent].css, this.metric);
  }
  private readonly up = new Vector3();

  render(): void {
    const { rig, hero, shown: sim } = this, pf = sim.pose.f;
    this.renderer.info.reset();
    const { position, up, fwd } = hero.body;
    packFrame();
    hero.pack();
    this.scenery.probe.capture(this.renderer, pf[Po.S]!, this.up.copy(position).addScaledVector(up, 1.15), fwd, pf[Po.V]!);
    const inside = rig.seated && !sim.wrecked;
    this.cabin.visible = inside;
    const exterior = hero.exterior;
    for (let i = 0; i < exterior.length; i++) exterior[i]!.visible = !inside;
    this.pipeline.render(this.world, this.camera, inside, hero, this.backdrop.unproject.value);
  }

  /** Draw one instance of everything in every pipeline state, so no shader compiles mid-run. */
  warm(): void {
    const { rig, sim } = this;
    // Each linked program keeps its tables until the context is replaced.
    for (const table of this.tables) table.needsUpdate = true;
    this.update(0);
    const hidden: Mesh[] = [];
    this.world.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh && o !== this.hero.ghost.at(-1)) return;
      if (!mesh.visible) hidden.push(mesh);
      mesh.visible = true;
      const geometry = mesh.geometry as { instanceCount?: number };
      if (geometry.instanceCount === 0) geometry.instanceCount = 1;
    });
    const { mode } = rig;
    this.render();
    rig.mode = 'cockpit';
    rig.cut(sim, 'drive');
    // The lens reaches the driver's seat in the update.
    this.update(0);
    this.render();
    rig.mode = mode;
    rig.cut(sim, 'hub');
    for (const table of this.tables) table.needsUpdate = false;
    for (const mesh of hidden) mesh.visible = false;
    // Give every linked program's attribute table the same fast-mode shape so
    // Three's binding loop stays monomorphic without dictionary-mode for..in churn.
    const absent = { type: 0, location: -1, locationSize: 1 };
    const names = new Set<string>();
    for (const program of this.renderer.info.programs!) {
      for (const name in program.getAttributes() as Record<string, typeof absent>) names.add(name);
    }
    const keys = [...names];
    for (const program of this.renderer.info.programs!) {
      const source = program.getAttributes() as Record<string, typeof absent>;
      // Object.fromEntries preserves fast-mode properties (shared hidden class + EnumCache),
      // whereas looped keyed writes transition to dictionary mode and allocate on every for..in.
      const table = Object.fromEntries(keys.map((key) => [key, source[key] ?? absent]));
      program.getAttributes = () => table;
    }
    this.windowS = null;
  }
}
