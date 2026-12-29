import { expect, it } from 'vitest';

const shaders = import.meta.glob<string>('../src/render/glsl/*.glsl', { eager: true, query: '?raw', import: 'default' });

/** The first two arguments of every smoothstep in a shader, as they are written. */
function edges(source: string): { line: number; low: string; high: string }[] {
  return [...source.matchAll(/\bsmoothstep\(/g)].map(({ index }) => {
    const parts = [''];
    for (let i = index + 'smoothstep('.length, depth = 0; depth >= 0; i++) {
      const c = source[i]!;
      depth += +(c === '(') - +(c === ')');
      if (c === ',' && depth === 0) parts.push('');
      else parts[parts.length - 1] += c;
    }
    return { line: source.slice(0, index).split('\n').length, low: parts[0]!, high: parts[1]! };
  });
}

/** What an edge comes to when everything the shader measures is 1. A vector goes by its first number. */
const at1 = (edge: string): number => Number(new Function(`return ${edge
  .replace(/\bfwidth\([^()]*\)/g, '1')
  .replace(/\bvec\d\(([^,()]*)[^()]*\)/g, '($1)')
  .replace(/[a-z_]\w*(\.[a-z]+)?/gi, '1')}`)());

// GLSL ES 3.00 leaves smoothstep undefined unless the first edge is below the second. To fall instead of rise, take it from 1.
it('every smoothstep in every shader runs from its low edge to its high one', () => {
  const wrong = Object.entries(shaders).flatMap(([file, source]) => edges(source)
    .filter(({ low, high }) => !(at1(low) < at1(high)))
    .map(({ line, low, high }) => `${file}:${line} smoothstep(${low},${high}, …)`));
  expect(wrong).toEqual([]);
});
