import {
  BoxGeometry, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh,
} from 'three';
import type { AssetName } from '../world/layout';
import type { Track } from '../world/track';
import { need, type Model } from './assets';
import { farBarrier, farHardware, farTrench } from './cityKit';
import { INSTANCE_STRIDE } from './instance';
import { LIGHT_STRIDE } from './lightRecord';
import { DistrictProbe } from './probe';
import type { SceneryData } from './sceneData';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import { InstanceStream, Ribbon, View } from './stream';

export const BACK = 110;
/** Where a model hands over to its simpler self, metres ahead. */
const NEAR = 205, NEAR_BARRIER = 135;
const RANGE: Partial<Record<AssetName, number>> = {
  tunnel_bay: 360, tunnel_shaft: 360, revetment: 410,
  wall_trench: 870, rail_track: 740, slab_stone: 1050, podium_brutal: 820, podium_shop: 820,
  tower_monolith: 7600, tower_braced: 7600,
  barrier_jersey: 760, barrier_glare: 760, guardrail: 700, barrel: 620, sign_post: 500, sign_diamond: 600, tree_bare_a: 620, tree_bare_b: 620,
};
const DEFAULT_RANGE = 1350;
export const MAX_RANGE = 1600;

/** Geometry with an instance buffer in the scenery format, shared by fixed scenery and movers. */
export function instanced(base: BufferGeometry, capacity: number, length = 1, fade = 0): { geometry: InstancedBufferGeometry; buffer: InstanceStream } {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  // One constant attribute for the whole draw. No material changes
  // between spans of different lengths or distant landmarks.
  geometry.setAttribute('iSpan', new InstancedBufferAttribute(new Float32Array([length, fade]), 2, false, capacity));
  const buffer = new InstanceStream(new Float32Array(capacity * INSTANCE_STRIDE), INSTANCE_STRIDE);
  ['iFrom', 'iTo', 'iRightFrom', 'iRightTo'].forEach((name, k) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, k * 4)));
  geometry.instanceCount = 0;
  return { geometry, buffer };
}

interface Layer {
  readonly radius: number;
  readonly ribbon: Ribbon;
  readonly buffer: InstanceStream;
  readonly mesh: Mesh;
  readonly geometry: InstancedBufferGeometry;
  readonly from: number;
  readonly to: number;
}

/** All fixed scenery: one draw per model and level of detail, refilled as the window slides forward. */
export class Scenery {
  readonly meshes: ReturnType<typeof plainMesh>[] = [];
  readonly material: ReturnType<typeof shader>;
  readonly lights: Ribbon;
  readonly probe: DistrictProbe;
  private readonly layers: Layer[] = [];
  private readonly smoke: ReturnType<typeof plainMesh>;
  private readonly stacks: Float32Array;
  private readonly barrels: number[];
  private barrelLayer: Layer | null = null;
  private readonly barrelData: Float32Array | null = null;

  constructor(
    track: Track, scene: SceneryData, kits: ReadonlyMap<string, Model>, uniforms: Record<string, IUniform>,
  ) {
    this.barrels = scene.barrels;
    this.material = shader({
      vert: 'solid', uniforms: { ...materialUniforms, ...uniforms }, defines: { ...materialDefines, STATIC: 1 }, doubleSided: true,
    });
    for (const layerData of scene.layers) {
      const { asset, scale } = layerData;
      const kit = need(kits, asset);
      const range = RANGE[asset] ?? DEFAULT_RANGE;
      const landmark = asset === 'tower_monolith' || asset === 'tower_braced';
      const ribbon = new Ribbon(track, INSTANCE_STRIDE, layerData);
      const add = (lod: BufferGeometry, from: number, to: number) => {
        const { geometry, buffer } = instanced(lod, ribbon.capacity(to - from) + 1, kit.length, landmark ? .42 : 0);
        const mesh = plainMesh(geometry, this.material, 10);
        this.meshes.push(mesh);
        // All transforms are baked. Bound the entire instance about its
        // origin including stretched gantries and curved viaduct panels.
        lod.computeBoundingSphere();
        const sphere = lod.boundingSphere!;
        const radius = (sphere.radius + sphere.center.length()) * scale + (asset === 'sky_truss' ? 7 : 0);
        const layer = { radius, ribbon, buffer, mesh, geometry, from, to };
        this.layers.push(layer);
        return layer;
      };
      const hardware = asset === 'barrier_jersey' ? farBarrier() : farHardware(asset);
      const near = hardware ? NEAR_BARRIER : NEAR;
      const far = hardware ?? (asset === 'wall_trench' || asset === 'rail_track' ? farTrench(asset === 'wall_trench') : kit.lod1);
      if (far && range > near) {
        add(kit.lod0, -BACK, near);
        add(far, near, range);
      } else {
        const layer = add(kit.lod0, landmark ? -2900 : -BACK, range);
        if (asset === 'barrel') {
          this.barrelLayer = layer;
          this.barrelData = ribbon.data.slice();
        }
      }
    }

    this.probe = new DistrictProbe(track, scene.probe, uniforms);
    this.lights = new Ribbon(track, LIGHT_STRIDE, scene.lights);
    const stacks = new InstancedBufferGeometry();
    // One bounded volume per flare or steaming chimney. Only the entry faces are rasterized.
    const box = new BoxGeometry();
    stacks.setAttribute('position', box.getAttribute('position'));
    stacks.setIndex(box.index);
    const { origins } = scene;
    stacks.setAttribute('iStack', new InstancedBufferAttribute(origins.slice(), 4));
    stacks.instanceCount = origins.length / 4;
    this.stacks = origins;
    this.smoke = plainMesh(stacks, shader({ vert: 'smoke', blend: 'over' }), 64);
    this.meshes.push(this.smoke);
  }

