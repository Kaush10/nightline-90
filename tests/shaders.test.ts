import { expect, it } from 'vitest';
import highway from '../public/models/highway.glb?raw';
import { LOOKS } from '../src/render/garage';
import { LIGHT_LOOKS, LIGHT_STRIDE } from '../src/render/lightRecord';
import { shared } from '../src/render/shaders';
import { Works } from '../src/render/works';
import { BLINK, HAZARDS, WAVE } from '../src/world/hazards';
import { LIT } from '../src/world/layout';
import { Track } from '../src/world/track';

const { nodes }: { nodes: { name: string; children: number[]; translation: [number, number, number] }[] } = JSON.parse(highway.slice(highway.indexOf('{'), highway.lastIndexOf('}', highway.indexOf('BIN\0')) + 1));
const shaders = import.meta.glob<string>('../src/render/glsl/*.glsl', { eager: true, query: '?raw', import: 'default' });

it('keeps the runway chase off the two arrow trucks and the jet', () => {
  const solid = shaders['../src/render/glsl/solid.frag.glsl']!, common = shaders['../src/render/glsl/common.glsl']!;
  const flash = common.match(/float flasher\(float place\)\s*({[^}]+})/)![1];
  const gain = solid.match(/case FX_STROBE:\s*glow = vEmit.rgb \* ([^;]+)/)![1];
  const sample = new Function('vTint', 'uTime', 'step', 'fract', `function flasher(place) ${flash} return ${gain}`);
  const lit = (x: number, tick: number) => sample({ x }, tick / 120, (a: number, b: number) => +(b >= a), (v: number) => v - Math.floor(v));
  expect(lit(0, 55)).toBe(0);
  expect(lit(1, 5)).toBe(1);
  expect(lit(LIT.jet, 55)).toBe(0);
  expect(lit(-1, 55)).toBe(1);
  expect(lit(-19, 0)).toBe(1);
});

it('puts the colour of the high beams in the rain they light, as bright as it was', () => {
  const [, tint] = shaders['../src/render/glsl/headlight.glsl']!.match(/vec3 beamTint\(\) \{ return ([^}]+);/)!;
  const [, air] = shaders['../src/render/glsl/beam.frag.glsl']!.match(/outColor = vec4\((.+?) \* sum/)!;
  const vec3 = (r: number, g = r, b = r) => [r, g, b];
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i]! - v) * t);
  const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
  const beam = (uHeadPower: number): number[] => {
    const at = (code: string) => new Function('uHeadPower', 'vec3', 'mix', 'clamp', 'beamTint', `return ${code}`)(uHeadPower, vec3, mix, clamp, () => at(tint!));
    const [colour, gain = '1'] = air!.split(' * ');
    return at(colour!).map((v: number) => v * Number(gain));
  };
  const luma = ([r, g, b]: number[]) => .25 * r! + .65 * g! + .1 * b!;
  const low = beam(2), high = beam(10.25);
  expect(high[0]! / high[2]!).toBeGreaterThan(low[0]! / low[2]! + .4);
  expect(Math.abs(luma(high) / luma([1.08, .94, .72]) - 1)).toBeLessThan(.01);
});

it('has a light for every model that carries its own, and leaves the codes above them to the walls', () => {
  const solid = shaders['../src/render/glsl/solid.frag.glsl']!, { wall, trench, barrel, ...models } = LIT;
  const codes = [barrel, ...Object.values(models)];
  expect(new Set(codes).size).toBe(codes.length);
  expect(Math.max(...codes)).toBeLessThan(wall);
  for (const name of Object.keys(models)) expect(solid, name).toContain(`case LIT_${name.toUpperCase()}:`);
});

it('gives the frame one size in every shader, the size it is filled in at', () => {
  const sizes = Object.entries(shaders).flatMap(([file, source]) => [...source.matchAll(/uniform vec4 uFrame\[(\d+)\]/g)].map(([, size]) => [file, Number(size)]));
  expect(sizes.length).toBeGreaterThan(1);
  expect(sizes).toEqual(sizes.map(([file]) => [file, shared.uFrame.value.length / 4]));
});

it('keeps a red lamp red however bright it is, and leaves a white one alone', () => {
  const [, body] = shaders['../src/render/glsl/common.glsl']!.match(/vec3 lens\(vec3 c\) \{([^}]+)\}/)!;
  const smoothstep = (low: number, high: number, x: number) => { const t = Math.min(1, Math.max(0, (x - low) / (high - low))); return t * t * (3 - 2 * t); };
  const gain = new Function('r', 'g', 'b', 'smoothstep', 'mix', `const { min, max, log } = Math, c = { r, g, b }; ${body!.replaceAll('float ', 'const ').replace('return c * ', 'return ')}`);
  const lens = (r: number, g: number, b: number): number => gain(r, g, b, smoothstep, (x: number, y: number, a: number) => x + (y - x) * a);
  let was = 0;
  for (let power = .1; power < 40; power *= 1.3) {
    const red = power * lens(power, .02 * power, .01 * power);
    expect(red).toBeGreaterThan(was);
    expect(red).toBeLessThan(2.2);
    was = red;
    expect(lens(power, .95 * power, .8 * power)).toBe(1);
  }
});

