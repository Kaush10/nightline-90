// Builds public/models/*.glb from the Blender scripts in assets/blender.
// Usage: npm run models [-- kit ...] [--only asset,asset] [--preview dir]
import { existsSync, readdirSync } from 'node:fs';
import { exec, withSlot } from './gate.mjs';

const args = process.argv.slice(2);
const take = (flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? [] : args.splice(i, 2);
};
const pass = [...take('--only'), ...take('--preview')];
const blender = process.env.BLENDER ?? 'blender';
const kits = args.length ? args : readdirSync('assets/blender').filter((f) => f.startsWith('kit_')).map((f) => f.slice(4, -3));

await Promise.all(kits.map((kit) => {
  const script = `assets/blender/kit_${kit}.py`;
  if (!existsSync(script)) throw new Error(`No kit script ${script}`);
  return withSlot(() => exec(
    blender,
    ['--background', '--factory-startup', '--threads', '4', '--python-exit-code', '1', '--python', script, '--', ...pass],
    { shell: !blender.endsWith('.exe') },
  ));
}));
