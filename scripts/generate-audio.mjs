/**
 * Generate the sound stems listed in src/audio/stems.json with the ElevenLabs sound effects API.
 *
 *   npm run audio                   make the stems that are missing
 *   npm run audio -- wreck jet      remake just these
 *
 * Runs offline only. The key comes from the file ELEVENLABS_API_KEY_FILE names, else an
 * elevenlabs.key one folder down in the local app data, else ELEVENLABS_API_KEY. It goes into one
 * request header and is never written anywhere.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = join(root, 'public', 'audio');
const stems = JSON.parse(readFileSync(join(root, 'src', 'audio', 'stems.json'), 'utf8'));

function readKey() {
  const { ELEVENLABS_API_KEY_FILE: named, LOCALAPPDATA: appData } = process.env;
  const file = [named, ...(appData ? readdirSync(appData).map((dir) => join(appData, dir, 'elevenlabs.key')) : [])].find((f) => f && existsSync(f));
  const key = (file ? readFileSync(file, 'utf8') : (process.env.ELEVENLABS_API_KEY ?? '')).trim();
  if (!key) throw new Error('No ElevenLabs key found. Set ELEVENLABS_API_KEY or ELEVENLABS_API_KEY_FILE.');
  return key;
}

async function make(name, key) {
  const { prompt, seconds, influence, loop } = stems[name];
  const response = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ text: prompt, duration_seconds: seconds, prompt_influence: influence, loop, model_id: 'eleven_text_to_sound_v2' }),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(`${name}: HTTP ${response.status} ${problem?.detail?.status ?? ''}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(join(out, `${name}.mp3`), bytes);
  console.log(`${name.padEnd(14)} ${(bytes.length / 1024).toFixed(0)} KiB`);
}

const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !(name in stems));
if (unknown.length) throw new Error(`Unknown stems: ${unknown.join(', ')}`);
const todo = asked.length ? asked : Object.keys(stems).filter((name) => !existsSync(join(out, `${name}.mp3`)));
if (!todo.length) {
  console.log('Every stem already exists.');
} else {
  mkdirSync(out, { recursive: true });
  const key = readKey(), queue = [...todo], failures = [];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) await make(name, key).catch((error) => failures.push(error.message));
  }));
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