it('gives the wet road back what the lens took from a coloured lamp, and nothing to the rest', () => {
  const [, body] = shaders['../src/render/glsl/mirror.frag.glsl']!.match(/vec3 lamplight\(vec3 c\) \{([^}]+)\}/)!;
  const smoothstep = (low: number, high: number, x: number) => { const t = Math.min(1, Math.max(0, (x - low) / (high - low))); return t * t * (3 - 2 * t); };
  const lamplight = new Function('r', 'g', 'b', 'smoothstep', 'channel = r', `const { min, max } = Math, c = { r, g, b }; ${body!.replaceAll('float ', 'const ').replace('c * ', 'channel * ').replace('vec3(5.)', '5.')}`);
  // A tail lamp on the screen, the thin light bar of our own car, a street lamp and one far too bright.
  expect(lamplight(1.6, .03, .02, smoothstep)).toBe(5);
  expect(lamplight(.6, .02, .02, smoothstep)).toBeCloseTo(.6, 5);
  expect(lamplight(3, 2.9, 2.6, smoothstep)).toBeCloseTo(3, 5);
  expect(lamplight(40, 38, 30, smoothstep)).toBe(5);
  // At the cap a reflected arrow board is still amber.
  expect(lamplight(4.25, 1.8, .075, smoothstep, 1.8)).toBeCloseTo(5 * 1.8 / 4.25, 5);
});

it('rounds a barrel off by lighting its sides less than its middle, by street lamps and by our own, and leaves the paint on bridges alone', () => {
  const solid = shaders['../src/render/glsl/solid.frag.glsl']!, sq = (x: number) => x * x;
  const [, drum, lamps] = solid.match(/if \((.+)\) lit \*= mix\(1\., (.+), retro\);/)!, [, back, own] = solid.match(/back = head .+ \* (smoothstep\(.+?, facingUs\));\s+color \+= (.+) \* beamTint\(\);/)!;
  const smoothstep = (low: number, high: number, x: number) => { const t = Math.min(1, Math.max(0, (x - low) / (high - low))); return t * t * (3 - 2 * t); };
  const street = new Function('facing', 'sq', `const { max } = Math, N = 0, V = 0, dot = () => facing; return ${lamps}`);
  const ours = new Function('facingUs', 'smoothstep', `const { max } = Math, diffuse = 1, base = 1, retro = 1, head = 1, back = 7 * ${back}; return ${own}`);
  // Four fifths of the way out to the edge of a drum it has turned 53 degrees from the eye.
  for (const light of [(facing: number) => street(facing, sq), (facing: number) => ours(facing, smoothstep)]) {
    expect(light(.6) / light(1)).toBeLessThan(.7);
    expect(light(1)).toBeGreaterThan(1);
  }
  const rounded = new Function('vTint', 'LIT_FLARE', 'LIT_BARREL', `const float = Number; return ${drum}`);
  expect(Object.entries({ plain: 0, ...LIT }).filter(([, x]) => rounded({ x }, LIT.flare, LIT.barrel)).map(([name]) => name)).toEqual(['flare', 'taper', 'barrel']);
});

