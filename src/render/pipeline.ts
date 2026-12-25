import {
  BufferAttribute, BufferGeometry, DepthTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix3, Matrix4, Mesh, OrthographicCamera, type PerspectiveCamera, RGBFormat, type RawShaderMaterial, Scene, UnsignedInt101111Type, Vector2, Vector3,
  Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { Hero } from './hero';
import { shader } from './shaders';

/** All colour targets fit HDR radiance into four bytes per pixel. */
const target = (w: number, h: number, samples = 0, depth = false) => new WebGLRenderTarget(w, h, {
  type: UnsignedInt101111Type, format: RGBFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples, depthBuffer: depth, generateMipmaps: false,
  resolveDepthBuffer: depth, storeMultisampledDepthBuffer: false,
});

/** World into a linear HDR buffer, its mirror image for the wet road, rain on the windshield if inside, bloom, then film. */
export class Pipeline {
  readonly rush = { value: 0 };
  readonly shock = { value: 0 };
  /** The lens splits its colours for an instant on a hit: which way it was thrown, then how hard. */
  readonly impact = { value: new Vector3() };
  readonly fade = { value: 1 };
  readonly exposure = { value: 1.21 };
  readonly reflections = new Scene();
  private readonly streaks = target(4, 4);
  readonly roadLight = { value: this.streaks.texture };
  /** The road reads the previous frame's mirror at the same place on screen. */
  private readonly mirror = new WebGLRenderTarget(4, 4, {
    type: HalfFloatType, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false,
  });
  readonly roadMirror = { value: this.mirror.texture };
  readonly history = { value: 0 };
  private readonly previous = new Matrix4();
  private wasInside = false;
  private world = target(4, 4, 0, true);
  private readonly picture = target(4, 4);
  private readonly glow = target(4, 4);
  private readonly scatter = target(4, 4);
  private readonly scene = new Scene();
  private readonly quad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly lens = new OrthographicCamera();
  private readonly source = { value: null as unknown };
  private readonly texel = { value: new Vector2() };
  private readonly first = { value: 0 };
  private readonly soft = { value: null as unknown };
  private readonly aspect = { value: 1 };
  private readonly downPass: RawShaderMaterial;
  private readonly upPass: RawShaderMaterial;
  private readonly mirrorPass: RawShaderMaterial;
  private readonly glassPass: RawShaderMaterial;
  private readonly filmPass: RawShaderMaterial;
  private readonly depth = { value: null as DepthTexture | null };
  private readonly lensSize = { value: new Vector2() };
  private readonly roadUp = { value: new Vector3() };
  private readonly glass = {
    uDepth: this.depth, uBlur: { value: this.picture.texture },
    uUnproject: { value: new Matrix4() }, uGlassOrigin: { value: new Vector3() }, uGlassX: { value: new Vector3() }, uGlassY: { value: new Vector3() },
    uWiperA: { value: new Vector4() }, uWiperB: { value: new Vector4() }, uFlow: { value: 0 }, uAhead: { value: new Matrix3() },
  };

  constructor(private readonly renderer: WebGLRenderer) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (frag: string, uniforms: Parameters<typeof shader>[0]['uniforms'], add = false) =>
      shader({ vert: 'post', frag, uniforms, blend: add ? 'add' : 'opaque', depthTest: false, depthWrite: false });
    this.downPass = pass('down', { uSource: this.source, uTexel: this.texel, uFirst: this.first });
    this.upPass = pass('up', { uSource: this.source, uTexel: this.texel }, true);
    const film = {
      uScene: this.source, uBloom: this.soft, uBloomGain: { value: .126 }, uExposure: this.exposure,
      uRush: this.rush, uShock: this.shock, uImpact: this.impact, uFadeOut: this.fade, uAspect: this.aspect,
    };
    this.filmPass = pass('composite', film);
    this.mirrorPass = pass('mirror', { uSoft: { value: this.picture.texture }, uDepth: this.depth, uLens: this.lensSize, uRoadUp: this.roadUp });
    this.glassPass = shader({
      vert: 'glass', frag: 'composite', defines: { WINDSHIELD: 1 },
      uniforms: { ...film, ...this.glass }, depthTest: false, depthWrite: false,
    });
    this.quad = new Mesh(triangle, this.filmPass);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  get width(): number { return this.world.width; }
  get height(): number { return this.world.height; }

  /** The world is drawn at the source size. Film always runs at output resolution. */
  resize(width: number, height: number, samples: number): void {
    if (this.world.width === width && this.world.height === height && this.world.samples === samples) return;
    this.previous.elements.fill(0);
    this.world.dispose();
    this.world = target(width, height, samples, true);
    this.depth.value = this.world.depthTexture = new DepthTexture(width, height);
    const quarter = [Math.max(1, width >> 2), Math.max(1, height >> 2)] as const;
    this.streaks.setSize(width >> 1, height >> 1);
    this.picture.setSize(...quarter);
    this.mirror.setSize(...quarter);
    this.glow.setSize(...quarter);
    this.scatter.setSize(Math.max(1, width >> 4), Math.max(1, height >> 4));
    this.aspect.value = width / height;
  }

  render(world: Scene, camera: PerspectiveCamera, inside: boolean, hero: Hero, unproject: Matrix4): void {
    const { renderer } = this;
    // Blur the light field, not the asphalt. The road shader masks it by
    // full-resolution puddles before tyre shadows and spray are composited.
    renderer.setRenderTarget(this.streaks);
    renderer.render(this.reflections, camera);
    const { world: from, picture, glow, scatter } = this;
    // The mirror belongs to the last camera. Drop it on cuts, and fade
    // through fast photo orbits where the source leaves the screen.
    const a = camera.matrixWorld.elements, b = this.previous.elements;
    const facing = a[8] * b[8] + a[9] * b[9] + a[10] * b[10];
    const moved = (a[12] - b[12]) ** 2 + (a[13] - b[13]) ** 2 + (a[14] - b[14]) ** 2;
    const tall = Math.tan(camera.fov * Math.PI / 360);
    const cut = inside !== this.wasInside || moved > 16 || Math.abs(tall - this.lensSize.value.y) > .04;
    this.history.value = cut ? 0 : Math.min(1, Math.max(0, (facing - .992) / .007));
    this.wasInside = inside;
    this.previous.copy(camera.matrixWorld);
    renderer.setRenderTarget(from);
    renderer.render(world, camera);
    // One quarter-size copy feeds the bloom, the mirror and the wet glass.
    this.shrink(from, picture, false);
    this.lensSize.value.set(tall * camera.aspect, tall);
    this.roadUp.value.copy(hero.body.up).transformDirection(camera.matrixWorldInverse);
    this.pass(this.mirrorPass, this.mirror);
    if (inside) this.lookThroughGlass(hero, unproject);
    this.shrink(picture, glow, true);
    this.shrink(glow, scatter, false);
    // The broad halo returns to the local glow in one additive tent filter.
    this.source.value = scatter.texture;
    this.texel.value.set(1 / scatter.width, 1 / scatter.height);
    renderer.autoClear = false;
    this.pass(this.upPass, glow);
    renderer.autoClear = true;
    this.source.value = from.texture;
    this.soft.value = glow.texture;
    this.pass(inside ? this.glassPass : this.filmPass, null);
  }

  /** Four bilinear taps, a 4 x 4 footprint. `bright` keeps only what is hot enough to bloom. */
  private shrink(from: WebGLRenderTarget, to: WebGLRenderTarget, bright: boolean): void {
    this.source.value = from.texture;
    this.texel.value.set(1 / from.width, 1 / from.height);
    this.first.value = Number(bright);
    this.pass(this.downPass, to);
  }

  private pass(material: RawShaderMaterial, to: WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.lens);
  }

  private lookThroughGlass(hero: Hero, unproject: Matrix4): void {
    const { windshield: w, body } = hero, { glass } = this;
    turn(body, w.origin, glass.uGlassOrigin.value).add(body.position);
    turn(body, w.x, glass.uGlassX.value);
    turn(body, w.y, glass.uGlassY.value);
    const { right: r, up: u, fwd: f } = body;
    glass.uAhead.value.set(r.x, u.x, f.x, r.y, u.y, f.y, r.z, u.z, f.z);
    glass.uWiperA.value.copy(w.wipers[0]);
    glass.uWiperB.value.copy(w.wipers[1]);
    glass.uUnproject.value.copy(unproject);
    glass.uFlow.value = hero.flow;
  }
}

function turn(body: Hero['body'], v: Vector3, out: Vector3): Vector3 {
  return out.set(0, 0, 0).addScaledVector(body.right, v.x).addScaledVector(body.up, v.y).addScaledVector(body.fwd, -v.z);
}
