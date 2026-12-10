// v2.1（2026-11-15）: 表の3人とラファエル配下のエージェント・アビス（シークレット）・合議・オフライン・モデル割り当て・区画別の記憶。モデルや外部サービスは呼ばない。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.EDEN_PUBLIC_PORT = '4321';
const temp = await mkdtemp(join(tmpdir(), 'eden-v2-'));
process.env.EDEN_PUBLIC_MEMORY_DIR = join(temp, 'memory');
process.env.EDEN_PUBLIC_BRAIN_DIR = join(temp, 'brain');
process.env.EDEN_PUBLIC_MODEL_SETTINGS = join(temp, 'model-settings.json');
const { server, validateInput, chooseSmartRoute, selectLocalModel, delegateTo } = await import('../server.mjs');
const { personaMeta, personaIds, mainIds, agentIds, matchWake, demoPersonaIds } = await import('../public/persona-meta.mjs');
const { parseCommand, parseVoiceChange } = await import('../public/commands.mjs');
const { resolveRoute } = await import('../public/routing.mjs');
const { pickModel, preference, modelData } = await import('../models.mjs');
const { remember, recall, memoryIndex } = await import('../memory.mjs');
const { councilMembers, councilAsk, extraPersonas, secretPrompt, agentFor } = await import('../personas.mjs');
const { withLastGood, setOffline, isOffline } = await import('../engines.mjs');
const base = 'http://127.0.0.1:4321';
before(() => new Promise(resolve => server.listen(4321, '127.0.0.1', resolve)));
after(() => new Promise(resolve => server.close(resolve)));
const input = (extra = {}) => ({ mode: 'jarvis', engine: 'local', messages: [{ role: 'user', content: 'こんにちは' }], ...extra });

