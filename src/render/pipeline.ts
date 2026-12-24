import {
  BufferAttribute, BufferGeometry, DoubleSide, GLSL3, HalfFloatType, LinearFilter, Matrix4, Mesh, OrthographicCamera, type PerspectiveCamera, RGBAFormat, RGBFormat, RawShaderMaterial, Scene, UnsignedInt101111Type, Vector2, Vector3,
  Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { Hero } from './hero';
import { shader } from './shaders';

const BLOOM_LEVELS = 5;

/** Only the world needs alpha, for wetness. Everything after it fits in half the memory. */
const target = (w: number, h: number, samples = 0, depth = false, alpha = false) => new WebGLRenderTarget(w, h, {
  type: alpha ? HalfFloatType : UnsignedInt101111Type, format: alpha ? RGBAFormat : RGBFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples, depthBuffer: depth, generateMipmaps: false,
  resolveDepthBuffer: false, storeMultisampledDepthBuffer: false,
});

/** World into a multisampled float buffer, rain on the windshield if inside, bloom, then film. */
export class Pipeline {
  readonly rush = { value: 0 };
  readonly shock = { value: 0 };
  readonly fade = { value: 1 };
  /** How wet the windshield is: 1 in the storm, 0 after a while under a roof. */
  readonly soaked = { value: 1 };
  private world = target(4, 4, 0, true, true);
  private cabin = target(4, 4);
  private readonly cabinParts: { mesh: Hero['interior'][number]; finish: RawShaderMaterial; copy: RawShaderMaterial }[] = [];
  private readonly down: WebGLRenderTarget[] = Array.from({ length: BLOOM_LEVELS }, () => target(4, 4));
  private readonly scene = new Scene();
  private readonly quad: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly lens = new OrthographicCamera();
  private readonly source = { value: null as unknown };
  private readonly texel = { value: new Vector2() };
  private readonly first = { value: 0 };
  private readonly gain = { value: 1 };
  private readonly soft = { value: null as unknown };
  private readonly aspect = { value: 1 };
  private readonly downPass: RawShaderMaterial;
  private readonly upPass: RawShaderMaterial;
  readonly windshield: Mesh;
  private readonly filmPass: RawShaderMaterial;
  private readonly glass = {
    uUnproject: { value: new Matrix4() }, uGlassOrigin: { value: new Vector3() }, uGlassX: { value: new Vector3() }, uGlassY: { value: new Vector3() },
    uWiperA: { value: new Vector4() }, uWiperB: { value: new Vector4() }, uStroke: { value: 0 }, uStrokeTime: { value: 1 }, uFlow: { value: 0 }, uSoaked: this.soaked,
  };

  constructor(private readonly renderer: WebGLRenderer) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (frag: string, uniforms: Parameters<typeof shader>[0]['uniforms'], add = false, depthTest = false) =>
      shader({ vert: 'post', frag, uniforms, blend: add ? 'add' : 'opaque', depthTest, depthWrite: false });
    this.downPass = pass('down', { uSource: this.source, uTexel: this.texel, uFirst: this.first });
    this.upPass = pass('up', { uSource: this.source, uTexel: this.texel, uGain: this.gain }, true);
    this.windshield = new Mesh(triangle, pass('glass', { uScene: this.source, uBlur: this.soft, ...this.glass }, false, true));
    this.windshield.frustumCulled = false;
    this.windshield.renderOrder = 100;
    this.windshield.visible = false;
    this.filmPass = pass('composite', {
      uScene: this.source, uBloom: this.soft, uBloomGain: { value: 0.096 }, uExposure: { value: 1.21 }, uRush: this.rush, uShock: this.shock, uFadeOut: this.fade, uAspect: this.aspect,
    });
    this.quad = new Mesh(triangle, this.filmPass);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Resize every buffer to the drawing size in pixels. */
  resize(width: number, height: number, samples: number): void {
    if (this.world.width === width && this.world.height === height && this.world.samples === samples) return;
    this.world.dispose();
    this.cabin.dispose();
    this.world = target(width, height, samples, true, true);
    this.cabin = target(width, height, 0, true);
    this.down.forEach((t, i) => t.setSize(Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1))));
    this.aspect.value = width / height;
  }

  render(world: Scene, camera: PerspectiveCamera, interior: Scene | null, hero: Hero, unproject: Matrix4): void {
    const { renderer } = this;
    renderer.setRenderTarget(this.world);
    // The dashboard and the street share depth, shading and one MSAA resolve.
    renderer.render(world, camera);
    let picture = this.world;
    if (interior) {
      if (!this.cabinParts.length) this.prepareCabin(hero);
      this.lookThroughGlass(hero, unproject);
      // A wide filter straight into the eighth-size target for defocused glass.
      this.source.value = this.world.texture;
      this.texel.value.set(2 / this.world.width, 2 / this.world.height);
      this.first.value = 0;
      this.pass(this.downPass, this.down[2]!);
      renderer.setRenderTarget(this.cabin);
      this.source.value = this.world.texture;
      this.soft.value = this.down[2]!.texture;
      // Reuse the antialiased interior pixels. Its silhouette depth-rejects
      // the expensive glass shader, including behind the mirror and A pillars.
      for (const part of this.cabinParts) part.mesh.material = part.copy;
      this.windshield.visible = true;
      renderer.render(interior, camera);
      this.windshield.visible = false;
      for (const part of this.cabinParts) part.mesh.material = part.finish;
      picture = this.cabin;
    }
    this.bloom(picture);
    this.source.value = picture.texture;
    this.soft.value = this.down[0]!.texture;
    this.pass(this.filmPass, null);
  }

  private prepareCabin(hero: Hero): void {
    for (const mesh of hero.interior) {
      const finish = mesh.material;
      const copy = new RawShaderMaterial({
        glslVersion: GLSL3, side: DoubleSide, forceSinglePass: true,
        uniforms: { uModel: finish.uniforms.uModel!, uScene: this.source },
        vertexShader: `in vec3 position;
          uniform mat4 projectionMatrix, viewMatrix, uModel;
          void main() {
            vec3 rel = (uModel * vec4(position, 1.)).xyz;
            gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.);
          }`,
        fragmentShader: `precision highp float;
          uniform highp sampler2D uScene;
          out vec4 outColor;
          void main() { outColor = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0); }`,
      });
      this.cabinParts.push({ mesh, finish, copy });
    }
  }

  private bloom(from: WebGLRenderTarget): void {
    let source = from;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const to = this.down[i]!;
      this.source.value = source.texture;
      this.texel.value.set(1 / source.width, 1 / source.height);
      this.first.value = i === 0 ? 1 : 0;
      this.pass(this.downPass, to);
      source = to;
    }

    this.renderer.autoClear = false;
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      const small = this.down[i]!;
      this.source.value = small.texture;
      this.texel.value.set(1 / small.width, 1 / small.height);
      this.gain.value = 0.86;
      this.pass(this.upPass, this.down[i - 1]!);
    }
    this.renderer.autoClear = true;
  }

  private pass(material: RawShaderMaterial, to: WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.lens);
  }

  private lookThroughGlass(hero: Hero, unproject: Matrix4): void {
    const { windshield: w, body, stroke, strokeTime } = hero, { glass } = this;
    turn(body, w.origin, glass.uGlassOrigin.value).add(body.position);
    turn(body, w.x, glass.uGlassX.value);
    turn(body, w.y, glass.uGlassY.value);
    glass.uWiperA.value.copy(w.wipers[0]);
    glass.uWiperB.value.copy(w.wipers[1]);
    glass.uUnproject.value.copy(unproject);
    glass.uStroke.value = stroke;
    glass.uStrokeTime.value = strokeTime;
    glass.uFlow.value = hero.flow;
  }
}

function turn(body: Hero['body'], v: Vector3, out: Vector3): Vector3 {
  return out.set(0, 0, 0).addScaledVector(body.right, v.x).addScaledVector(body.up, v.y).addScaledVector(body.fwd, -v.z);
}
