import { type Mesh, NoToneMapping, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type IUniform } from 'three';
import { type CarId, carOf, CARS } from '../sim/cars';
import type { Sim } from '../sim/sim';
import { buildLayout } from '../world/layout';
import { DECK, tunnelAt, upperDeck } from '../world/fork';
import { FORK, TUNNEL } from '../world/corridor';
import type { Track } from '../world/track';
import { loadKit } from './assets';
import { setAtmosphere } from './atmosphere';
import { Backdrop } from './backdrop';
import { CameraRig } from './cameraRig';
import { cityKit } from './cityKit';
import { Dash } from './dash';
import { fleetKit } from './fleetKit';
import { LOOKS } from './garage';
import { Hero } from './hero';
import { LampField } from './lamps';
import { LightField } from './lightField';
import { Movers } from './movers';
import { Pipeline } from './pipeline';
import { AutoQuality, displayInterval, largeOutput, LEVELS } from './quality';
import { RoadMesh } from './roadMesh';
import { BACK, MAX_RANGE, Scenery } from './scenery';
import { materialUniforms, packFrame, plainMesh, routeDefines, shader, shared } from './shaders';
import { shoreKit } from './shoreKit';
import { signAtlas } from './signAtlas';
import { View } from './stream';
import { SkywayTraffic } from './skywayTraffic';
import { Vehicles } from './vehicles';
import { breakers, Decals, lake, Rain, Sparks, Spray, SURF } from './weather';

const EXPOSURE = 1.38;
/** Scenery buffers refill each time the player has moved this far. */
const WINDOW_STEP = 24;

export const ACCENTS = {
  magenta: { css: '#ff3d9a', glow: [5.4, 0.34, 2.5] },
  cyan: { css: '#3de0ff', glow: [0.28, 3.9, 5.0] },
  amber: { css: '#ffb03d', glow: [5.2, 2.2, 0.24] },
  ice: { css: '#dbe9ff', glow: [2.9, 3.3, 4.2] },
} as const;
export type Accent = keyof typeof ACCENTS;

export const PAINTS = {
  graphite: { css: '#3a3f46', color: [0.034, 0.039, 0.048] },
  lake: { css: '#1d4d7a', color: [0.018, 0.075, 0.17] },
  ember: { css: '#a3201c', color: [0.36, 0.020, 0.016] },
  pearl: { css: '#d9dde0', color: [0.66, 0.68, 0.70] },
} as const;
export type Paint = keyof typeof PAINTS;

/** Everything drawn. Built once from the corridor and the asset kits, then told the simulation's state each frame. */
export class Stage {
  readonly camera = new PerspectiveCamera(60, 1, 0.12, 9200);
  readonly rig: CameraRig;
  readonly hero: Hero;
  readonly movers: Movers;
  readonly pipeline: Pipeline;
  readonly sparks = new Sparks();
  /** Fixed quality level, or null to let the scaler choose. */
  manual: number | null = null;
  native4K = false;
  accent: Accent = 'magenta';
  car: CarId = 'gt90';
  metric = false;
  readonly field: LampField;
  private readonly world = new Scene();
  private readonly cabin = new Scene();
  private readonly scenery: Scenery;
  private readonly vehicles: Vehicles;
  private readonly lights: LightField;
  private readonly road: RoadMesh;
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

  static async create(canvas: HTMLCanvasElement, track: Track, sim: Sim, startLevel: number): Promise<Stage> {
    const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    const base = `${import.meta.env.BASE_URL}models/`;
    const small = renderer.capabilities.maxTextureSize < 8192 || matchMedia('(pointer: coarse)').matches;
    const [player, traffic, highway, architecture, signs, interval] = await Promise.all([
      loadKit(`${base}player.glb`), loadKit(`${base}traffic.glb`), loadKit(`${base}highway.glb`), loadKit(`${base}architecture.glb`),
      signAtlas(small ? 256 : 512, Math.min(8, renderer.capabilities.getMaxAnisotropy())),
      displayInterval(),
    ]);
    return new Stage(renderer, track, sim, { player, traffic, highway, architecture }, signs, new AutoQuality(startLevel, interval));
  }

