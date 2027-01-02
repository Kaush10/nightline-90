import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { zipSync } from 'three/addons/libs/fflate.module.js';
import { build } from 'vite';

export const PORTALS = {
  'crazygames-basic': [],
  crazygames: ['https://sdk.crazygames.com/crazygames-sdk-v3.js'],
  poki: ['https://game-cdn.poki.com/scripts/v2/poki-sdk.js'],
  itch: [],
};

const SHARE_CARD = 'og.jpg';
const SHARE_TAGS = /^<(?:link rel="canonical"|meta (?:property="og:|name="twitter:)).*\n/gm;
const URLS = /(?:https?:|(?<=["'`(=]))\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`<>)\\]*/gi;
const NAMESPACE = /^https?:\/\/www\.w3\.org\//;
const ACCOUNT = /kslop|kaushrajesh|sign[ -]?in\b|log[ -]?in\b/gi;
const ROOTED = /\b(?:src|href)="\/[^"]*"/g;
const TEXT = /\.(?:html|js|css|svg|webmanifest|json)$/;

export const forPortal = (platform) => platform !== 'web' && {
  name: 'for-portal',
  transformIndexHtml: (html) => html.replace(SHARE_TAGS, ''),
  writeBundle: ({ dir }) => rm(join(dir, SHARE_CARD), { force: true }),
};

export function leaks(platform, name, text) {
  const found = [...text.match(URLS) ?? [], ...text.match(ACCOUNT) ?? [], ...text.match(ROOTED) ?? []];
  return found.filter((hit) => !NAMESPACE.test(hit) && !PORTALS[platform].includes(hit)).map((hit) => `${name}: ${hit}`);
}

export async function buildPortal(platform, root = 'dist-portal') {
  if (!Object.hasOwn(PORTALS, platform)) throw new Error(`Choose ${Object.keys(PORTALS).join(', ')}`);
  const outDir = join(root, platform), zip = join(root, `nightline-90-${platform}.zip`);
  process.env.VITE_PLATFORM = platform;
  await rm(zip, { force: true });
  await build({ logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const files = {}, found = [];
  for (const entry of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), name = path.slice(outDir.length + 1), bytes = await readFile(path);
    files[name] = bytes;
    if (TEXT.test(name)) found.push(...leaks(platform, name, bytes.toString()));
  }
  if (found.length) throw new Error(`The ${platform} build leads off the portal:\n${found.join('\n')}`);
  await mkdir(root, { recursive: true });
  const packed = zipSync(files, { level: 9 });
  await writeFile(zip, packed);
  const size = Object.values(files).reduce((sum, { length }) => sum + length, 0);
  return { outDir, zip, files: Object.keys(files).length, size, packed: packed.length };
}
