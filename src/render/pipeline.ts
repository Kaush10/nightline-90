import {
  BufferAttribute, BufferGeometry, DepthTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix3, Matrix4, Mesh, OrthographicCamera, type PerspectiveCamera, RGBFormat, type RawShaderMaterial, Scene, UnsignedInt101111Type, Vector2, Vector3,
  WebGLRenderTarget, type WebGLRenderer,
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
  private readonly mirrorScene = new Scene();
  private readonly postScene = new Scene();
  private readonly mirrorQuad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly postQuad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly lens = new OrthographicCamera();
  private finalPass!: RawShaderMaterial;
  private readonly worldTex = { value: null as unknown };
  private readonly pictureTex = { value: this.picture.texture };
  private readonly glowTex = { value: this.glow.texture };
  private readonly scatterTex = { value: this.scatter.texture };
  private readonly worldTexel = { value: new Vector2() };
  private readonly pictureTexel = { value: new Vector2() };
  private readonly glowTexel = { value: new Vector2() };
  private readonly scatterTexel = { value: new Vector2() };
  private readonly aspect = { value: 1 };
  private readonly downPicture: RawShaderMaterial;
  private readonly downGlow: RawShaderMaterial;
  private readonly downScatter: RawShaderMaterial;
  private readonly upPass: RawShaderMaterial;
  private readonly mirrorPass: RawShaderMaterial;
  private readonly glassPass: RawShaderMaterial;
  private readonly filmPass: RawShaderMaterial;
  private readonly depth = { value: null as DepthTexture | null };
  private lensY = 0;
  private readonly roadUp = new Vector3();
  private readonly mirrorData = new Float32Array(8);
  private readonly postData = new Float32Array(4);
  private readonly glassData = new Float32Array(20);
  private readonly glass = {
    uDepth: this.depth, uBlur: { value: this.picture.texture },
    uUnproject: { value: new Matrix4() }, uGlass: { value: this.glassData }, uAhead: { value: new Matrix3() },
  };

  constructor(private readonly renderer: WebGLRenderer) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (frag: string, uniforms: Parameters<typeof shader>[0]['uniforms'], add = false) =>
      shader({ vert: 'post', frag, uniforms, blend: add ? 'add' : 'opaque', depthTest: false, depthWrite: false });
    this.downPicture = pass('down', { uSource: this.worldTex, uTexel: this.worldTexel, uFirst: { value: 0 } });
    this.downGlow = pass('down', { uSource: this.pictureTex, uTexel: this.pictureTexel, uFirst: { value: 1 } });
    this.downScatter = pass('down', { uSource: this.glowTex, uTexel: this.glowTexel, uFirst: { value: 0 } });
    this.upPass = pass('up', { uSource: this.scatterTex, uTexel: this.scatterTexel }, true);
    const film = {
      uScene: this.worldTex, uBloom: this.glowTex, uBloomGain: { value: .126 }, uExposure: this.exposure,
      uRush: this.rush, uShock: this.shock, uPost: { value: this.postData }, uFadeOut: this.fade, uAspect: this.aspect,
    };
    this.filmPass = this.finalPass = pass('composite', film);
    this.mirrorPass = pass('mirror', { uSoft: this.pictureTex, uDepth: this.depth, uMirror: { value: this.mirrorData } });
    this.glassPass = shader({
      vert: 'glass', frag: 'composite', defines: { WINDSHIELD: 1 },
      uniforms: { ...film, ...this.glass }, depthTest: false, depthWrite: false,
    });
    const noGroup = null as unknown as Parameters<WebGLRenderer['renderBufferDirect']>[5];
    this.mirrorQuad = new Mesh(triangle, this.mirrorPass);
    this.mirrorQuad.frustumCulled = this.mirrorQuad.matrixAutoUpdate = this.mirrorQuad.matrixWorldAutoUpdate = false;
    this.mirrorQuad.onBeforeRender = () => {
      renderer.setRenderTarget(this.picture);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.mirrorScene, triangle, this.downPicture, this.mirrorQuad, noGroup);
      renderer.setRenderTarget(this.mirror);
      renderer.clear();
    };
    this.postQuad = new Mesh(triangle, this.downGlow);
    this.postQuad.frustumCulled = this.postQuad.matrixAutoUpdate = this.postQuad.matrixWorldAutoUpdate = false;
    this.postQuad.onAfterRender = () => {
      renderer.setRenderTarget(this.scatter);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.downScatter, this.postQuad, noGroup);
      renderer.setRenderTarget(this.glow);
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.upPass, this.postQuad, noGroup);
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.finalPass, this.postQuad, noGroup);
    };
    this.mirrorScene.matrixWorldAutoUpdate = this.postScene.matrixWorldAutoUpdate = false;
    this.lens.matrixWorldAutoUpdate = this.reflections.matrixWorldAutoUpdate = false;
    this.lens.updateMatrixWorld();
    this.mirrorScene.add(this.mirrorQuad);
    this.postScene.add(this.postQuad);
  }

  get width(): number { return this.world.width; }
  get height(): number { return this.world.height; }

  /** The world is drawn at the source size. Film always runs at output resolution. */
  resize(width: number, height: number, samples: number): void {
    if (this.world.width === width && this.world.height === height && this.world.samples === samples) return;
    this.previous.elements.fill(0);
    this.world.dispose();
    this.world = target(width, height, samples, true);
    this.worldTex.value = this.world.texture;
    this.depth.value = this.world.depthTexture = new DepthTexture(width, height);
    const quarter = [Math.max(1, width >> 2), Math.max(1, height >> 2)] as const;
    const sw = Math.max(1, width >> 4), sh = Math.max(1, height >> 4);
    this.streaks.setSize(width >> 1, height >> 1);
    this.picture.setSize(...quarter);
    this.mirror.setSize(...quarter);
    this.glow.setSize(...quarter);
    this.scatter.setSize(sw, sh);
    this.worldTexel.value.set(1 / width, 1 / height);
    this.pictureTexel.value.set(1 / quarter[0], 1 / quarter[1]);
    this.glowTexel.value.set(1 / quarter[0], 1 / quarter[1]);
    this.scatterTexel.value.set(1 / sw, 1 / sh);
    this.aspect.value = width / height;
  }

  render(world: Scene, camera: PerspectiveCamera, inside: boolean, hero: Hero, unproject: Matrix4): void {
    const { renderer } = this;
    // Blur the light field, not the asphalt. The road shader masks it by
    // full-resolution puddles before tyre shadows and spray are composited.
    renderer.setRenderTarget(this.streaks);
    renderer.render(this.reflections, camera);
    const { world: from } = this;
    // The mirror belongs to the last camera. Drop it on cuts, and fade
    // through fast photo orbits where the source leaves the screen.
    const a = camera.matrixWorld.elements, b = this.previous.elements;
    const facing = a[8] * b[8] + a[9] * b[9] + a[10] * b[10];
    const moved = (a[12] - b[12]) ** 2 + (a[13] - b[13]) ** 2 + (a[14] - b[14]) ** 2;
    const tall = Math.tan(camera.fov * Math.PI / 360);
    const cut = inside !== this.wasInside || moved > 16 || Math.abs(tall - this.lensY) > .04;
    this.history.value = cut ? 0 : Math.min(1, Math.max(0, (facing - .992) / .007));
    this.wasInside = inside;
    this.previous.copy(camera.matrixWorld);
    renderer.setRenderTarget(from);
    renderer.render(world, camera);
    // One quarter-size copy feeds the bloom, the mirror and the wet glass.
    this.lensY = tall;
    this.roadUp.copy(hero.body.up).transformDirection(camera.matrixWorldInverse);
    this.mirrorData[0] = this.roadUp.x; this.mirrorData[1] = this.roadUp.y; this.mirrorData[2] = this.roadUp.z;
    this.mirrorData[4] = tall * camera.aspect; this.mirrorData[5] = tall;
    const imp = this.impact.value;
    this.postData[0] = imp.x; this.postData[1] = imp.y; this.postData[2] = imp.z;
    if (inside) this.lookThroughGlass(hero, unproject);
    this.finalPass = inside ? this.glassPass : this.filmPass;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.mirror);
    renderer.render(this.mirrorScene, this.lens);
    renderer.autoClear = true;
    renderer.setRenderTarget(this.glow);
    renderer.render(this.postScene, this.lens);
  }

  private lookThroughGlass(hero: Hero, unproject: Matrix4): void {
    const { windshield: w, body } = hero, { glass, glassData: g } = this;
    const { right: r, up: u, fwd: f, position: p } = body;
    packTurn(body, w.origin, g, 0);
    g[0]! += p.x; g[1]! += p.y; g[2]! += p.z; g[3] = hero.flow;
    packTurn(body, w.x, g, 4);
    packTurn(body, w.y, g, 8);
    w.wipers[0].toArray(g, 12);
    w.wipers[1].toArray(g, 16);
    glass.uAhead.value.set(r.x, u.x, f.x, r.y, u.y, f.y, r.z, u.z, f.z);
    glass.uUnproject.value.copy(unproject);
  }
}

function packTurn({ right: r, up: u, fwd: f }: Hero['body'], v: Vector3, g: Float32Array, o: number): void {
  g[o] = r.x * v.x + u.x * v.y - f.x * v.z;
  g[o + 1] = r.y * v.x + u.y * v.y - f.y * v.z;
  g[o + 2] = r.z * v.x + u.z * v.y - f.z * v.z;
}
