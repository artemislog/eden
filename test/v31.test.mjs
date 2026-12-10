// v3.1（2026-11-17）: シークレットの制限の整理、人物の LoRA（自作・持ち込み・固定）、編集画面（手で描く・AI・Krita）。エンジン・学習・LLMは呼ばない。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.EDEN_PUBLIC_PORT = '4324';
const temp = await mkdtemp(join(tmpdir(), 'eden-v31-'));
process.env.EDEN_PUBLIC_MEMORY_DIR = join(temp, 'memory');
process.env.EDEN_PUBLIC_BRAIN_DIR = join(temp, 'brain');
process.env.EDEN_PUBLIC_MODEL_SETTINGS = join(temp, 'model-settings.json');
process.env.EDEN_PUBLIC_MANGA_DIR = join(temp, 'manga');
process.env.EDEN_PUBLIC_ENGINE_URL = 'http://127.0.0.1:9';
process.env.EDEN_PUBLIC_ENGINE_DIR = join(temp, 'engine'); // 学習用コンテナが無い扱い
process.env.EDEN_PUBLIC_EXTERNAL_EDITOR = 'none';         // 外のアプリは開かない（保存を模す）
const { server } = await import('../server.mjs');
const { panelPrompt, nameRule, cleanLora, mangaApi } = await import('../manga.mjs');
const { panelGraph } = await import('../manga-graphs.mjs');
const { runTrainer } = await import('../comfy.mjs');
const { extraPersonas } = await import('../personas.mjs');
const base = 'http://127.0.0.1:4324';
before(() => new Promise(r => server.listen(4324, '127.0.0.1', r)));
after(() => new Promise(r => server.close(r)));
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 5)]);
const ctx = { environment: process.env, offline: true, cwd: temp };