  private constructor(
    readonly renderer: WebGLRenderer, private readonly track: Track, private readonly sim: Sim,
    kits: Record<'player' | 'traffic' | 'highway' | 'architecture', Awaited<ReturnType<typeof loadKit>>>,
    signs: Awaited<ReturnType<typeof signAtlas>>, readonly quality: AutoQuality,
  ) {
    renderer.toneMapping = NoToneMapping;
    renderer.info.autoReset = false;
    renderer.setPixelRatio(1);
    this.pipeline = new Pipeline(renderer);
    this.dash = new Dash(track);
    const uniforms: Record<string, IUniform> = {
      uSigns: { value: signs.texture }, uSignRects: { value: signs.rects }, uCluster: { value: this.dash.texture }, ...this.dash.uniforms, uStrip: this.strip,
    };
    this.tables = [materialUniforms.uMatColor, materialUniforms.uMatEmit, materialUniforms.uMatFx, uniforms.uSignRects!];
    const layout = buildLayout(track, sim.lanes);
    const field = this.field = new LampField(track, layout);
    this.road = new RoadMesh(track, field);
    this.scenery = new Scenery(track, layout, new Map([...cityKit(), ...shoreKit(), ...kits.highway, ...kits.architecture]), field, uniforms);
    this.lights = new LightField(this.scenery.lights, MAX_RANGE + BACK);
    this.vehicles = new Vehicles(new Map([...fleetKit(), ...kits.traffic]), field, uniforms);
    this.hero = new Hero(kits.player, track, field, uniforms);
    this.movers = new Movers(track, kits.highway, kits.architecture, this.scenery.material);
    this.backdrop = new Backdrop(track);
    this.rig = new CameraRig(track, this.camera);
    this.rain = new Rain(track);
    this.surf = breakers(track);
    this.skyways = new SkywayTraffic(track);
    this.pipeline.reflections.add(this.lights.pillars);
    const pavement = { vert: 'road', defines: routeDefines, doubleSided: true, uniforms: { uStreaks: this.pipeline.roadLight, uMirror: this.pipeline.roadMirror } };
    const ramp = shader({ ...pavement, onTop: true });
    this.ramp = plainMesh(this.road.ramp, ramp, 21);
    this.upper = plainMesh(this.road.upper, ramp, 21);
    this.world.matrixWorldAutoUpdate = this.cabin.matrixWorldAutoUpdate = false;
    this.world.add(this.cabin,
      plainMesh(this.road.geometry, shader(pavement), 20), this.ramp, this.upper, this.backdrop.skyline, this.backdrop.sky,
      ...this.scenery.meshes, ...this.vehicles.meshes, ...this.movers.meshes, ...this.hero.exterior, ...this.hero.ghost,
      this.decals.shadows, this.decals.pools, this.lights.halos, this.spray.mesh, this.sparks.mesh, this.rain.mesh, this.surf, this.water,
    );
    this.cabin.add(...this.hero.interior);
    // All draw priorities are fixed, including the two glazing faces.
    // Three still separates opaque and blended lists. Sort the source once.
    this.world.children.sort((a, b) => a.renderOrder - b.renderOrder);
    renderer.sortObjects = false;
  }
  private readonly strip = { value: new Vector3() };

  /** Put the player in another car, at speed and in place. */
  setCar(id: CarId): void {
    this.car = id;
    this.hero.wear(id);
    this.sim.player.tune = carOf(id).tune;
  }

  setPaint(paint: Paint): void {
    const [r, g, b] = PAINTS[paint].color;
    this.hero.paint.set(r, g, b, 0.3);
  }

  setAccent(accent: Accent): void {
    this.accent = accent;
    const [r, g, b] = ACCENTS[accent].glow;
    this.strip.value.set(r, g, b);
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
        this.update(0, false);
        this.render();
      }
      this.renderer.domElement.toBlob(receive, 'image/png');
    } finally {
      this.manual = manual;
      this.resize(width, height, 1);
      this.update(0, false);
      this.render();
    }
  }

  /** Put a knocked barrel back, or take one away. */
  knock(hazard: number | null): void {
    this.scenery.knock(hazard, this.windowS ?? this.sim.pose.s);
  }

  /** Bring the picture up to date with the simulation. `dt` is game time and `sweeping` runs the title handover. */
  update(dt: number, sweeping: boolean): void {
    const { sim, track, hero, rig, camera } = this, { pose } = sim;
    hero.place(sim, dt);
    rig.update(sim, hero, dt, sweeping);
    hero.pose(sim, camera.position);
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
      this.road.show(pose.s - BACK, pose.s + (tunnelAt(pose.s, pose.d) && pose.s < TUNNEL.to - 440 ? 520 : 1450));
    }

    if (moved || this.scenery.moved(this.view)) this.scenery.setWindow(pose.s, this.view);
    const { data } = this.lights;
    let slot = this.lights.start;
    this.decals.begin();
    this.spray.begin();
    const forward = !sim.wrecked && !rig.photo.active && rig.handover === 1;
    slot = this.vehicles.update(sim, data, slot, this.decals, this.spray, this.level.reach, this.view,
      sim.wrecked || rig.photo.active ? hero.body.position : camera.position, forward);
    slot = this.movers.update(pose.s, pose.v, camera.position, dt, data, slot, forward);
    slot = this.skyways.write(pose.s, sim.time, camera.position, data, slot);
    if (!rig.rigid) slot = hero.writeLights(data, slot, sim);
    const { position: p, fwd, right } = hero.body;
    if (pose.v > 14 && !rig.rigid) this.spray.player(hero, this.car, pose.v, .59 * (1 - .93 * tunnelAt(pose.s, pose.d)));
    this.decals.end(hero, this.car);
    this.spray.end();
    this.lights.end(slot);
    this.sparks.step(dt, p.y + 0.02);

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
    if (rig.seated) this.dash.update(sim, LOOKS[this.car], ACCENTS[this.accent].css, this.metric);
  }
  private readonly up = new Vector3();

  render(): void {
    const { rig, hero, sim } = this;
    this.renderer.info.reset();
    const { position, up, fwd } = hero.body;
    packFrame();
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
    this.update(0, false);
    const hidden: Mesh[] = [];
    this.world.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh && o !== this.hero.ghost.at(-1)) return;
      if (!mesh.visible) hidden.push(mesh);
      mesh.visible = true;
      const geometry = mesh.geometry as { instanceCount?: number };
      if (geometry.instanceCount === 0) geometry.instanceCount = 1;
    });
    const { mode, handover } = rig, { car } = this;
    for (const { id } of CARS) {
      this.hero.wear(id);
      this.render();
    }
    this.hero.wear(car);
    rig.mode = 'cockpit';
    rig.handover = 1;
    this.dash.update(sim, LOOKS[car], ACCENTS[this.accent].css, this.metric);
    this.render();
    rig.mode = mode;
    rig.handover = handover;
    for (const table of this.tables) table.needsUpdate = false;
    for (const mesh of hidden) mesh.visible = false;
    this.windowS = null;
  }
}
