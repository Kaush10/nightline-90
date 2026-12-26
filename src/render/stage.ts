import { type Mesh, NoToneMapping, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type IUniform } from 'three';
import { ACCENTS, GLOWS, type Style } from '../career/shop';
import { carOf, fitted, type Stages } from '../sim/cars';
import { Sim } from '../sim/sim';
import { DECK, tunnelAt, upperDeck } from '../world/fork';
import { FORK, TUNNEL } from '../world/corridor';
import { Track } from '../world/track';
import { loadModels } from './load';
import { setAtmosphere } from './atmosphere';
import { Backdrop } from './backdrop';
import { CameraRig } from './cameraRig';
import { Dash } from './dash';
import { Effects } from './effects';
import { Hero } from './hero';
import { LampField } from './lamps';
import { LightField } from './lightField';
import { Movers } from './movers';
import { Pipeline } from './pipeline';
import { AutoQuality, displayInterval, largeOutput, LEVELS } from './quality';
import { showRoad } from './roadMesh';
import { BACK, MAX_RANGE, Scenery } from './scenery';
import { materialUniforms, packFrame, plainMesh, routeDefines, shader, shared } from './shaders';
import { signAtlas } from './signAtlas';
import { View } from './stream';
import { SkywayTraffic } from './skywayTraffic';
import { Vehicles } from './vehicles';
import { breakers, Decals, lake, Rain, Spray, SURF } from './weather';

const EXPOSURE = 1.38;
/** Scenery buffers refill each time the player has moved this far. */
const WINDOW_STEP = 24;

/** Everything drawn. Built once from the corridor and the asset kits, then told the simulation's state each frame. */
export class Stage {
  readonly camera = new PerspectiveCamera(60, 1, 0.12, 9200);
  readonly rig: CameraRig;
  readonly hero: Hero;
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
  private readonly road: Mesh['geometry'];
  private readonly backdrop: Backdrop;
  private readonly surf: Mesh;
  private readonly water = lake();
  private readonly rain: Rain;
  private readonly skyways: SkywayTraffic;
  private readonly ramp: Mesh;
  private readonly upper: Mesh;
  private readonly spray = new Spray();
  private readonly decals = new Decals();
  private readonly dash: Dash;
  private readonly tables: (IUniform & { needsUpdate?: boolean })[];
  private readonly view = new View();
  private windowS: number | null = null;
  private width = 0;
  private height = 0;

  static async create(canvas: HTMLCanvasElement, startLevel: number): Promise<Stage> {
    const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    const small = renderer.capabilities.maxTextureSize < 8192 || matchMedia('(pointer: coarse)').matches;
    const [kits, signs, interval] = await Promise.all([
      loadModels(),
      signAtlas(small ? 256 : 512, Math.min(8, renderer.capabilities.getMaxAnisotropy())),
      displayInterval(),
    ]);
    const track = new Track(kits.track);
    return new Stage(renderer, track, new Sim(track), kits, signs, new AutoQuality(startLevel, interval));
  }

