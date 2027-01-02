import {
  type BufferAttribute, type BufferGeometry, type CubeTexture, CustomBlending, DoubleSide, FrontSide, GLSL3, type InterleavedBuffer, type IUniform, Mesh, RawShaderMaterial, type Blending, NoBlending, StaticDrawUsage,
  AddEquation, OneFactor, OneMinusSrcAlphaFactor, ZeroFactor, type Vector3,
} from 'three';
import registry from '../../assets/materials.json';
import { FORK, TUNNEL, TUNNEL_SHAPE } from '../world/corridor';
import { DECK, KENNEDY_SPLIT } from '../world/fork';
import { BLINK, WAVE } from '../world/hazards';
import { BEND, LIT, OASIS_SLOT } from '../world/layout';
import { SIGN_ART, signVariant } from '../world/signs';

const sources = import.meta.glob<string>('./glsl/*.glsl', { eager: true, query: '?raw', import: 'default' });
const glsl = (name: string): string => sources[`./glsl/${name}.glsl`]!.replace(/#include (\w+)/g, (_, file) => glsl(file));

const frameData = new Float32Array(84);
frameData[7] = 0.001;
frameData[11] = 0.001;
frameData[15] = 1;
frameData[75] = 1;
const slot = (i: number) => ({ get value(): number { return frameData[i]!; }, set value(v: number) { frameData[i] = v; } });

export const shared = {
  uFrame: { value: frameData },
  uDistrict: { value: null as CubeTexture | null },
  uFlash: slot(19),
  uGust: { value: { toArray: () => [frameData[56]!, frameData[57]!, frameData[58]!, frameData[59]!] } },
} satisfies Record<string, IUniform>;

export const SPILL = 76;
const spillTarget = new Float64Array(3);

export function resetSpill(car: Vector3): void {
  spillTarget[0] = car.x; spillTarget[1] = car.y; spillTarget[2] = car.z;
  frameData.fill(0, SPILL);
}

export function spillLight(lights: Float32Array, o: number, gain: number, fade: number): void {
  const x = lights[o]! - spillTarget[0]!, y = lights[o + 1]! - spillTarget[1]!, z = lights[o + 2]! - spillTarget[2]!;
  const r = lights[o + 4]!, g = lights[o + 5]!, b = lights[o + 6]!;
  const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const v = frameData, here = gain * m / (1 + (x * x + y * y + z * z) * fade);
  if (here <= v[SPILL + 7]!) return;
  v[SPILL] = lights[o]!; v[SPILL + 1] = lights[o + 1]!; v[SPILL + 2] = lights[o + 2]!; v[SPILL + 3] = fade;
  v[SPILL + 4] = r * gain; v[SPILL + 5] = g * gain; v[SPILL + 6] = b * gain; v[SPILL + 7] = here;
}

export const MOVERS = 24;
/**
 * The cars near enough on our side to show in the wet road, so that their reflections go with them. Two vec4 to a car: x and z from the lens
 * and the way it points over half its length, then its width as a share of its length, its height, and its velocity in x and z.
 */
export const movers = { value: new Float32Array(MOVERS * 8) };
/** The next of them, unboxed: x and z from the lens, the way it points in x and z, its length, width and height, and its velocity in x and z. */
export const mover = new Float64Array(9);
let moving = 0;

export function resetMovers(): void {
  movers.value.fill(0);
  moving = 0;
}

export function addMover(): void {
  if (moving === MOVERS) return;
  const v = movers.value, m = mover, o = moving++ * 8, slack = .4, half = m[4]! / 2 + slack;
  v[o] = m[0]!; v[o + 1] = m[1]!; v[o + 2] = m[2]! / half; v[o + 3] = m[3]! / half;
  v[o + 4] = (m[5]! / 2 + slack) / half; v[o + 5] = m[6]! + slack; v[o + 6] = m[7]!; v[o + 7] = m[8]!;
}

/** Numbers from the route that shaders work light and paint out from. */
const float = (x: number) => x.toFixed(2);
export const routeDefines: Record<string, string> = {
  TRUSS_LENGTH: float(BEND.sky_truss!),
  BAYS: float((TUNNEL.to - TUNNEL.from) / TUNNEL.bay),
  EMERALD_BAY: float((TUNNEL.emerald - TUNNEL.from) / TUNNEL.bay),
  BAY_LENGTH: float(TUNNEL.bay), WEAR_STEP: String(TUNNEL.wearStep),
  TUBE_LIST: TUNNEL_SHAPE.tubes.map(float).join(', '),
  TUBE_H: float(TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam - 0.19),
  FORK_FROM: float(FORK.from), KENNEDY_FROM: float(KENNEDY_SPLIT.from), DECK_FROM: float(DECK.from),
  OASIS_SLOT: float(OASIS_SLOT),
  WORKS_WAVE: float(WAVE), WORKS_BLINK: float(BLINK),
  ...Object.fromEntries(Object.entries(LIT).map(([name, code]) => [`LIT_${name.toUpperCase()}`, String(code)])),
};

const effects = [...new Set(registry.map((m) => m.fx ?? 'plain'))];

/** Constant tables the solid shader looks materials up in, straight from the shared registry. */
export const materialUniforms = {
  uMatColor: { value: new Float32Array(registry.flatMap((m) => [...m.color, m.rough])) },
  uMatEmit: { value: new Float32Array(registry.flatMap((m) => [...(m.emit ?? [0, 0, 0]), m.metal])) },
  uMatFx: { value: new Int32Array(registry.map((m) => effects.indexOf(m.fx ?? 'plain'))) },
  /** Where the wheels go on a car drawn in one piece, and how far round they are. */
  uHubs: { value: new Float32Array(20) },
};
export const materialDefines: Record<string, string | number> = {
  MATERIALS: registry.length,
  SIGNS: SIGN_ART.length,
  PLATE: signVariant('plate'),
  ...routeDefines,
  ...Object.fromEntries(effects.map((fx, i) => [`FX_${fx.toUpperCase()}`, i])),
};

export type Blend = 'opaque' | 'add' | 'over' | 'darken';

interface ShaderOptions {
  readonly vert: string;
  readonly frag?: string;
  readonly uniforms?: Record<string, IUniform>;
  readonly defines?: Record<string, string | number>;
  readonly blend?: Blend;
  readonly depthTest?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  /** Wins over whatever else lies at the same depth. */
  readonly onTop?: boolean;
}

/** Material for one of our GLSL programs. */
export function shader({ vert, frag = vert, uniforms = {}, defines = {}, blend = 'opaque', depthTest = true, depthWrite, doubleSided = false, onTop = false }: ShaderOptions): RawShaderMaterial {
  const blending: Blending = blend === 'opaque' ? NoBlending : CustomBlending;
  const material = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: `precision highp float;\nuniform mat4 viewMatrix;\nuniform mat4 projectionMatrix;\nin vec3 position;\nin vec3 normal;\nin vec2 uv;\n${glsl(`${vert}.vert`)}`,
    fragmentShader: glsl(`${frag}.frag`),
    uniforms: { ...shared, ...uniforms },
    defines,
    blending,
    transparent: blend !== 'opaque',
    depthTest,
    depthWrite: depthWrite ?? blend === 'opaque',
    side: doubleSided ? DoubleSide : FrontSide,
    polygonOffset: onTop,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  // Flat additive and decal quads need no separate back-face pass.
  material.forceSinglePass = vert !== 'solid';
  if (blend !== 'opaque') {
    material.blendEquation = AddEquation;
    material.blendSrc = blend === 'darken' ? ZeroFactor : OneFactor;
    material.blendDst = blend === 'over' || blend === 'darken' ? OneMinusSrcAlphaFactor : OneFactor;
  }
  return material;
}

/** Mesh for the hot path: never culled by Three (instances spread everywhere) and never moved. */
export function plainMesh(geometry: BufferGeometry, material: RawShaderMaterial, order: number): Mesh<BufferGeometry, RawShaderMaterial> {
  handOver(geometry);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = order;
  return mesh;
}

// Static draws only need counts after upload. A lost context reloads the scene.
const empty = new Uint8Array(0);
function release(this: BufferAttribute | InterleavedBuffer): void {
  (this.array.buffer as ArrayBuffer).transfer(0);
  this.array = empty;
}

function handOver({ index, attributes }: BufferGeometry): void {
  for (const a of [index, ...Object.values(attributes)]) {
    const data = a && 'data' in a ? a.data : a;
    if (data?.usage === StaticDrawUsage) data.onUpload(release);
  }
}
