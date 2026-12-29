import { expect, it } from 'vitest';
import highway from '../public/models/highway.glb?raw';
import { LIT } from '../src/world/layout';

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

it('has a light for every model that carries its own, and leaves the codes above them to the walls', () => {
  const solid = shaders['../src/render/glsl/solid.frag.glsl']!, { wall, trench, ...models } = LIT;
  const codes = Object.values(models);
  expect(new Set(codes).size).toBe(codes.length);
  expect(Math.max(...codes)).toBeLessThan(wall);
  for (const name of Object.keys(models)) expect(solid, name).toContain(`case LIT_${name.toUpperCase()}:`);
});

it('centres the cyan wash on the ribs all the way up each toll arch', () => {
  const { nodes } = JSON.parse(highway.slice(highway.indexOf('{'), highway.lastIndexOf('}', highway.indexOf('BIN\0')) + 1));
  const arch = nodes.find(({ name }: { name: string }) => name === 'toll_arch');
  const bulbs = arch.children.map((i: number) => nodes[i]).filter(({ name }: { name: string }) => name.startsWith('emit_cyan'));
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
