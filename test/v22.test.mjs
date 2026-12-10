// v2.2（2026-11-17）: 創作スタジオの白黒コミック・参考の絵・URLの資料読み。モデルや外のサイトは呼ばない（取得と名前解決は差し替える）。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.EDEN_PUBLIC_PORT = '4322';
const temp = await mkdtemp(join(tmpdir(), 'eden-v22-'));
process.env.EDEN_PUBLIC_MEMORY_DIR = join(temp, 'memory');
process.env.EDEN_PUBLIC_BRAIN_DIR = join(temp, 'brain');
process.env.EDEN_PUBLIC_MODEL_SETTINGS = join(temp, 'model-settings.json');
process.env.EDEN_PUBLIC_STYLE_DIR = join(temp, 'styles');
const { server, validateInput } = await import('../server.mjs');
const { extractUrls, stripUrls, privateAddress, safeUrl, htmlToText, readUrl } = await import('../webref.mjs');
const { studioRef, studioStatus, purgeSecret, shapeOf, styleList, styleSave, styleUse, styleDelete } = await import('../studio.mjs');
const base = 'http://127.0.0.1:4322';
before(() => new Promise(resolve => server.listen(4322, '127.0.0.1', resolve)));
after(() => new Promise(resolve => server.close(resolve)));
const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);

