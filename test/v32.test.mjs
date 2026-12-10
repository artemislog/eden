// v3.2（2026-11-18）: 物語を足していく（続き・1ページの作り直し）、順番待ちの見える化。LLMとエンジンは呼ばない。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const temp = await mkdtemp(join(tmpdir(), 'eden-v32-'));
process.env.EDEN_PUBLIC_MANGA_DIR = join(temp, 'manga');
process.env.EDEN_PUBLIC_MODEL_SETTINGS = join(temp, 'model-settings.json');
process.env.EDEN_PUBLIC_ENGINE_URL = 'http://127.0.0.1:9';
const { storySoFar, continueRule, normalizeMore } = await import('../manga.mjs');
const { queueJob, studioQueue, studioJob } = await import('../studio.mjs');

const project = { title: '雨の預かりもの', logline: '少女が古い傘を受け取る', characters: [{ id: 'c1', name: '美咲', role: '高校生', look: '黒髪', tags: 'black hair', gender: 'girl', lora: { file: 'eden/x.safetensors', trigger: 'edn1' } }, { id: 'c2', name: '店主', role: '老人', look: '白髪', tags: 'old man', gender: 'boy' }],
  pages: [{ panels: [{ desc: '雨の港', dialogue: [], narration: '雨の夜。' }, { desc: '美咲が軒下に', dialogue: [{ who: 'c1', text: '傘忘れた' }] }] }, { panels: [{ desc: '店主が傘を渡す', dialogue: [{ who: 'c2', text: '預かりものだ' }] }] }] };

test('the writer gets the story so far: cast with ids, every page in order, and the latest pages when it grows long', () => {
  const s = storySoFar(project);
  assert.match(s, /c1=美咲/); assert.match(s, /1ページ: \(1\)雨の港 N:雨の夜。 \(2\)美咲が軒下に 「美咲:傘忘れた」/); assert.match(s, /2ページ: \(1\)店主が傘を渡す 「店主:預かりものだ」/);
  const long = { ...project, pages: Array.from({ length: 20 }, (_, i) => ({ panels: [{ desc: `${i + 1}ページ目の出来事`.repeat(60), dialogue: [] }] })) };
  const t = storySoFar(long); assert.match(t, /前半は省略/); assert.match(t, /20ページ目の出来事/); assert.doesNotMatch(t, /^1ページ:/m);
});
test('continue and redo rules keep the cast and the page numbers; secret stays unrestricted', () => {
  const more = continueRule(3, false, 4, 'continue'); assert.match(more, /4ページ目から6ページ目/); assert.match(more, /既にいる人物の id/); assert.match(more, /pages はちょうど3個/);
  const redo = continueRule(1, false, 2, 'redo'); assert.match(redo, /2ページ目だけを、新しく書き直す/);
  assert.doesNotMatch(continueRule(1, true, 2, 'continue'), /【安全】/);
});
test('new pages reuse existing people by id or name, add only genuinely new ones, and never touch LoRA settings', () => {
  const raw = { characters: [{ id: 'c1', name: '美咲' }, { id: 'n', name: '探偵', gender: 'boy', tags: 'trench coat' }],
    pages: [{ panels: [{ size: 'large', shot: 'wide', desc: '翌朝', tags: '1girl, morning', chars: ['美咲', 'n'], dialogue: [{ who: 'c1', text: 'おはよう' }, { who: 'n', text: 'やあ', kind: 'shout' }] }] }, { panels: [] }, { panels: [{ desc: '余分' }] }] };
  const { pages, added } = normalizeMore(raw, project, 2);
  assert.equal(pages.length, 1); assert.equal(added.length, 1); assert.deepEqual([added[0].id, added[0].name, added[0].gender], ['c3', '探偵', 'boy']);
  assert.deepEqual(pages[0].panels[0].chars, ['c1', 'c3']); assert.deepEqual(pages[0].panels[0].dialogue.map(d => d.who), ['c1', 'c3']);
  assert.equal(project.characters[0].lora.trigger, 'edn1'); assert.equal(pages[0].panels[0].image, null);
  assert.throws(() => normalizeMore({ pages: [] }, project, 1), /作れませんでした/);
});
test('the queue says what is waiting ahead, with labels and start times', async () => {
  let release; const gate = new Promise(r => { release = r; });
  const first = queueJob({ type: 'manga', label: '美咲 の学習' }, async () => { await gate; return {}; }).job;
  const second = queueJob({ type: 'manga', label: '続き1ページ' }, async () => ({})).job;
  await new Promise(r => setTimeout(r, 50));
  const q = studioQueue(); assert.deepEqual(q.map(x => x.label), ['美咲 の学習', '続き1ページ']); assert.equal(q[0].status, 'running'); assert.ok(q[0].startedAt); assert.equal(q[1].status, 'queued');
  release(); for (let i = 0; i < 20 && studioJob(second.id).status !== 'done'; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(studioJob(first.id).status, 'done'); assert.equal(studioQueue().length, 0);
  const ui = await readFile(new URL('../public/manga-ui.mjs', import.meta.url), 'utf8');
  assert.match(ui, /api\('studioQueue'\)/); assert.match(ui, /'物語を足す・作り直す'/); assert.match(ui, /mangaContinue/); assert.match(ui, /mangaRedoPage/); assert.match(ui, /3: '3ページ'/);
});