  private readonly view = new View();
  /** 1 with the detail and the distance ahead of the window's middle, -1 with both behind it. */
  private way: 1 | -1 = 1;

  /** Refill every layer for a window around s, looking `way` along the road. */
  setWindow(s: number, view: View, way: 1 | -1): void {
    this.way = way;
    this.view.eye.copy(view.eye);
    this.view.right.copy(view.right);
    this.view.forward.copy(view.forward);
    for (let i = 0; i < this.layers.length; i++) this.fill(this.layers[i]!, s);
    this.smoke.visible = false;
    for (let i = 0; i < this.stacks.length; i += 4) {
      const dx = this.stacks[i]! - view.eye.x, dz = this.stacks[i + 2]! - view.eye.z;
      if (dx * dx + dz * dz < 1310 ** 2) {
        this.smoke.visible = true;
        break;
      }
    }
  }

  moved(view: View): boolean {
    return this.view.eye.distanceToSquared(view.eye) > 576 ||
      this.view.right.distanceToSquared(view.right) > .0025 || this.view.forward.distanceToSquared(view.forward) > .0025;
  }

  private fill({ ribbon, buffer, mesh, geometry, from, to, radius }: Layer, s: number): void {
    const data = buffer.array as Float32Array, total = this.way > 0 ? ribbon.copy(s + from, s + to, data) : ribbon.copy(s - to, s - from, data);
    const { eye, forward: f, right: r } = this.view;
    const ex = eye.x, ey = eye.y, ez = eye.z, fx = f.x, fy = f.y, fz = f.z, rx = r.x, ry = r.y, rz = r.z;
    const base = radius + 24;
    let n = 0;
    for (let i = 0; i < total; i++) {
      const j = i * INSTANCE_STRIDE, dx = data[j]! - ex, dy = data[j + 1]! - ey, dz = data[j + 2]! - ez;
      const travel = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      // Refill after 24 m (matching WINDOW_STEP) or a .05 change of either scaled axis.
      if (Math.abs(dx * rx + dy * ry + dz * rz) > dx * fx + dy * fy + dz * fz + base + .10 * travel) continue;
      if (i !== n) data.copyWithin(n * INSTANCE_STRIDE, j, j + INSTANCE_STRIDE);
      n++;
    }
    geometry.instanceCount = n;
    mesh.visible = n > 0;
    buffer.upload(n);
  }

  /** Remove a barrel the player hit, or put them all back with null. Takes effect immediately. */
  knock(hazard: number | null, windowS: number): void {
    const layer = this.barrelLayer;
    if (!layer || !this.barrelData) return;
    if (hazard === null) layer.ribbon.data.set(this.barrelData);
    else {
      const i = this.barrels.indexOf(hazard);
      layer.ribbon.data.fill(0, i * INSTANCE_STRIDE, (i + 1) * INSTANCE_STRIDE);
    }
    this.fill(layer, windowS);
  }
}