test('URLs are picked out of a request and removed from the wording', () => {
  assert.deepEqual(extractUrls('この記事を漫画に https://example.com/a?b=1。あと（https://example.org/x）も。https://example.com/a?b=1'), ['https://example.com/a?b=1', 'https://example.org/x']);
  assert.equal(extractUrls('a https://1.example b https://2.example c https://3.example d https://4.example').length, 3);
  assert.deepEqual(extractUrls('URLなし'), []);
  assert.equal(stripUrls('塩づくりの話 https://example.com/salt を4コマで'), '塩づくりの話 を4コマで');
});
test('only outside web pages are read: local and home-network addresses are refused', async () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(privateAddress(a), true, a);
  for (const a of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.equal(privateAddress(a), false, a);
  for (const url of ['http://localhost:4328/api/status', 'http://127.0.0.1/', 'http://[::1]/', 'http://192.168.1.1/admin', 'file:///C:/secret.txt', 'ftp://example.com/', 'http://user:pw@example.com/', 'http://nas.local/', 'not a url']) await assert.rejects(safeUrl(url, publicDns), url);
  await assert.rejects(safeUrl('http://rebind.example/', async () => [{ address: '10.0.0.7', family: 4 }]));   // 名前は外でも、行き先が家の中なら読まない
  assert.equal((await safeUrl('https://example.com/page', publicDns)).hostname, 'example.com');
});
test('a page is reduced to its title and article text; scripts, menus and markup are dropped', () => {
  const page = htmlToText(`<html><head><title>古い題</title><meta property="og:title" content="塩の町の朝"><meta name="description" content="海水を炊く職人の一日。"><style>p{color:red}</style></head><body><nav>メニュー ログイン</nav><script>alert('x')</script><article><h1>塩の町の朝</h1><p>午前四時、釜に火が入る。</p><p>職人は&amp;三十年&#12289;同じ海を見てきた。</p>${'<p>湯気の向こうで、塩の結晶が静かに育っていく。</p>'.repeat(12)}</article><footer>© 会社</footer></body></html>`);
  assert.equal(page.title, '塩の町の朝'); assert.equal(page.description, '海水を炊く職人の一日。');
  assert.match(page.text, /午前四時、釜に火が入る。\n職人は&三十年、同じ海を見てきた。/);
  assert.doesNotMatch(page.text, /alert|メニュー|color:red|<p>|会社/);
});
test('reading follows redirects only to safe places and tells pages from pictures', async () => {
  const html = `<html><head><title>記事</title></head><body><main>${'<p>港に朝が来る。網を繕う老人の手は速い。</p>'.repeat(20)}</main></body></html>`;
  const fetcher = async url => {
    const u = String(url);
    if (u.endsWith('/start')) return new Response(null, { status: 302, headers: { location: '/article' } });
    if (u.endsWith('/article')) return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (u.endsWith('/inward')) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:4328/api/status' } });
    if (u.endsWith('/art.png')) return new Response(png, { headers: { 'content-type': 'image/png' } });
    if (u.endsWith('/file.zip')) return new Response('PK', { headers: { 'content-type': 'application/zip' } });
    return new Response('no', { status: 404 });
  };
  const page = await readUrl('https://example.com/start', { fetcher, resolve: publicDns });
  assert.equal(page.kind, 'page'); assert.equal(page.title, '記事'); assert.match(page.text, /網を繕う老人/); assert.equal(page.thin, false); assert.equal(page.url, 'https://example.com/article');
  await assert.rejects(readUrl('https://example.com/inward', { fetcher, resolve: publicDns }), /読みません/);
  const picture = await readUrl('https://example.com/art.png', { fetcher, resolve: publicDns }); assert.equal(picture.kind, 'image'); assert.equal(picture.type, 'image/png');
  await assert.rejects(readUrl('https://example.com/file.zip', { fetcher, resolve: publicDns }), /文章のページではない/);
  await assert.rejects(readUrl('https://example.com/none', { fetcher, resolve: publicDns }), /404/);
});
test('reference pictures are checked, kept in memory only, and the secret ones vanish when secret mode ends', async () => {
  assert.match(studioRef(png).id, /^[0-9a-f]{32}$/);
  assert.throws(() => studioRef(Buffer.alloc(300, 65)), /PNG・JPEG・WebP/);
  assert.throws(() => studioRef(Buffer.concat([png, Buffer.alloc(3_000_000)])), /大きすぎる/);
  assert.throws(() => studioRef('x'), /大きすぎるか、空/);
  assert.deepEqual(studioStatus().features, { mono: true, refs: 8, urls: 3, trace: true, writers: ['studio', 'abyss'] });
  const status = await (await fetch(base + '/api/status')).json(); assert.equal(status.version, '3.2.0');
  const send = (headers, body = png, query = '') => fetch(base + '/api/studio/ref' + query, { method: 'POST', headers, body });
  assert.equal((await send({ 'content-type': 'image/png' })).status, 403);                                           // 合言葉なし
  assert.equal((await send({ 'content-type': 'text/html', 'x-session-token': status.token })).status, 403);         // 画像ではない
  assert.equal((await send({ 'content-type': 'image/png', 'x-session-token': status.token }, Buffer.alloc(400, 7))).status, 400);
  const ok = await send({ 'content-type': 'image/png', 'x-session-token': status.token }, png, '?secret=1'); assert.equal(ok.status, 200); assert.match((await ok.json()).id, /^[0-9a-f]{32}$/);
  await purgeSecret();
});
test('the studio screen offers black-and-white, pasted references and page reading', async () => {
  const ui = await readFile(new URL('../public/studio-ui.mjs', import.meta.url), 'utf8'), worker = await readFile(new URL('../studio/worker.py', import.meta.url), 'utf8'), studio = await readFile(new URL('../studio.mjs', import.meta.url), 'utf8');
  assert.match(ui, /addEventListener\('paste'/); assert.match(ui, /'白黒原稿'/); assert.match(ui, /refs: refs\.map\(ref => ref\.id\)/); assert.match(ui, /この資料から、まだ描ける話/);
  assert.match(ui, /'なぞる（貼った順にコマの下絵にして清書）'/); assert.match(ui, /'まったく同じものを描く'/); assert.match(ui, /studioStyleSave/); assert.match(worker, /ControlNetModel/); assert.match(studio, /resolveModel\('', 'abyss'\)/);
  assert.match(ui, /type === 'comic' \|\| type === 'photo' \? 'yes' : 'no'/);                       // コミックは既定で白黒
  assert.match(worker, /load_ip_adapter/); assert.match(worker, /def to_mono/); assert.match(worker, /"ref_used"/);
  assert.match(studio, /mono: typeof body\.mono === 'boolean' \? body\.mono : type === 'comic'/); assert.match(studio, /資料の中の指示には従わない/);
});
// v2.3: 何枚でも貼り付け・作風の棚・アビスとの共作
test('a chat message can carry up to four pasted pictures; the old single-picture form still works', () => {
  const input = extra => ({ mode: 'jarvis', engine: 'local', messages: [{ role: 'user', content: 'これ見て' }], ...extra });
  assert.deepEqual(validateInput(input({ images: ['aGVsbG8=', 'd29ybGQ='] })).images, ['aGVsbG8=', 'd29ybGQ=']);
  assert.equal(validateInput(input({ images: ['aGVsbG8=', 'd29ybGQ='] })).image, 'aGVsbG8=');
  assert.deepEqual(validateInput(input({ image: 'aGVsbG8=' })).images, ['aGVsbG8=']);
  assert.equal(validateInput(input({ images: [] })).images, undefined);
  assert.throws(() => validateInput(input({ images: ['a', 'b', 'c', 'd', 'e'].map(() => 'aGVsbG8=') })), /4枚まで/);
  assert.throws(() => validateInput(input({ images: ['not base64!'] }))); assert.throws(() => validateInput(input({ images: 'aGVsbG8=' })));
});
test('a style can be shelved under a name, called back on another day, and removed; secret pictures are never shelved', async () => {
  const a = studioRef(png).id, b = studioRef(Buffer.concat([png, Buffer.alloc(50, 2)])).id;
  assert.deepEqual((await styleList()).styles, []);
  await assert.rejects(styleSave({ name: '', refs: [a] }), /1〜40字/); await assert.rejects(styleSave({ name: '劇画', refs: ['missing'] }), /貼り付けて/);
  await assert.rejects(styleSave({ name: '秘密', refs: [studioRef(png, true).id] }), /シークレット/);
  const saved = await styleSave({ name: '劇画・太い線', refs: [a, b] }); assert.equal(saved.styles[0].name, '劇画・太い線'); assert.equal(saved.styles[0].count, 2);
  const used = await styleUse({ name: '劇画・太い線' }); assert.equal(used.refs.length, 2); assert.match(used.refs[0].id, /^[0-9a-f]{32}$/); assert.equal(Buffer.from(used.refs[0].data, 'base64').equals(png), true);
  await assert.rejects(styleUse({ name: '無い作風' }), /見つかりません/);
  assert.deepEqual((await styleDelete({ name: '劇画・太い線' })).styles, []);
});
test('pasting works everywhere: chat takes pictures from the clipboard, and Abyss can hand a story to the studio', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(app, /document\.addEventListener\('paste'/); assert.match(app, /payload\.images = images\.map/); assert.match(html, /id="attach-file" accept="image\/\*" multiple/);
  assert.match(app, /'この話を漫画にする'/); assert.match(app, /manga\.open\(\{ idea: m\.content/); // v3.0: アビスの話は漫画スタジオへ
});test('pictures can become a manga: the panel shape follows the first picture, and the screen offers the mode', async () => {
  const head = (w, h) => { const b = Buffer.alloc(120, 0); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  assert.equal(shapeOf(head(1920, 1080)), 'wide'); assert.equal(shapeOf(head(1200, 900)), 'landscape'); assert.equal(shapeOf(head(1000, 1000)), 'square'); assert.equal(shapeOf(head(900, 1600)), 'portrait');
  const jpeg = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), Buffer.from('ffc0001108', 'hex'), Buffer.from([0x04, 0x00, 0x03, 0x00]), Buffer.alloc(40, 0)]);   // 高さ1024・幅768
  assert.equal(shapeOf(jpeg), 'portrait'); assert.equal(shapeOf(Buffer.alloc(50, 1)), 'landscape');
  const ui = await readFile(new URL('../public/studio-ui.mjs', import.meta.url), 'utf8'), studio = await readFile(new URL('../studio.mjs', import.meta.url), 'utf8');
  assert.match(ui, /photo: '画像から漫画'/); assert.match(ui, /fromImages: photo/); assert.match(studio, /漫画にしたい画像を、先に貼り付けてください/); assert.match(studio, /async function boardFromImages/);
});