  private constructor(
    readonly renderer: WebGLRenderer, private readonly track: Track, readonly sim: Sim,
    kits: Awaited<ReturnType<typeof loadModels>>,
    signs: Awaited<ReturnType<typeof signAtlas>>, readonly quality: AutoQuality,
  ) {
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
    this.lights = new LightField(this.scenery.lights, MAX_RANGE + BACK);
    this.vehicles = new Vehicles(kits.models, field, uniforms);
    this.hero = new Hero(kits.cars, track, field, uniforms);
    this.movers = new Movers(track, kits.models, this.scenery.material);
    this.backdrop = new Backdrop(track, kits.skyline);
    this.rig = new CameraRig(track, this.camera);
    this.rain = new Rain(track);
    this.surf = breakers(track);
    this.skyways = new SkywayTraffic(track);
    this.effects = new Effects(track, this.hero);
    this.pipeline.reflections.add(this.lights.pillars);
    const pavement = { vert: 'road', defines: routeDefines, doubleSided: true, uniforms: { uStreaks: this.pipeline.roadLight, uMirror: this.pipeline.roadMirror, uHistory: this.pipeline.history } };
    const ramp = shader({ ...pavement, onTop: true });
    this.ramp = plainMesh(kits.ramp, ramp, 21);
    this.upper = plainMesh(kits.upper, ramp, 21);
    this.world.matrixWorldAutoUpdate = this.cabin.matrixWorldAutoUpdate = false;
    this.world.add(this.cabin,
      plainMesh(this.road, shader(pavement), 20), this.ramp, this.upper, this.backdrop.skyline, this.backdrop.sky,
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
    this.rig.panel = cssHeight <= 560 ? Math.min(350 / cssWidth, .45) : 0;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Snapshot the drawing buffer before restoring the viewport and scaler. */
  capture(receive: BlobCallback): void {
    const { width, height, manual } = this;
    try {
      this.manual = 0;
      // The first pass at this shape fills the road's mirror. The second is the photograph.
      for (let pass = 0; pass < 2; pass++) {
        this.resize(3840, 2160, 1, true);
        this.update(0);
        this.render();
      }
      this.renderer.domElement.toBlob(receive, 'image/png');
    } finally {
      this.manual = manual;
      this.resize(width, height, 1);
      this.update(0);
      this.render();
    }
  }

  /** Put a knocked barrel back, or take one away. */
  knock(hazard: number | null): void {
    this.scenery.knock(hazard, this.windowS ?? this.sim.pose.s);
  }

  /** Bring the picture up to date with the simulation. `dt` is game time, and `gap` the time on the clock when the two part company. */
  update(dt: number, gap = dt): void {
    const { sim, track, hero, rig, camera } = this, { pose } = sim;
    hero.place(sim, dt);
    rig.update(sim, hero, gap);
    hero.pose(sim, camera.position, rig.seated && !sim.wrecked);
    hero.trace(sim, camera.position);

    const upper = upperDeck(pose.s, pose.d);
    this.backdrop.update(camera, shared.uGlowDir.value, pose.s, upper);
    this.view.set(camera);
    const moved = this.windowS === null || Math.abs(track.delta(this.windowS, pose.s)) >= WINDOW_STEP;
    if (moved) {
      this.windowS = pose.s;
      // The roof hides every lamp beyond the tunnel, and streaks on the road would show through it.
      this.lights.setWindow(pose.s - BACK, tunnelAt(pose.s, pose.d) ? Math.min(pose.s + MAX_RANGE, TUNNEL.to + 220) : pose.s + MAX_RANGE);
      this.upper.visible = pose.s > DECK.from - 1900 && pose.s < DECK.to + 140 && (upper || pose.s < TUNNEL.from + 60 || pose.s > TUNNEL.to - 60);
      this.ramp.visible = pose.s > FORK.from - 1900 && pose.s < FORK.to + 140;
      const first = Math.max(0, Math.floor((pose.s - BACK - SURF.start) / SURF.step));
      const last = Math.min((SURF.end - SURF.start) / SURF.step, Math.ceil((pose.s + 800 - SURF.start) / SURF.step));
      this.surf.visible = last > first;
      this.water.visible = pose.s > SURF.start - 560 && pose.s < 36800;
      this.surf.geometry.setDrawRange(first * 6, Math.max(0, last - first) * 6);
      showRoad(this.road, track, pose.s - BACK, pose.s + (tunnelAt(pose.s, pose.d) && pose.s < TUNNEL.to - 440 ? 520 : 1450));
    }

    if (moved || this.scenery.moved(this.view)) this.scenery.setWindow(pose.s, this.view);
    const { data } = this.lights;
    let slot = this.lights.start;
    this.decals.begin();
    this.spray.begin();
    const forward = !rig.photo.active && rig.settled;
    slot = this.vehicles.update(sim, data, slot, this.decals, this.spray, this.level.reach, this.view,
      forward ? camera.position : hero.body.position, forward);
    slot = this.movers.update(pose.s, pose.v, camera.position, dt, data, slot, forward);
    slot = this.skyways.write(pose.s, sim.time, camera.position, data, slot);
    if (!rig.rigid) slot = hero.writeLights(data, slot, sim);
    const { position: p, fwd, right } = hero.body;
    if (pose.v > 14 && !rig.rigid) this.spray.player(hero, pose.v, .59 * (1 - .93 * tunnelAt(pose.s, pose.d)));
    this.decals.end(hero, sim.player.tune);
    this.spray.end();
    this.lights.end(slot);
    this.effects.update(sim, hero.body, dt, rig.driving);
    shared.uStrip.value.fromArray(ACCENTS[this.style.accent].glow).multiplyScalar(1 + 1.5 * this.effects.thrill);

    shared.uFlash.value = sim.storm.flash;
    const { wind, bearing } = sim.storm, gust = shared.uGust.value;
    gust.x = right.x * wind;
    gust.y = right.z * wind;
    gust.z += gust.x * dt;
    gust.w += gust.y * dt;
    if (sim.storm.flash) shared.uCell.value.copy(fwd).addScaledVector(right, bearing).setY(.18).normalize();
    const { photo } = rig;
    shared.uRainTime.value = photo.active ? photo.rainTime : sim.time % 3600;
    this.pipeline.exposure.value = EXPOSURE * (photo.active ? 2 ** photo.ev : 1);
    const storm = sim.storm.intensity;
    this.rain.setDensity(this.level.rain * storm);
    this.rain.shelter(pose.s, camera.position, upper);
    setAtmosphere(track, pose.s, storm, upper);
    shared.uTime.value = sim.time % 3600;
    shared.uCam.value.copy(camera.position);
    const lift = this.up.copy(camera.position).sub(p).dot(hero.body.up);
    shared.uCamFoot.value.copy(camera.position).addScaledVector(hero.body.up, -lift);
    shared.uVelocity.value.copy(fwd).multiplyScalar(pose.v);
    shared.uPixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this.pipeline.height;
    if (rig.seated) this.dash.update(sim, this.style.car, ACCENTS[this.style.accent].css, this.metric);
  }
  private readonly up = new Vector3();

  render(): void {
    const { rig, hero, sim } = this;
    this.renderer.info.reset();
    const { position, up, fwd } = hero.body;
    packFrame();
    hero.pack();
    this.scenery.probe.capture(this.renderer, sim.pose.s, this.up.copy(position).addScaledVector(up, 1.15), fwd, sim.pose.v);
    const inside = rig.seated && !sim.wrecked;
    this.cabin.visible = inside;
    for (const mesh of hero.exterior) mesh.visible = !inside;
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
