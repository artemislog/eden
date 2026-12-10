// v3.0（2026-11-17）: 漫画スタジオ。コマ割り・ふきだし・作画グラフ・絵の指示・作品の保存と検査・窓口。作画エンジンとLLMは呼ばない。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.EDEN_PUBLIC_PORT = '4323';
const temp = await mkdtemp(join(tmpdir(), 'eden-v30-'));
process.env.EDEN_PUBLIC_MEMORY_DIR = join(temp, 'memory');
process.env.EDEN_PUBLIC_BRAIN_DIR = join(temp, 'brain');
process.env.EDEN_PUBLIC_MODEL_SETTINGS = join(temp, 'model-settings.json');
process.env.EDEN_PUBLIC_MANGA_DIR = join(temp, 'manga');
process.env.EDEN_PUBLIC_ENGINE_URL = 'http://127.0.0.1:9'; // 作画エンジンは無い扱い
const { server } = await import('../server.mjs');
const { PAGE, layoutPage, tiersOf, drawSize, splitColumns, balloonBox, placeBalloons } = await import('../public/manga-layout.mjs');
const { panelGraph, inpaintGraph, eraseGraph, kontextGraph, MODELS } = await import('../manga-graphs.mjs');
const { panelPrompt, mangaApi, mangaPutImage, mangaImage, mangaPurgeSecret, layoutProject } = await import('../manga.mjs');
const base = 'http://127.0.0.1:4323';
before(() => new Promise(r => server.listen(4323, '127.0.0.1', r)));
after(() => new Promise(r => server.close(r)));
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 3)]);
const panel = (id, size = 'medium', shot = 'bust', extra = {}) => ({ id, size, shot, desc: '', tags: '', chars: [], dialogue: [], narration: '', sfx: '', ...extra });