it('lights the lens on each barrel of the taper in time with the lamp over it', () => {
  const [, beat, lit] = shaders['../src/render/glsl/solid.frag.glsl']!.match(/case LIT_TAPER: \{\s*float beat = (.+), lit = (.+);\n/)!;
  const lens = new Function('uTime', 'vTint', 'WORKS_WAVE', 'WORKS_BLINK', `const { pow, max } = Math, fract = (x) => x - Math.floor(x), beat = ${beat}; return ${lit}`);
  const track = new Track(), out = new Float32Array(LIGHT_STRIDE);
  for (const barrel of HAZARDS.filter(({ lamp }) => typeof lamp === 'number').slice(0, 12)) {
    const works = new Works(track);
    HAZARDS.forEach((other, i) => { if (other !== barrel) works.knock(i); });
    for (let time = 0; time < 2; time += .07) {
      expect(works.write(barrel.s, 1, time, out, 0)).toBe(1);
      const power = out[4]! / LIGHT_LOOKS.turn_l!.color[0];
      const phase = Math.fround(LIT.taper + Number(barrel.lamp)) - LIT.taper;
      expect(power).toBeCloseTo(.3 + 6 * lens(time, { y: phase }, WAVE, BLINK), 4);
    }
  }
});

it.each([[2104, 6000], [2122, 800]] as const)('starts the taper flash at %i m on tick %i with its packed lens', (s, ticks) => {
  const works = new Works(new Track()), out = new Float32Array(LIGHT_STRIDE);
  HAZARDS.forEach((barrel, i) => { if (barrel.s !== s) works.knock(i); });
  let time = 0;
  for (let i = 0; i < ticks; i++) time += 1 / 120;
  expect(works.write(s, 1, time, out, 0)).toBe(1);
  expect(out[4]! / LIGHT_LOOKS.turn_l!.color[0]).toBeCloseTo(6.3, 3);
});

it('brings the glow of a flare forward of the road and the wall without changing its size on the screen, and leaves the exhausts where they are', () => {
  const [, laid, shrink] = shaders['../src/render/glsl/lights.vert.glsl']!.match(/laid = ([^;]+);\s*radius \*= ([^;]+);/)!;
  const glow = new Function('h', 'dist', `const { min } = Math, laid = ${laid}; return { laid, size: (${shrink}) * dist / (dist - laid) }`);
  for (const dist of [2, 12, 60, 400]) {
    expect(glow(.22, dist)).toEqual({ laid: Math.min(10, dist / 2), size: expect.closeTo(1, 10) });
    for (const h of [.7, ...Object.values(LOOKS).flatMap(({ pipes }) => pipes.map((pipe) => pipe[1]))]) expect(glow(h, dist)).toEqual({ laid: 0, size: 1 });
  }
});

it('keeps the centre of a flare lit when the bumper camera is downhill from it', () => {
  const [, fade] = shaders['../src/render/glsl/lights.vert.glsl']!.match(/vUv = corner;([\s\S]+?vAbove = [^;]+;)/)!;
  const centre = new Function('at', 'iFoot', 'h', 'laid', `
    const { min, max } = Math, clamp = (x, a, b) => min(b, max(a, x));
    const corner = { x: 0, y: 0 }, viewMatrix = [[], [0, 1]], radius = 1;
    let vAbove; ${fade!.replaceAll('float ', 'let ')} return vAbove;
  `);
  // At 5828 m in the outside lane, the flare 39 m ahead comes 10 m towards the camera and drops 35 cm.
  expect(centre({ y: .22 - .35 }, { y: 0 }, .22, 10)).toBeGreaterThanOrEqual(1);
});

it('keeps the red clearance lenses steady when a truck brakes', () => {
  const [, gain] = shaders['../src/render/glsl/solid.frag.glsl']!.match(/case FX_TAIL: glow = vEmit.rgb \* ([^;]+);/)!;
  const tail = new Function('y', 'brake', `const vState = { x: brake, w: 1 }, vLocal = { y }; return ${gain}`);
  expect(tail(3.45, 1)).toBe(tail(3.45, 0));
  expect(tail(.65, 1)).toBeGreaterThan(tail(.65, 0));
});

it('puts our own flank on the inboard edge of both door mirrors', () => {
  const source = shaders['../src/render/glsl/solid.frag.glsl']!;
  const [, start] = source.match(/vec3 rearView\(\) \{([\s\S]*?)vec2 q =/)!;
  const [, mask] = source.match(/float flank = (.+? \+ \.425 .+?);/)!;
  const flank = new Function('x', 'u', `const vLocal = { x }, vUv = { x: u, y: 0 }, { abs, sign } = Math;
    ${start!.replace('float ', 'const ').replace('vec2 ', 'const ')} return ${mask}`);
  // Both lenses use the same UVs on mirrored geometry. U increases outwards.
  for (const x of [-1, 1]) {
    expect(flank(x, -.5)).toBeLessThan(0);
    expect(flank(x, .5)).toBeGreaterThan(0);
  }
});

it('meets the same curved wall that cuts off the road in the mirror', () => {
  const source = shaders['../src/render/glsl/solid.frag.glsl']!;
  const [, wall] = source.match(/float wall = (.+?);/)!;
  const [, hit] = source.match(/float wallHit\(.+?\) (\{[^}]+\})/)!;
  const distance = new Function('look', 'uEdges', `const { min, sign, sqrt, abs } = Math, side = 0;
    function wallHit(edge, slope) ${hit!.replaceAll('float ', 'const ')} return ${wall};`);
  // Upper Wacker, 20923 m. A straight ray reaches the inside of the bend first.
  expect(distance({ x: 0 }, { x: -1.3, y: 7.35, z: .002816 })).toBeCloseTo(30.39, 1);
  expect(distance({ x: .2 }, { x: -1.3, y: 7.35, z: 0 })).toBeCloseTo(36.75, 2);
});

it('lights each sign over the road from the three lamps on its rail', () => {
  const sign = nodes.find(({ name }) => name === 'sign_large')!, lamps = sign.children.map((i) => nodes[i]!).filter(({ name }) => name.startsWith('emit_led'));
  const [, ...pools] = shaders['../src/render/glsl/solid.frag.glsl']!.match(/beside = vLocal\.x \+ vec3\((.+), (.+), (.+)\), pool/)!;
  expect(lamps.map(({ translation: [x] }) => x)).toEqual(pools.map((pool) => expect.closeTo(-Number(pool), 5)));
});

it('centres the cyan wash on the ribs all the way up each toll arch', () => {
  const arch = nodes.find(({ name }) => name === 'toll_arch')!;
  const bulbs = arch.children.map((i) => nodes[i]!).filter(({ name }) => name.startsWith('emit_cyan'));
  expect(bulbs).toHaveLength(10);
  const curve = shaders['../src/render/glsl/solid.frag.glsl']!.match(/float arch = ([^;]+);/)![1];
  const sample = new Function('p', 'h', `const { pow, abs, max, sqrt } = Math; return ${curve}`);
  for (const { translation: [x, h] } of bulbs) expect(sample({ x }, h)).toBeCloseTo(1, 2);
});

it('keeps the Oasis ceiling above the full height of the leaning glass', () => {
  const roof = shaders['../src/render/glsl/solid.frag.glsl']!.match(/float roof = (.+?), back =/)![1];
  const hit = new Function('uv', 'ray', `const max = Math.max; return ${roof}`);
  // The window rises from 8.05 to 12.8 m and leans out by 90 cm. UVs measure distance along it.
  expect(hit({ y: Math.hypot(12.8 - 8.05, .9) }, { y: .08 })).toBeGreaterThanOrEqual(0);
});

/** The first two arguments of every smoothstep in a shader, as they are written. */
function edges(source: string): { line: number; low: string; high: string }[] {
  source = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
  return [...source.matchAll(/\bsmoothstep\s*\(/g)].map(({ 0: call, index }) => {
    const parts = [''];
    for (let i = index + call.length, depth = 0; i < source.length && parts.length < 3; i++) {
      const c = source[i]!;
      depth += +(c === '(') - +(c === ')');
      if (c === ',' && depth === 0) parts.push('');
      else parts[parts.length - 1] += c;
    }
    return { line: source.slice(0, index).split('\n').length, low: parts[0]!.trim(), high: parts[1]!.trim() };
  });
}

/** Probe both lanes of vec2 edges at zero and one. Filter widths and dial radii stay positive. */
function ordered({ low, high }: { low: string; high: string }): boolean {
  const evaluate = (edge: string) => {
    const expression = edge.replace(/\b[a-z_]\w*(?:\.[a-z]+)?/gi, name => {
      if (['min', 'max', 'abs'].includes(name)) return 'Math.' + name;
      if (name === 'vec2' || name === 'fwidth') return name;
      return ['aa', 'fine', 'footprint.x', 'k', 'penumbra', 'w', 'y'].includes(name) ? '1' : 'x';
    });
    return new Function('x', 'vec2', 'fwidth', `return (${expression})`);
  };
  const a = evaluate(low), b = evaluate(high);
  for (const x of [0, 1]) for (const lane of [0, 1]) {
    const vec2 = (u: number, v = u) => lane ? v : u;
    if (!(a(x, vec2, Math.abs) < b(x, vec2, Math.abs))) return false;
  }
  return true;
}

it('checks spaced and multiline calls with signed and nested edges', () => {
  const source = 'smoothstep (\n  min(-.5, max(a, b)),\n  -.75, x)';
  const calls = edges(source);
  expect(calls).toHaveLength(1);
  expect(ordered(calls[0]!)).toBe(false);
  expect(ordered({ low: '0.', high: 'gain' })).toBe(false);
  expect(ordered({ low: 'vec2(0.)', high: 'vec2(.07, -.1)' })).toBe(false);
});

// GLSL ES 3.00 leaves smoothstep undefined unless the first edge is below the second. To fall instead of rise, take it from 1.
it('every smoothstep in every shader runs from its low edge to its high one', () => {
  const wrong = Object.entries(shaders).flatMap(([file, source]) => edges(source)
    .filter(call => !ordered(call))
    .map(({ line, low, high }) => `${file}:${line} smoothstep(${low},${high}, …)`));
  expect(wrong).toEqual([]);
});
