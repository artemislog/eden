// Pre-grants microphone access for E.D.E.N. in its dedicated browser profile, so no
// permission prompt (and no unsupported command-line flag) is needed at launch.
// Usage: node seed-browser-profile.mjs <user-data-dir> <origin>
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const [dir, origin = 'http://127.0.0.1:4328'] = process.argv.slice(2);
if (!dir) throw Error('user-data-dir is required');
const file = join(dir, 'Default', 'Preferences');
let prefs = {};
try { prefs = JSON.parse(await readFile(file, 'utf8')); } catch {}
const exceptions = ((prefs.profile ??= {}).content_settings ??= {}).exceptions ??= {};
const key = `${origin},*`;
// Chrome stores last_modified as microseconds since 1601-01-01.
const now = String((Date.now() + 11644473600000) * 1000);
let changed = false;
for (const type of ['media_stream_mic', 'sound']) {
  const bucket = exceptions[type] ??= {};
  if (bucket[key]?.setting !== 1) { bucket[key] = {last_modified: now, setting: 1}; changed = true; }
}
if (changed) {
  await mkdir(join(dir, 'Default'), {recursive: true});
  await writeFile(file, JSON.stringify(prefs));
}
console.log(changed ? 'seeded' : 'already granted');