test('panels are laid out right-to-left in tiers, inside the page, with a big panel taking a whole tier', () => {
  const panels = [panel('a', 'large', 'wide'), panel('b'), panel('c', 'medium', 'closeup'), panel('d', 'small'), panel('e', 'small')];
  assert.deepEqual(tiersOf(panels).map(t => t.map(p => p.id)), [['a'], ['b', 'c'], ['d', 'e']]);
  const rects = layoutPage(panels), at = id => rects.find(r => r.id === id);
  assert.equal(rects.length, 5);
  for (const r of rects) { assert.ok(r.x >= PAGE.side - 1 && r.x + r.w <= PAGE.w - PAGE.side + 1, r.id); assert.ok(r.y >= PAGE.top - 1 && r.y + r.h <= PAGE.h - PAGE.bottom + 1, r.id); }
  assert.equal(at('a').w, PAGE.w - PAGE.side * 2);                 // 大ゴマは横いっぱい
  assert.ok(at('b').x > at('c').x);                                 // 先に読むコマが右
  assert.ok(at('b').w > at('c').w);                                 // 顔のアップは細め
  assert.ok(at('a').h > at('d').h);                                 // 大ゴマの段は小ゴマの段より高い
  const size = drawSize({ w: 884, h: 300 }); assert.equal(size.width % 64, 0); assert.ok(size.width / size.height <= 2.5 && size.width * size.height < 1.2e6);
});
test('balloons are written vertically with line-break rules and placed inside the panel, right first', () => {
  for (const col of splitColumns('うわ、傘忘れた……。どうしよう、帰れないよ！', 5)) assert.ok(!'、。……！'.includes(col[0]), col);
  const box = balloonBox('すみません、少しだけ……', 'speech'); assert.ok(box.cols.length >= 2 && box.w > 0 && box.h > box.w * 0.5);
  assert.ok(balloonBox('うおおおお', 'shout').fs > balloonBox('うおおおお', 'whisper').fs);
  const rect = { x: 100, y: 100, w: 500, h: 400 }, placed = placeBalloons(rect, { dialogue: [{ who: 'a', text: '雨宿りかい？', kind: 'speech' }, { who: 'b', text: 'はい', kind: 'speech' }], narration: '雨の夜。', sfx: 'ザアア' }, ['a', 'b']);
  assert.deepEqual(placed.map(b => b.kind), ['narration', 'speech', 'speech', 'sfx']);
  const [, first, second] = placed; assert.ok(first.x > second.x); assert.ok(first.tail && second.tail && first.tail.x > second.tail.x);
  for (const b of placed) assert.ok(b.x >= rect.x - 20 && b.x <= rect.x + rect.w + 20 && b.y >= rect.y && b.y <= rect.y + rect.h, b.kind);
});
test('engine graphs: panel (+style, character, tracing, finishing), partial redraw, erase, and edit by words', () => {
  const types = g => Object.values(g).map(n => n.class_type), refs = g => Object.values(g).flatMap(n => Object.values(n.inputs).filter(v => Array.isArray(v) && typeof v[0] === 'string'));
  const plain = panelGraph({ positive: 'p', negative: 'n', width: 1216, height: 832, seed: 1, quality: 'draft' });
  assert.equal(types(plain).filter(t => t === 'KSampler').length, 1); assert.ok(types(plain).includes('SaveImageWebsocket')); assert.ok(!types(plain).some(t => t.startsWith('IPAdapter') || t === 'SaveImage'));
  for (const [id] of refs(plain)) assert.ok(plain[id], 'every link points to a node');
  const full = panelGraph({ positive: 'p', negative: 'n', width: 1216, height: 832, seed: 1, quality: 'final', style: { images: ['QQ==', 'Qg=='], weight: 0.7 }, character: { image: 'Qw==' }, trace: { image: 'RA==' } });
  const t = types(full);
  assert.equal(t.filter(x => x === 'KSampler').length, 2); assert.ok(t.includes('ImageUpscaleWithModel'));                // 清書は2回目の描き直し
  assert.equal(t.filter(x => x === 'IPAdapterAdvanced').length, 2); assert.ok(t.includes('ImageBatch'));                  // 画風（複数）と人物
  assert.ok(t.includes('AnimeLineArtPreprocessor') && t.includes('SetUnionControlNetType') && t.includes('ControlNetApplyAdvanced'));
  assert.equal(Object.values(full).find(n => n.class_type === 'CheckpointLoaderSimple').inputs.ckpt_name, MODELS.checkpoint);
  assert.ok(Object.values(full).filter(n => n.class_type === 'EdenLoadImageBase64').length === 4);                      // 絵はファイルにせず base64 で渡す
  assert.ok(types(inpaintGraph({ image: 'QQ==', mask: 'Qg==', positive: 'p', negative: 'n', seed: 1 })).includes('INPAINT_ApplyFooocusInpaint'));
  assert.ok(types(eraseGraph({ image: 'QQ==', mask: 'Qg==', seed: 1 })).includes('INPAINT_InpaintWithModel'));
  const edit = types(kontextGraph({ image: 'QQ==', instruction: 'Make her smile.', seed: 1 }));
  assert.ok(edit.includes('UnetLoaderGGUF') && edit.includes('ReferenceLatent') && edit.includes('FluxGuidance'));
});
test('drawing instructions: head-count from the cast, monochrome, no stray comic panels, and a hard stop for minors in sexual content', () => {
  const project = { secret: false, settings: { mono: true }, characters: [{ id: 'c1', gender: 'girl', tags: 'black hair, school uniform' }, { id: 'c2', gender: 'boy', tags: 'old man' }] };
  const two = panelPrompt(project, { chars: ['c1', 'c2'], shot: 'cowboy', tags: '2girls, 1boy, talking, shop counter' });
  assert.match(two.positive, /1girl, 1boy, talking/); assert.doesNotMatch(two.positive, /2girls/); assert.match(two.positive, /monochrome/); assert.match(two.positive, /detailed background/);
  assert.doesNotMatch(two.positive, /\bcomic\b/); assert.match(two.negative, /\bcomic\b.*multiple panels/); assert.match(two.negative, /nsfw/); assert.match(two.negative, /color/);
  assert.match(panelPrompt(project, { chars: ['c1'], shot: 'closeup', tags: 'surprised' }).positive, /1girl, solo, surprised/);
  assert.match(panelPrompt({ ...project, characters: [{ id: 'x', gender: 'other', tags: 'robot' }] }, { chars: ['x'], tags: 'no humans, robot' }).positive, /no humans/); // 性別が分からなければ書き手の人数タグを残す
  assert.doesNotMatch(panelPrompt({ ...project, secret: true }, { chars: [], tags: 'night' }).negative, /nsfw/);
  assert.throws(() => panelPrompt({ ...project, secret: true }, { chars: [], tags: 'loli, nude' }), /未成年/);
  assert.throws(() => panelPrompt(project, { chars: [], tags: 'child, sex' }), /未成年/);
});
test('a project is saved, checked on every save, and only its own pictures can be used', async () => {
  const id = 'aaaaaaaaaaaaaaaa', dir = join(temp, 'manga', id); await mkdir(join(dir, 'img'), { recursive: true });
  const project = layoutProject({ id, title: 'テスト', logline: '', secret: false, settings: { quality: 'final', tone: 'tone', mono: true, style: null }, characters: [{ id: 'c1', name: '美咲', gender: 'girl', tags: 'black hair' }],
    pages: [{ id: 'bbbbbbbbbbbbbbbb', balloons: [], panels: [panel('cccccccccccccccc', 'large', 'wide', { dialogue: [{ who: 'c1', text: 'こんにちは', kind: 'speech' }], view: { x: .5, y: .5, zoom: 1 }, history: [] })] }] });
  assert.equal(project.pages[0].balloons.length, 1);
  await writeFile(join(dir, 'project.json'), JSON.stringify(project));
  const ctx = { environment: process.env, offline: true, cwd: temp };
  const loaded = (await mangaApi('mangaLoad', { id }, ctx)).project; assert.equal(loaded.title, 'テスト');
  const put = await mangaPutImage(id, 'cccccccccccccccc', png); assert.match(put.key, /^[0-9a-f]{16}$/);
  assert.ok((await mangaImage(id, put.key)).equals(png)); assert.equal(await mangaImage(id, '../../etc/passwd'), null);
  await assert.rejects(mangaPutImage(id, 'cccccccccccccccc', Buffer.alloc(400, 1)), /PNG/);
  // 画面から来た作品: 知らない絵の鍵・長すぎる文字・範囲外の座標は落とす／丸める
  const edited = JSON.parse(JSON.stringify(put.project));
  edited.pages[0].panels[0].image = 'ffffffffffffffff'; edited.pages[0].balloons[0].text = 'あ'.repeat(500); edited.pages[0].balloons[0].x = 99999; edited.title = '新しい題';
  const saved = (await mangaApi('mangaSave', { project: edited }, ctx)).project;
  assert.equal(saved.pages[0].panels[0].image, null); assert.equal(saved.pages[0].balloons[0].text.length, 80); assert.equal(saved.pages[0].balloons[0].x, 1100); assert.equal(saved.title, '新しい題');
  const back = (await mangaApi('mangaUse', { id, panelId: 'cccccccccccccccc', key: put.key }, ctx)).project; assert.equal(back.pages[0].panels[0].image, put.key);
  await assert.rejects(mangaApi('mangaUse', { id, panelId: 'cccccccccccccccc', key: 'eeeeeeeeeeeeeeee' }, ctx), /見つかりません/);
  assert.match(JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')).title, /新しい題/);
  const list = (await mangaApi('mangaList', {}, ctx)).projects; assert.equal(list[0].id, id); assert.equal(list[0].cover, put.key);
  await assert.rejects(mangaApi('mangaLoad', { id: '../x' }, ctx), /正しくありません/);
  assert.equal(typeof mangaPurgeSecret(), 'number');
});
test('the manga door needs the screen token, refuses unknown kinds, and reports a missing engine without crashing', async () => {
  const status = await (await fetch(base + '/api/status')).json(); assert.equal(status.version, '3.2.0');
  const post = (body, headers = {}) => fetch(base + '/api/manga', { method: 'POST', headers: { 'content-type': 'application/json', 'x-session-token': status.token, ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base + '/api/manga', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"kind":"mangaState"}' })).status, 403);
  assert.equal((await post({ kind: 'secretEnd' })).status, 400);
  assert.equal((await post({ kind: 'mangaNope' })).status, 400);
  const state = await (await post({ kind: 'mangaState' })).json(); assert.equal(state.engine.up, false); assert.ok(Array.isArray(state.projects));
  assert.equal((await post({ kind: 'mangaName', idea: 'x' })).status, 400);
  assert.equal((await fetch(base + '/api/manga/image?id=zz&key=zz')).status, 404);
  for (const file of ['/manga-ui.mjs', '/manga-layout.mjs']) assert.equal((await fetch(base + file)).status, 200, file);
  const font = await fetch(base + '/fonts/ZenAntique-Regular.ttf'); assert.equal(font.status, 200); assert.equal(font.headers.get('content-type'), 'font/ttf');
});
test('the screen: manga studio entry, secret mode opens the creative side, and paste/fix/export are wired', async () => {
  const ui = await readFile(new URL('../public/manga-ui.mjs', import.meta.url), 'utf8'), app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), studio = await readFile(new URL('../public/studio-ui.mjs', import.meta.url), 'utf8');
  assert.match(ui, /addEventListener\('paste'/); assert.match(ui, /'塗った所を描き直す'/); assert.match(ui, /'塗った物を消す/); assert.match(ui, /'言葉で直す/); assert.match(ui, /exportPages/); assert.match(ui, /writing-mode: vertical-rl/);
  assert.match(studio, /'漫画スタジオを開く'/); assert.match(studio, /isSecret\(\) && key === 'image'/);
  assert.match(app, /manga\?\.secretChanged\(true\); dashboard\?\.show\('studio'\)/); assert.match(app, /manga\.open\(\{ idea:/);
});
test('another PC can rebuild the same engine: pinned versions, hashed models, loopback-only port', async () => {
  const dockerfile = await readFile(new URL('../studio/engine/Dockerfile', import.meta.url), 'utf8'), compose = await readFile(new URL('../studio/engine/compose.yaml', import.meta.url), 'utf8');
  const models = JSON.parse(await readFile(new URL('../studio/engine/models.json', import.meta.url), 'utf8')), lock = await readFile(new URL('../studio/engine/requirements.lock.txt', import.meta.url), 'utf8');
  assert.match(dockerfile, /COMFY_REF=v0\.45\.0/); for (const ref of ['AUX_REF', 'IPADAPTER_REF', 'INPAINT_REF', 'GGUF_REF']) assert.match(dockerfile, new RegExp(ref + '=[0-9a-f]{12}'));
  assert.match(lock, /^torch==2\.11\.0\+cu128$/m); assert.ok(lock.split('\n').filter(Boolean).every(l => l.includes('==')));
  assert.match(compose, /"127\.0\.0\.1:8288:8188"/); assert.match(compose, /external: true/);
  for (const m of models.models) { assert.match(m.sha256, /^[0-9a-f]{64}$/, m.dest); assert.ok(m.size > 0, m.dest); assert.match(m.url, /^https:\/\//); }
  const setup = await readFile(new URL('../Setup-EDEN.ps1', import.meta.url), 'utf8');
  assert.match(setup, /fetch_models\.py/); assert.match(setup, /tts\\requirements\.lock\.txt/); assert.match(setup, /-WithEdit|WithEdit/); assert.match(setup, /ExportModels/);
});
