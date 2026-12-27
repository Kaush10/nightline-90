import {
  type BufferAttribute, type BufferGeometry, type CubeTexture, CustomBlending, DoubleSide, FrontSide, GLSL3, type InterleavedBuffer, type IUniform, Mesh, RawShaderMaterial, type Blending, NoBlending, StaticDrawUsage,
  AddEquation, OneFactor, OneMinusSrcAlphaFactor, ZeroFactor, Vector3, Vector4,
} from 'three';
import registry from '../../assets/materials.json';
import { FORK, TUNNEL_SHAPE } from '../world/corridor';
import { DECK, KENNEDY_SPLIT } from '../world/fork';
import { BEND } from '../world/layout';
import { SIGN_ART, signVariant } from '../world/signs';

const sources = import.meta.glob<string>('./glsl/*.glsl', { eager: true, query: '?raw', import: 'default' });
const glsl = (name: string): string => sources[`./glsl/${name}.glsl`]!.replace(/#include (\w+)/g, (_, file) => glsl(file));

/** Values every shader reads. Each is one shared object, so setting it once updates every material. */
export const shared = {
  uFrame: { value: new Float32Array(76) },
  uTime: { value: 0 },
  uDistrict: { value: null as CubeTexture | null },
  uProbe: { value: new Vector3() },
  uCam: { value: new Vector3() },
  uCamFoot: { value: new Vector3() },
  uFogLow: { value: new Vector3() },
  uFogHigh: { value: new Vector3() },
  uGlowColor: { value: new Vector3() },
  uGlowDir: { value: new Vector3(0, 0, -1) },
  uFogDensity: { value: 0.001 },
  uStorm: { value: 1 },
  uFlash: { value: 0 },
  uCell: { value: new Vector3() },
  uGust: { value: new Vector4() },
  uRainTime: { value: 0 },
  uLampColor: { value: new Vector3() },
  uHeadPos: { value: new Vector3() },
  uHeadDir: { value: new Vector3(0, 0, -1) },
  uHeadRight: { value: new Vector3(1, 0, 0) },
  uHeadPower: { value: 0 },
  uStrip: { value: new Vector3() },
  uVelocity: { value: new Vector3() },
  uMouth: { value: new Vector4(0, 0, 0, 1) },
  uGauges: { value: new Vector4() },
  uWater: { value: new Vector4() },
  uForce: { value: new Vector3() },
  /** 1 while the lightning has a channel to draw, 0 for a sheet behind the cloud. */
  uBolt: { value: 1 },
  uPixel: { value: 0.001 },
} satisfies Record<string, IUniform>;

/** One typed upload per program for the shared lighting and weather state.
 * Keep the lanes in the same order as the declarations in common.glsl. */
export function packFrame(): void {
  const v = shared.uFrame.value;
  shared.uCam.value.toArray(v, 0);
  v[3] = shared.uTime.value;
  shared.uCamFoot.value.toArray(v, 4);
  v[7] = shared.uPixel.value;
  shared.uFogLow.value.toArray(v, 8);
  v[11] = shared.uFogDensity.value;
  shared.uFogHigh.value.toArray(v, 12);
  v[15] = shared.uStorm.value;
  shared.uGlowColor.value.toArray(v, 16);
  v[19] = shared.uFlash.value;
  shared.uGlowDir.value.toArray(v, 20);
  v[23] = shared.uRainTime.value;
  shared.uHeadPos.value.toArray(v, 24);
  v[27] = shared.uHeadPower.value;
  shared.uHeadDir.value.toArray(v, 28);
  shared.uHeadRight.value.toArray(v, 32);
  shared.uCell.value.toArray(v, 36);
  shared.uLampColor.value.toArray(v, 40);
  // The probe position (44..46) follows the swap at the end of a six-face capture.
  shared.uStrip.value.toArray(v, 48);
  shared.uVelocity.value.toArray(v, 52);
  shared.uGust.value.toArray(v, 56);
  shared.uMouth.value.toArray(v, 60);
  shared.uGauges.value.toArray(v, 64);
  shared.uWater.value.toArray(v, 68);
  shared.uForce.value.toArray(v, 72);
  v[75] = shared.uBolt.value;
}

/** Numbers from the route that shaders work light and paint out from. */
const float = (x: number) => x.toFixed(2);
export const routeDefines: Record<string, string> = {
  TRUSS_LENGTH: float(BEND.sky_truss!),
  TUBE_LIST: TUNNEL_SHAPE.tubes.map(float).join(', '),
  TUBE_H: float(TUNNEL_SHAPE.ceiling - TUNNEL_SHAPE.beam - 0.19),
  FORK_FROM: float(FORK.from), KENNEDY_FROM: float(KENNEDY_SPLIT.from), DECK_FROM: float(DECK.from),
};

const effects = [...new Set(registry.map((m) => m.fx ?? 'plain'))];

/** Constant tables the solid shader looks materials up in, straight from the shared registry. */
export const materialUniforms = {
  uMatColor: { value: new Float32Array(registry.flatMap((m) => [...m.color, m.rough])) },
  uMatEmit: { value: new Float32Array(registry.flatMap((m) => [...(m.emit ?? [0, 0, 0]), m.metal])) },
  uMatFx: { value: new Int32Array(registry.map((m) => effects.indexOf(m.fx ?? 'plain'))) },
  /** Second colour and pattern of the paintwork. Plain on everything but the player's car. */
  uLivery: { value: new Vector4() },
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