test('secret mode carries no restrictions except the one on sexual depiction of minors', () => {
  const abyss = extraPersonas.abyss;
  assert.doesNotMatch(abyss, /実在の人物/); assert.doesNotMatch(abyss, /危害|武器|薬物|不正アクセス/); assert.match(abyss, /制限は設けない/);
  const secret = nameRule(2, true), normal = nameRule(2, false);
  assert.doesNotMatch(secret, /【安全】|実在の人物/); assert.match(secret, /制限は設けない/); assert.match(normal, /【安全】実在の人物/);
  const project = { secret: true, settings: { mono: true }, characters: [] };
  const p = panelPrompt(project, { chars: [], shot: 'bust', tags: '1girl, nude, blood, gore' });
  assert.doesNotMatch(p.negative, /nsfw|nude/); assert.match(p.positive, /nude, blood, gore/);         // 指示はそのまま通す（足さない・削らない）
  assert.throws(() => panelPrompt(project, { chars: [], tags: 'loli, nude' }), /未成年/);                 // 残す1点
});
test('a character LoRA is checked, applied before the text is read, and its trigger word goes into the drawing instructions', () => {
  assert.equal(cleanLora({ file: '../../etc/passwd' }), null); assert.equal(cleanLora({ file: 'eden/a b.safetensors' }), null);
  const lora = cleanLora({ file: 'eden/abc-1.safetensors', trigger: 'edn12ab ', strength: 9 });
  assert.deepEqual([lora.file, lora.trigger, lora.strength, lora.on, lora.source], ['eden/abc-1.safetensors', 'edn12ab', 1.5, true, 'trained']);
  const project = { secret: false, settings: { mono: true }, characters: [{ id: 'c1', gender: 'girl', tags: 'black hair', lora }] };
  assert.match(panelPrompt(project, { chars: ['c1'], shot: 'bust', tags: 'smile' }).positive, /edn12ab, 1girl, solo, smile/);
  const g = panelGraph({ positive: 'p', negative: 'n', width: 1024, height: 1024, seed: 1, quality: 'draft', loras: [{ file: lora.file, strength: 0.8 }, { file: 'eden/b.safetensors' }] });
  const nodes = Object.entries(g), loaders = nodes.filter(([, n]) => n.class_type === 'LoraLoader');
  assert.equal(loaders.length, 2); assert.equal(loaders[0][1].inputs.lora_name, 'eden/abc-1.safetensors'); assert.equal(loaders[0][1].inputs.strength_model, 0.8);
  const last = loaders.at(-1)[0];
  for (const [, n] of nodes.filter(([, n]) => n.class_type === 'CLIPTextEncode')) assert.deepEqual(n.inputs.clip, [last, 1]);   // 文章は LoRA をかけた CLIP で読む
  assert.deepEqual(nodes.find(([, n]) => n.class_type === 'KSampler')[1].inputs.model, [last, 0]);
});
test('training data and LoRA files come in through the screen door; secret LoRAs are named so they can be swept', async () => {
  const id = 'dddddddddddddddd', dir = join(temp, 'manga', id); await mkdir(join(dir, 'img'), { recursive: true });
  await writeFile(join(dir, 'project.json'), JSON.stringify({ id, title: 'LoRA', secret: false, settings: { quality: 'draft', tone: 'tone', mono: true, style: null }, characters: [{ id: 'c1', name: '美咲', gender: 'girl', tags: 'black hair', dataset: [] }], pages: [{ id: 'eeeeeeeeeeeeeeee', balloons: [], panels: [{ id: 'ffffffffffffffff', size: 'large', shot: 'wide', desc: '', tags: '', chars: [], dialogue: [], view: { x: .5, y: .5, zoom: 1 }, history: [] }] }] }));
  const status = await (await fetch(base + '/api/status')).json(), headers = { 'content-type': 'image/png', 'x-session-token': status.token };
  assert.equal((await fetch(`${base}/api/manga/image?id=${id}&dataset=1&char=c1`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })).status, 403);
  const added = await (await fetch(`${base}/api/manga/image?id=${id}&dataset=1&char=c1`, { method: 'POST', headers, body: png })).json();
  assert.equal(added.project.characters[0].dataset.length, 1);
  assert.equal((await fetch(`${base}/api/manga/image?id=${id}&dataset=1&char=nobody`, { method: 'POST', headers, body: png })).status, 400);
  // 学習用の絵を外す（画面からの保存）。知らない鍵は通らない
  const project = added.project; project.characters[0].dataset.push('0000000000000000');
  assert.equal((await mangaApi('mangaSave', { project }, ctx)).project.characters[0].dataset.length, 1);
  await assert.rejects(mangaApi('mangaLoraTrain', { id, charId: 'c1' }, ctx), /4枚以上/);
  const assigned = (await mangaApi('mangaLoraAssign', { id, charId: 'c1', lora: { file: 'eden/mine.safetensors', trigger: 'mychar' } }, ctx)).project.characters[0].lora;
  assert.equal(assigned.source, 'imported'); assert.equal(assigned.trigger, 'mychar');
  await assert.rejects(mangaApi('mangaLoraAssign', { id, charId: 'c1', lora: { file: 'x.ckpt' } }, ctx), /正しくありません/);
  assert.equal((await mangaApi('mangaLoraAssign', { id, charId: 'c1', lora: null }, ctx)).project.characters[0].lora, null);
  const bad = await fetch(`${base}/api/manga/lora?name=../evil`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-session-token': status.token }, body: Buffer.alloc(2000) });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /英数字/);
  await assert.rejects(mangaApi('mangaExternalPoll', { token: 'nope' }, ctx), /終わっています/);
  // 外のアプリ: 絵をファイルにして渡し、上書き保存されたら取り込む。止めるとファイルも消える
  const ext = await mangaApi('mangaExternal', { id, panelId: 'ffffffffffffffff', image: png.toString('base64') }, ctx);
  assert.match(ext.file, /ffffffffffffffff-.*\.png$/); assert.equal((await mangaApi('mangaExternalPoll', { token: ext.token }, ctx)).image, null);
  await new Promise(r => setTimeout(r, 1200)); const edited = Buffer.concat([png, Buffer.alloc(50, 9)]); await writeFile(ext.file, edited);
  let got = null; for (let i = 0; i < 8 && !got; i++) { await new Promise(r => setTimeout(r, 700)); got = (await mangaApi('mangaExternalPoll', { token: ext.token }, ctx)).image; }
  assert.ok(got && Buffer.from(got, 'base64').equals(edited));
  await mangaApi('mangaExternalStop', { token: ext.token }, ctx); await assert.rejects(readFile(ext.file));
  await assert.rejects(runTrainer({ name: 'x', images: [] }), /学習の環境が入っていません/);
  const ui = await readFile(new URL('../public/manga-ui.mjs', import.meta.url), 'utf8');
  assert.match(ui, /isSecret\(\) \? 'secret-' : ''/);                                                  // シークレットで持ち込んだ LoRA は終了時に消える名前
  const manga = await readFile(new URL('../manga.mjs', import.meta.url), 'utf8'); assert.match(manga, /project\.secret \? 'secret-' : ''/); assert.match(manga, /prefix: 'secret-'/);
});
test('the trainer is pinned and fits 8GB; the editor offers hand tools, AI fixes and Krita on one canvas', async () => {
  const docker = await readFile(new URL('../studio/trainer/Dockerfile', import.meta.url), 'utf8'), train = await readFile(new URL('../studio/trainer/train.py', import.meta.url), 'utf8'), compose = await readFile(new URL('../studio/engine/compose.yaml', import.meta.url), 'utf8');
  assert.match(docker, /SDS_REF=v0\.12\.3/); for (const flag of ['--fp8_base', '--gradient_checkpointing', 'AdamW8bit', '--cache_latents', '--network_train_unet_only']) assert.ok(train.includes(flag), flag);
  assert.match(train, /tempfile\.mkdtemp/); assert.match(compose, /trainer:[\s\S]*profiles: \["train"\]/);
  const ui = await readFile(new URL('../public/manga-ui.mjs', import.meta.url), 'utf8');
  for (const label of ['ペン（墨）', '修正（白）', 'トーン 薄', 'AIで直す所を塗る', 'Krita で描く', '確定（新しい版にする）', '顔を固定する（LoRA）', 'この絵で学習して固定する', 'LoRA ファイルを取り込む']) assert.ok(ui.includes(label), label);
  assert.match(ui, /addEventListener\('dblclick'/); assert.match(ui, /e\.pressure/); assert.match(ui, /getCoalescedEvents/);
  const setup = await readFile(new URL('../Setup-EDEN.ps1', import.meta.url), 'utf8'); assert.match(setup, /KDE\.Krita/); assert.match(setup, /--profile train build/);
});
