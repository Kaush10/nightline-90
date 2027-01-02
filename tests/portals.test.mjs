import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { build } from 'vite';
import { buildPortal, leaks, PORTALS } from '../scripts/portals.mjs';

async function bundle(platform) {
  vi.stubEnv('VITE_PLATFORM', platform);
  const { output } = await build({ logLevel: 'error', build: { write: false } });
  return output.filter(({ fileName }) => /\.(?:html|js|css)$/.test(fileName)).map(({ fileName, code, source }) => ({ name: fileName, text: code ?? String(source) }));
}
const all = (files) => files.map(({ text }) => text).join('\n');

afterEach(() => void vi.unstubAllEnvs());

describe.each(Object.keys(PORTALS))('the %s build', (platform) => {
  let files;
  beforeAll(async () => { files = await bundle(platform); }, 60_000);

  it('has no outside link, no account and no path from the root of the site', () => {
    expect(files.map(({ name }) => name)).toContain('index.html');
    expect(files.flatMap(({ name, text }) => leaks(platform, name, text))).toEqual([]);
  });

  it('carries the SDK of its own portal and of no other', () => {
    const text = all(files);
    for (const [portal, [sdk]] of Object.entries(PORTALS)) if (sdk) expect(text.includes(sdk), portal).toBe(portal === platform);
    expect(text.includes('2× credits')).toBe(PORTALS[platform].length > 0);
  });
});

it('leaves the web build its account and its share card, and brings it no ads', async () => {
  const text = all(await bundle('web'));
  for (const kept of ['https://kslop-api.kaushrajesh.com', '<link rel="canonical" href="https://kaushrajesh.com/nightline-90/">', 'og:image']) expect(text).toContain(kept);
  expect(text).not.toMatch(/crazygames|poki|2× credits|rewarded/i);
}, 60_000);

it('zips the game with its page on top, and leaves no zip behind once a build leads off the portal', async () => {
  vi.stubEnv('VITE_PLATFORM', 'poki');
  const root = await mkdtemp(join(tmpdir(), 'nightline-zip-')), allowed = PORTALS.poki;
  try {
    const { zip } = await buildPortal('poki', root);
    expect(Object.keys(unzipSync(await readFile(zip)))).toEqual(expect.arrayContaining(['index.html', 'models/cars/gt90.glb']));
    PORTALS.poki = [];
    await expect(buildPortal('poki', root)).rejects.toThrow(allowed[0]);
    expect(await readdir(root)).toEqual(['poki']);
  } finally {
    PORTALS.poki = allowed;
    await rm(root, { recursive: true });
  }
}, 60_000);

it('builds for no platform it has not heard of', async () => {
  await expect(bundle('newgrounds')).rejects.toThrow('newgrounds');
});

it.each([
  ['a link', '<a href="https://example.com/more">', 'https://example.com/more'],
  ['a link that borrows the protocol', 'fetch("//cdn.example.com/a.js")', '//cdn.example.com/a.js'],
  ['the SDK of another portal', 'x="https://game-cdn.poki.com/scripts/v2/poki-sdk.js"', 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js'],
  ['a sign-in button', '<button>Sign in</button>', 'Sign in'],
  ['a file at the root of the site', '<script src="/assets/a.js">', 'src="/assets/a.js"'],
])('finds %s', (_, text, hit) => {
  expect(leaks('crazygames', 'index.html', text)).toEqual([`index.html: ${hit}`]);
});

it('lets an SVG name its namespace', () => {
  expect(leaks('itch', 'icon.svg', '<svg xmlns="http://www.w3.org/2000/svg">')).toEqual([]);
});
