import {
  BufferAttribute, BufferGeometry, DepthTexture, LinearFilter, Matrix4, Mesh, OrthographicCamera, type PerspectiveCamera, RGBFormat, type RawShaderMaterial, Scene, UnsignedInt101111Type, Vector2, Vector3,
  Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { Hero } from './hero';
import { shader } from './shaders';

/** All colour targets fit HDR radiance into four bytes per pixel. */
const target = (w: number, h: number, samples = 0, depth = false) => new WebGLRenderTarget(w, h, {
  type: UnsignedInt101111Type, format: RGBFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples, depthBuffer: depth, generateMipmaps: false,
  resolveDepthBuffer: false, storeMultisampledDepthBuffer: false,
});

/** World into a linear HDR buffer, rain on the windshield if inside, bloom, then film. */
export class Pipeline {
  readonly rush = { value: 0 };
  readonly shock = { value: 0 };
  readonly fade = { value: 1 };
  readonly exposure = { value: 1.21 };
  readonly reflections = new Scene();
  private readonly streaks = target(4, 4);
  readonly roadLight = { value: this.streaks.texture };
  private world = target(4, 4, 0, true);
  private cabin = target(4, 4);
  private readonly glow = target(4, 4);
  private readonly scatter = target(4, 4);
  private readonly scene = new Scene();
  private readonly depthAttachment: number[];
  private readonly quad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly lens = new OrthographicCamera();
  private readonly source = { value: null as unknown };
  private readonly texel = { value: new Vector2() };
  private readonly first = { value: 0 };
  private readonly soft = { value: null as unknown };
  private readonly aspect = { value: 1 };
  private readonly downPass: RawShaderMaterial;
  private readonly upPass: RawShaderMaterial;
  private readonly glassPass: RawShaderMaterial;
  private readonly filmPass: RawShaderMaterial;
  private readonly glass = {
    uDepth: { value: null as DepthTexture | null }, uBlur: { value: this.cabin.texture },
    uUnproject: { value: new Matrix4() }, uGlassOrigin: { value: new Vector3() }, uGlassX: { value: new Vector3() }, uGlassY: { value: new Vector3() },
    uWiperA: { value: new Vector4() }, uWiperB: { value: new Vector4() }, uFlow: { value: 0 },
  };

  constructor(private readonly renderer: WebGLRenderer) {
    this.depthAttachment = [renderer.getContext().DEPTH_ATTACHMENT];
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (frag: string, uniforms: Parameters<typeof shader>[0]['uniforms'], add = false) =>
      shader({ vert: 'post', frag, uniforms, blend: add ? 'add' : 'opaque', depthTest: false, depthWrite: false });
    this.downPass = pass('down', { uSource: this.source, uTexel: this.texel, uFirst: this.first });
    this.upPass = pass('up', { uSource: this.source, uTexel: this.texel }, true);
    const film = {
      uScene: this.source, uBloom: this.soft, uBloomGain: { value: .126 }, uExposure: this.exposure,
      uRush: this.rush, uShock: this.shock, uFadeOut: this.fade, uAspect: this.aspect,
    };
    this.filmPass = pass('composite', film);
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

  /** World and cabin share a source size. Film always runs at output resolution. */
  resize(width: number, height: number, samples: number): void {
    if (this.world.width === width && this.world.height === height && this.world.samples === samples) return;
    this.world.dispose();
    this.cabin.dispose();
    this.world = target(width, height, samples, true);
    this.streaks.setSize(width >> 1, height >> 1);
    // The cabin draws directly into the world. Only its wet-glass
    // diffusion needs a second image. Photo mode has no windscreen.
    this.glass.uDepth.value = this.world.depthTexture = samples ? null : new DepthTexture(width, height);
    this.cabin = target(Math.max(1, width >> 3), Math.max(1, height >> 3));
    this.glass.uBlur.value = this.cabin.texture;
    this.glow.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
    this.scatter.setSize(Math.max(1, width >> 4), Math.max(1, height >> 4));
    this.aspect.value = width / height;
  }

  render(world: Scene, camera: PerspectiveCamera, inside: boolean, hero: Hero, unproject: Matrix4): void {
    const { renderer } = this;
    // Blur the light field, not the asphalt. The road shader masks it by
    // full-resolution puddles before tyre shadows and spray are composited.
    renderer.setRenderTarget(this.streaks);
    renderer.render(this.reflections, camera);
    const picture = this.world;
    renderer.setRenderTarget(picture);
    renderer.render(world, camera);
    if (inside) {
      this.lookThroughGlass(hero, unproject);
      this.source.value = picture.texture;
      this.texel.value.set(2 / picture.width, 2 / picture.height);
      this.first.value = 0;
      this.pass(this.downPass, this.cabin);
    } else if (!picture.samples) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, this.depthAttachment);
    }
    this.bloom(picture);
    this.source.value = picture.texture;
    this.soft.value = this.glow.texture;
    this.pass(inside ? this.glassPass : this.filmPass, null);
  }

  private bloom(from: WebGLRenderTarget): void {
    // Each four-tap pass integrates a 4x4 footprint. The broad halo
    // returns to the local glow in one additive tent filter.
    this.source.value = from.texture;
    this.texel.value.set(1 / from.width, 1 / from.height);
    this.first.value = 1;
    this.pass(this.downPass, this.glow);
    this.source.value = this.glow.texture;
    this.texel.value.set(1 / this.glow.width, 1 / this.glow.height);
    this.first.value = 0;
    this.pass(this.downPass, this.scatter);
    this.source.value = this.scatter.texture;
    this.texel.value.set(1 / this.scatter.width, 1 / this.scatter.height);
    this.renderer.autoClear = false;
    this.pass(this.upPass, this.glow);
    this.renderer.autoClear = true;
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
    glass.uWiperA.value.copy(w.wipers[0]);
    glass.uWiperB.value.copy(w.wipers[1]);
    glass.uUnproject.value.copy(unproject);
    glass.uFlow.value = hero.flow;
  }
}

function turn(body: Hero['body'], v: Vector3, out: Vector3): Vector3 {
  return out.set(0, 0, 0).addScaledVector(body.right, v.x).addScaledVector(body.up, v.y).addScaledVector(body.fwd, -v.z);
}