test('three AIs stand in front, four work under Raphael, and Abyss is the secret mode', () => {
  assert.deepEqual(personaIds, ['jarvis', 'raphael', 'ciel', 'cardinal', 'shion', 'artemis', 'abyss', 'caretta']);
  assert.deepEqual(mainIds, ['jarvis', 'raphael', 'ciel']); assert.deepEqual(agentIds, ['cardinal', 'shion', 'artemis', 'caretta']);
  for (const id of agentIds) { assert.equal(personaMeta[id].under, 'raphael', id); assert.ok(['personal', 'workspaceProject', 'artemis', 'common'].includes(personaMeta[id].scope), id); }
  assert.equal(personaMeta.abyss.tier, 'secret'); assert.equal(personaMeta.abyss.scope, 'none');
  // 表の3人はそのまま。エージェントを指名すると表はラファエル。アビスはシークレットモードと同じ。
  for (const id of mainIds) { const v = validateInput(input({ mode: id })); assert.equal(v.mode, id); assert.equal(v.agent, undefined); }
  for (const id of agentIds) { const v = validateInput(input({ mode: id })); assert.equal(v.mode, 'raphael'); assert.equal(v.agent, id); }
  { const v = validateInput(input({ mode: 'abyss' })); assert.equal(v.mode, 'abyss'); assert.equal(v.secret, true); }
  { const v = validateInput(input({ mode: 'raphael', agent: 'shion', secret: true })); assert.equal(v.mode, 'abyss'); assert.equal(v.agent, undefined); }
  assert.equal(validateInput(input({ mode: 'ciel', agent: 'shion' })).agent, undefined);
  assert.throws(() => validateInput(input({ mode: 'raphael', agent: 'abyss' }))); assert.throws(() => validateInput(input({ mode: 'raphael', agent: 'nobody' })));
  for (const id of ['cardinal', 'shion', 'artemis', 'abyss', 'caretta']) assert.ok(extraPersonas[id].length > 200, id);
  assert.equal(personaMeta.caretta.lang, 'en'); assert.equal(personaMeta.raphael.multi, true); assert.equal(personaMeta.cardinal.multi, undefined);
  assert.deepEqual(demoPersonaIds, ['jarvis', 'raphael', 'ciel']);
});
test('Raphael delegates to the agent that was named or that owns the topic, and answers himself otherwise', () => {
  const ask = (content, extra = {}) => input({ mode: 'raphael', engine: 'smart', messages: [{ role: 'user', content }], ...extra });
  assert.deepEqual(chooseSmartRoute(ask('今週やることを整理して', { agent: 'shion' })).agent, 'shion');
  assert.equal(chooseSmartRoute(ask('今週やることを整理して', { agent: 'shion' })).engine, 'agent');
  assert.equal(chooseSmartRoute(ask('プロジェクトの商品紹介文を考えて')).agent, 'shion');
  assert.equal(chooseSmartRoute(ask('今日の作業を記事にしたい')).agent, 'artemis');
  assert.equal(chooseSmartRoute(ask('この文を英語にして')).agent, 'caretta');
  assert.equal(chooseSmartRoute(ask('全体の優先順位を教えて')).agent, 'cardinal');
  assert.equal(agentFor('1足す1は？'), null); assert.notEqual(chooseSmartRoute(ask('1足す1は？')).engine, 'agent');
  // Web検索が要る依頼は、ラファエル本人が調べる。ほかのAIは委任しない。シークレット中も委任しない。
  assert.equal(delegateTo(ask('プロジェクトの最新ニュースを検索して')), null);
  assert.equal(delegateTo(input({ mode: 'jarvis', messages: [{ role: 'user', content: 'プロジェクトの商品紹介文を考えて' }] })), null);
  assert.equal(delegateTo(ask('プロジェクトの商品紹介文を考えて', { secret: true })), null);
});
test('each AI wakes by its own name, including speech-recognition spellings', () => {
  for (const [heard, id] of [['カーディナル', 'cardinal'], ['カージナル、おはよう', 'cardinal'], ['しおんちゃん', 'shion'], ['シオン', 'shion'], ['アルテミス', 'artemis'], ['ねえアビス', 'abyss'], ['カレッタデウス', 'caretta'], ['Caretta Deus', 'caretta'], ['ジャービス', 'jarvis']]) assert.equal(matchWake(heard)?.id, id, heard);
  assert.equal(matchWake('今日の天気は'), null);
  assert.deepEqual(parseCommand('カーディナル、今日の予定は？'), { mode: 'cardinal', text: '今日の予定は？', tab: undefined, handled: false });
  assert.equal(parseCommand('しおん').handled, true);
  assert.equal(parseCommand('アビスについて教えて').mode, undefined);
  assert.equal(parseCommand('スタジオを開いて').tab, 'studio');
  assert.equal(parseVoiceChange('しおんの声を少し高くして').mode, 'shion');
});
test('secret mode is always local and never routed to cloud, brain or council', () => {
  assert.equal(validateInput(input({ secret: true })).secret, true); assert.equal(validateInput(input({ secret: true })).mode, 'abyss');
  assert.throws(() => validateInput(input({ secret: 'yes' })));
  assert.equal(chooseSmartRoute(input({ mode: 'cardinal', engine: 'smart', secret: true, messages: [{ role: 'user', content: 'みんなに聞いて、最新ニュースを検索して' }] })).engine, 'local');
  assert.deepEqual(resolveRoute('ciel', 'codex', '', { secret: true }), { engine: 'local', model: '', fallbackLocal: false });
  assert.match(secretPrompt, /記録も残らない/);
  assert.equal(preference.abyss[0].startsWith('qwen'), true); assert.equal(preference.secret, undefined);
  assert.equal(pickModel(['gemma4:26b', 'qwen3.5:9b', 'qwen3.8:27b'], '', 'secret'), 'qwen3.8:27b');
  assert.equal(pickModel(['gemma4:26b', 'qwen3.5:9b', 'qwen3.8:27b'], '', 'abyss'), 'qwen3.8:27b');
  assert.equal(pickModel(['gemma4:26b', 'qwen3.5:9b'], '', 'abyss'), 'gemma4:26b'); // 大きいQwenが無ければ、創作に向く大きいモデルから
  assert.equal(pickModel(['gemma4:12b', 'qwen3.5:9b'], '', 'abyss', { abyss: 'gemma4:12b' }), 'gemma4:12b'); // アビスも切り替えられる
});
test('Raphael convenes his agents only when asked; other AIs never do', () => {
  assert.equal(chooseSmartRoute(input({ mode: 'raphael', engine: 'smart', messages: [{ role: 'user', content: 'みんなに聞いて。どちらが良い？' }] })).engine, 'council');
  assert.equal(chooseSmartRoute(input({ mode: 'raphael', engine: 'smart', multi: true, agent: 'shion' })).engine, 'council');
  assert.equal(chooseSmartRoute(input({ mode: 'ciel', engine: 'smart', multi: true, messages: [{ role: 'user', content: 'みんなに聞いて' }] })).engine, 'local');
  assert.ok(councilAsk.test('他のAIにも聞いて')); assert.ok(!councilAsk.test('今日の予定は'));
  assert.deepEqual(councilMembers('プロジェクトの新商品について'), ['shion', 'cardinal', 'artemis']);
  assert.deepEqual(councilMembers('記事の構成について'), ['artemis', 'cardinal', 'shion']);
  assert.deepEqual(councilMembers('来月の方針'), ['cardinal', 'shion', 'artemis']);
  assert.ok(councilMembers('この案を英語でどう言う？').includes('caretta'));
});
test('engines: Claude Code is selectable, metered or unknown engines are not, offline forces local', async () => {
  assert.equal(validateInput(input({ engine: 'claude' })).engine, 'claude');
  assert.throws(() => validateInput(input({ engine: 'dots' })));
  assert.throws(() => validateInput(input({ cloud: 'paid-api' })));
  assert.deepEqual(resolveRoute('raphael', 'claude'), { engine: 'claude', model: '', fallbackLocal: false });
  assert.deepEqual(resolveRoute('raphael', 'auto', '', { offline: true }), { engine: 'local', model: '', fallbackLocal: false });
  await setOffline(true);
  try {
    assert.equal(isOffline(), true);
    assert.equal(chooseSmartRoute(input({ mode: 'raphael', engine: 'smart', messages: [{ role: 'user', content: '今日の最新ニュースを検索して' }] })).engine, 'local');
    await assert.rejects(withLastGood('weather', 'never-fetched', async () => ({ ok: true })), /控え/);
  } finally { process.env.EDEN_PUBLIC_TEST_KEEP_OFFLINE || await setOffline(false).catch(() => {}); }
});
test('attached images are validated and bounded', () => {
  assert.equal(validateInput(input({ image: 'aGVsbG8=' })).image, 'aGVsbG8=');
  assert.throws(() => validateInput(input({ image: 'not base64!' })));
  assert.throws(() => validateInput(input({ image: 'A'.repeat(4000001) })));
});
test('model assignment prefers saved choice, rejects cloud and unknown names', async () => {
  assert.equal(selectLocalModel(['qwen3.5:9b', 'gemma4:12b'], undefined, 'shion'), 'gemma4:12b');
  assert.equal(pickModel(['qwen3.5:9b', 'gemma4:12b'], '', 'shion', { shion: 'qwen3.5:9b' }), 'qwen3.5:9b');
  assert.equal(pickModel(['qwen3.5:9b'], '', 'shion', { shion: 'removed:1b' }), 'qwen3.5:9b');
  await assert.rejects(modelData('modelPull', { name: 'deepseek-v4:cloud' }), /クラウド/);
  await assert.rejects(modelData('modelPull', { name: '../../etc' }));
  await assert.rejects(modelData('modelAssign', { key: 'nobody', model: 'x' }));
  const list = await modelData('modelList'); for (const id of personaIds) assert.ok(id in list.effective, id); // 全てのAIに担当モデルがある
  const catalog = JSON.parse(await readFile(new URL('../models.catalog.json', import.meta.url), 'utf8'));
  assert.ok(catalog.models.some(m => /^qwen/.test(m.id)) && catalog.models.some(m => /^gemma/.test(m.id)));
  assert.ok(catalog.models.every(m => !/cloud/i.test(m.id)));
});
test('memory is kept per scope and never mixed', async () => {
  await remember({ kind: 'conversation', persona: 'shion', user: '塩の新商品の話', reply: 'はい' }, 'workspaceProject');
  await remember({ kind: 'conversation', persona: 'artemis', user: '記事の構成の話', reply: 'はい' }, 'artemis');
  const workspaceProject = await readdir(join(temp, 'memory', 'scopes', 'workspaceProject', 'episodes')), artemis = await readdir(join(temp, 'memory', 'scopes', 'artemis', 'episodes'));
  assert.equal(workspaceProject.length, 1); assert.equal(artemis.length, 1);
  const workspaceProjectLog = await readFile(join(temp, 'memory', 'scopes', 'workspaceProject', 'episodes', workspaceProject[0]), 'utf8'), artemisLog = await readFile(join(temp, 'memory', 'scopes', 'artemis', 'episodes', artemis[0]), 'utf8');
  assert.match(workspaceProjectLog, /塩の新商品/); assert.doesNotMatch(workspaceProjectLog, /記事の構成/); assert.doesNotMatch(artemisLog, /塩の新商品/);
  assert.equal(await memoryIndex('personal'), ''); assert.equal(await recall('前回の続き', 500, 'artemis'), '');
});
test('status lists personas and capabilities; new modules are served; secret end and brief answer without a model', async () => {
  const status = await (await fetch(base + '/api/status')).json();
  assert.equal(status.version, '3.2.0'); assert.deepEqual(status.personas, mainIds); assert.deepEqual(status.agents, agentIds); assert.equal(status.secretPersona, 'abyss'); assert.equal(typeof status.network.offline, 'boolean');
  for (const file of ['persona-meta.mjs', 'core.mjs', 'studio-ui.mjs', 'models-ui.mjs']) { const r = await fetch(base + '/' + file); assert.equal(r.status, 200, file); assert.match(r.headers.get('content-type'), /text\/javascript/); }
  const post = body => fetch(base + '/api/dashboard', { method: 'POST', headers: { 'content-type': 'application/json', 'x-session-token': status.token }, body: JSON.stringify(body) });
  const brief = await (await post({ kind: 'brief', mode: 'caretta' })).json();
  assert.match(brief.text, /Master/); assert.equal((await post({ kind: 'brief', mode: 'nobody' })).status, 400); assert.equal((await post({ kind: 'brief', mode: 'abyss' })).status, 400);
  // 声を出すのは表の3人だけ。
  const mute = await fetch(base + '/api/tts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-session-token': status.token }, body: JSON.stringify({ mode: 'shion', text: 'こんにちは' }) }); assert.equal(mute.status, 502); assert.match((await mute.json()).error, /声を出しません/);
  const ended = await (await post({ kind: 'secretEnd' })).json(); assert.equal(ended.ended, true);
  assert.equal((await post({ kind: 'studioJob', id: 'missing' })).status, 400);
  assert.equal((await fetch(base + '/api/studio/file?id=missing')).status, 404);
  assert.equal((await fetch(base + '/api/dashboard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'studioStart', type: 'image', idea: 'x' }) })).status, 403);
});
test('the page keeps secret conversations out of storage and offers every AI', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(app, /history: secret \? \(normalHistory \|\| \[\]\) : history/);
  assert.match(app, /kind: 'secretEnd'/); assert.match(html, /id="secret-toggle"/); assert.match(html, /id="standby"/); assert.match(html, /id="persona-rail"/); assert.match(html, /id="core-agent"/); assert.match(html, /id="local-model-who"/);
  assert.match(app, /agent: selectedAgent/); assert.match(app, /event\.type === 'agent'/); assert.match(app, /api\('modelAssign', \{ key, model \}\)/);
});
