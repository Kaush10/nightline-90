import {
  BufferAttribute, BufferGeometry, DepthTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix3, Matrix4, Mesh, OrthographicCamera, type PerspectiveCamera, RGBFormat, type RawShaderMaterial, Scene, UnsignedInt101111Type, Vector3,
  WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { Hero } from './hero';
import { shader, shared } from './shaders';

/** All colour targets fit HDR radiance into four bytes per pixel. */
const target = (w: number, h: number, samples = 0, depth = false) => new WebGLRenderTarget(w, h, {
  type: UnsignedInt101111Type, format: RGBFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples, depthBuffer: depth, generateMipmaps: false,
  resolveDepthBuffer: depth, storeMultisampledDepthBuffer: false,
});

/** World into a linear HDR buffer, its mirror image for the wet road, rain on the windshield if inside, bloom, then film. */
export class Pipeline {
  readonly postData = new Float32Array([0, 0, 0, 0, 0, 1.21, 1, 1, 0, 0, 0, 0]);
  readonly rush = { get value(): number { return this.data[3]!; }, set value(v: number) { this.data[3] = v; }, data: this.postData };
  readonly shock = { get value(): number { return this.data[4]!; }, set value(v: number) { this.data[4] = v; }, data: this.postData };
  /** The lens splits its colours for an instant on a hit: which way it was thrown, then how hard. */
  readonly impact = { value: new Vector3() };
  readonly fade = { get value(): number { return this.data[6]!; }, set value(v: number) { this.data[6] = v; }, data: this.postData };
  readonly exposure = { get value(): number { return this.data[5]!; }, set value(v: number) { this.data[5] = v; }, data: this.postData };
  private readonly streaks = target(4, 4);
  readonly roadLight = { value: this.streaks.texture };
  /** The road reads the previous frame's mirror at the same place on screen. */
  private readonly mirror = new WebGLRenderTarget(4, 4, {
    type: HalfFloatType, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false,
  });
  readonly roadMirror = { value: this.mirror.texture };
  private readonly previous = new Matrix4();
  private wasInside = false;
  private world = target(4, 4, 0, true);
  private readonly picture = target(4, 4);
  private readonly glow = target(4, 4);
  private readonly scatter = target(4, 4);
  private readonly postScene = new Scene();
  private readonly postQuad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly lens = new OrthographicCamera();
  private finalPass!: RawShaderMaterial;
  private readonly worldTex = { value: null as unknown };
  private readonly pictureTex = { value: this.picture.texture };
  private readonly glowTex = { value: this.glow.texture };
  private readonly scatterTex = { value: this.scatter.texture };
  private readonly worldDown = new Float32Array([0, 0, 0, 0]);
  private readonly pictureDown = new Float32Array([0, 0, 1, 0]);
  private readonly glowDown = new Float32Array([0, 0, 0, 0]);
  private readonly scatterDown = new Float32Array([0, 0, 0, 0]);
  private readonly downPicture: RawShaderMaterial;
  private readonly downGlow: RawShaderMaterial;
  private readonly downScatter: RawShaderMaterial;
  private readonly upPass: RawShaderMaterial;
  private readonly mirrorPass: RawShaderMaterial;
  private readonly glassPass: RawShaderMaterial;
  private readonly filmPass: RawShaderMaterial;
  private readonly depth = { value: null as DepthTexture | null };
  private readonly lensY = new Float64Array(1);
  private readonly mirrorData = new Float32Array(8);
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
    this.downPicture = pass('down', { uSource: this.worldTex, uDown: { value: this.worldDown } });
    this.downGlow = pass('down', { uSource: this.pictureTex, uDown: { value: this.pictureDown } });
    this.downScatter = pass('down', { uSource: this.glowTex, uDown: { value: this.glowDown } });
    this.upPass = pass('up', { uSource: this.scatterTex, uDown: { value: this.scatterDown } }, true);
    const film = {
      uScene: this.worldTex, uBloom: this.glowTex, uPost: { value: this.postData },
    };
    this.filmPass = this.finalPass = pass('composite', film);
    this.mirrorPass = pass('mirror', { uSoft: this.pictureTex, uDepth: this.depth, uMirror: { value: this.mirrorData } });
    this.glassPass = shader({
      vert: 'glass', frag: 'composite', defines: { WINDSHIELD: 1 },
      uniforms: { ...film, ...this.glass }, depthTest: false, depthWrite: false,
    });
    const noGroup = null as unknown as Parameters<WebGLRenderer['renderBufferDirect']>[5];
    this.postQuad = new Mesh(triangle, this.mirrorPass);
    this.postQuad.frustumCulled = this.postQuad.matrixAutoUpdate = this.postQuad.matrixWorldAutoUpdate = false;
    // Run every post-processing pass inside one renderer.render() call: downsample + bloom before mirrorPass,
    // let renderer.render() finish mirrorPass and generate mirror mipmaps, then composite to screen in onAfterRender.
    this.postQuad.onBeforeRender = () => {
      renderer.setRenderTarget(this.picture);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.downPicture, this.postQuad, noGroup);
      renderer.setRenderTarget(this.glow);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.downGlow, this.postQuad, noGroup);
      renderer.setRenderTarget(this.scatter);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.downScatter, this.postQuad, noGroup);
      renderer.setRenderTarget(this.glow);
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.upPass, this.postQuad, noGroup);
      renderer.setRenderTarget(this.mirror);
      renderer.clear();
    };
    this.postScene.onAfterRender = () => {
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.renderBufferDirect(this.lens, this.postScene, triangle, this.finalPass, this.postQuad, noGroup);
    };
    this.postScene.matrixWorldAutoUpdate = false;
    this.lens.matrixWorldAutoUpdate = false;
    this.lens.updateMatrixWorld();
    this.postScene.add(this.postQuad);
  }

  /** Switch to the main HDR world target and clear it, called right after light pillars finish drawing into streaks. */
  beginWorld(): void {
    this.renderer.setRenderTarget(this.world);
    this.renderer.clear();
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
    const qw = Math.max(1, width >> 2), qh = Math.max(1, height >> 2);
    const sw = Math.max(1, width >> 4), sh = Math.max(1, height >> 4);
    this.streaks.setSize(width >> 1, height >> 1);
    this.picture.setSize(qw, qh);
    this.mirror.setSize(qw, qh);
    this.glow.setSize(qw, qh);
    this.scatter.setSize(sw, sh);
    this.worldDown[0] = 1 / width; this.worldDown[1] = 1 / height;
    this.pictureDown[0] = 1 / qw; this.pictureDown[1] = 1 / qh;
    this.glowDown[0] = 1 / qw; this.glowDown[1] = 1 / qh;
    this.scatterDown[0] = 1 / sw; this.scatterDown[1] = 1 / sh;
    this.postData[7] = width / height;
  }

  render(world: Scene, camera: PerspectiveCamera, inside: boolean, hero: Hero, unproject: Matrix4): void {
    const { renderer } = this;
    // The mirror belongs to the last camera. Drop it on cuts, and fade
    // through fast photo orbits where the source leaves the screen.
    const a = camera.matrixWorld.elements, b = this.previous.elements;
    const facing = a[8]! * b[8]! + a[9]! * b[9]! + a[10]! * b[10]!;
    const dx = a[12]! - b[12]!, dy = a[13]! - b[13]!, dz = a[14]! - b[14]!;
    const moved = dx * dx + dy * dy + dz * dz;
    const tall = Math.tan(camera.fov * Math.PI / 360);
    const cut = inside !== this.wasInside || moved > 16 || Math.abs(tall - this.lensY[0]!) > .04;
    shared.uFrame.value[47] = cut ? 0 : Math.min(1, Math.max(0, (facing - .992) / .007));
    this.wasInside = inside;
    this.previous.copy(camera.matrixWorld);
    // Render light pillars first into streaks (order -100), then pillars.onAfterRender runs any
    // deferred probe face and switches to the HDR world target before the rest of world draws.
    renderer.autoClear = false;
    renderer.setRenderTarget(this.streaks);
    renderer.clear();
    renderer.render(world, camera);
    // One quarter-size copy feeds the bloom, the mirror and the wet glass.
    this.lensY[0] = tall;
    const up = hero.body.up, inv = camera.matrixWorldInverse.elements;
    const ux = inv[0]! * up.x + inv[4]! * up.y + inv[8]! * up.z;
    const uy = inv[1]! * up.x + inv[5]! * up.y + inv[9]! * up.z;
    const uz = inv[2]! * up.x + inv[6]! * up.y + inv[10]! * up.z;
    const invLen = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1);
    this.mirrorData[0] = ux * invLen; this.mirrorData[1] = uy * invLen; this.mirrorData[2] = uz * invLen;
    this.mirrorData[4] = tall * camera.aspect; this.mirrorData[5] = tall;
    const imp = this.impact.value;
    this.postData[0] = imp.x; this.postData[1] = imp.y; this.postData[2] = imp.z;
    if (inside) this.lookThroughGlass(hero, unproject);
    this.finalPass = inside ? this.glassPass : this.filmPass;
    renderer.setRenderTarget(this.mirror);
    renderer.render(this.postScene, this.lens);
    renderer.autoClear = true;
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
