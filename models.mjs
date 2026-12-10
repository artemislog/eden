// E.D.E.N. v2.1 — ローカルモデルの管理（一覧・追加・更新・人格への割り当て）。
// カタログは models.catalog.json（手で書き換えてよい。新しいモデルが出たら1行足すだけ）。
// 割り当ては model-settings.json に保存する。取得は Ollama の /api/pull（無料・PC内）。クラウド課金モデルは拒否する。
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { personaIds } from './public/persona-meta.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const catalogFile = join(root, 'models.catalog.json');
const settingsFile = process.env.EDEN_PUBLIC_MODEL_SETTINGS || join(root, 'model-settings.json');
const ollama = 'http://127.0.0.1:11434';
const nameOk = name => typeof name === 'string' && name.length <= 120 && /^[a-z0-9][a-z0-9._\/-]*(?::[A-Za-z0-9._-]+)?$/.test(name) && !/cloud/i.test(name);
// 全てのAI（表の3人・ラファエル配下のエージェント・アビス）と、創作スタジオ・合議に、それぞれモデルを割り当てられる。
export const assignable = [...personaIds, 'studio', 'council', 'manga'];

// 人格ごとの既定の優先順（上から、入っているものを使う）。割り当てが保存されていればそちらを優先。
export const preference = {
  jarvis: ['qwen3.5:9b', 'gemma4:e4b', 'gemma3:4b'],
  raphael: ['gemma4:12b', 'qwen3.5:9b', 'gemma3:12b'],
  ciel: ['gemma4:26b', 'gemma4:31b', 'qwen3.8:27b', 'qwen3.5:27b', 'gemma3:27b', 'gemma4:12b', 'gemma3:12b'],
  // エージェントの既定はラファエルと同じモデル（報告→ラファエルの伝達で、モデルの入れ替えが起きない）。
  cardinal: ['gemma4:12b', 'qwen3.5:9b', 'gemma4:26b'],
  shion: ['gemma4:12b', 'qwen3.5:9b', 'gemma3:12b'],
  artemis: ['gemma4:12b', 'gemma4:26b', 'qwen3.5:9b'],
  // アビス（シークレットモード）: PC内でいちばん創作に向くモデルを標準にする。最新・最大のQwenを先に、無ければ大きい順。
  abyss: ['qwen3.8:27b', 'qwen3.6:27b', 'qwen3.5:27b', 'gemma4:31b', 'gemma4:26b', 'qwen3.5:9b', 'gemma4:12b'],
  caretta: ['gemma4:12b', 'qwen3.5:9b', 'gemma3:12b'],
  council: ['qwen3.5:9b', 'gemma4:12b'],                                   // 合議（ラファエルが全員に諮る）は何度も呼ぶので、GPUに収まる速いモデルで通す
  studio: ['qwen3.5:9b', 'gemma4:12b'],
  manga: ['gemma4:26b', 'gemma4:31b', 'qwen3.5:27b', 'gemma4:12b', 'qwen3.5:9b'],             // v3.0 漫画のネーム（長文。GPUとCPUに分けても速いMoEを先に）                                    // 絵コンテ・プロンプト作成用（速さ優先）
};

let settingsCache = null;
async function settings() {
  if (settingsCache) return settingsCache;
  try { settingsCache = JSON.parse(await readFile(settingsFile, 'utf8')); } catch { settingsCache = {}; }
  settingsCache.assign ||= {};
  // v2.0 の「secret」の割り当ては、アビスへ引き継ぐ。
  if (settingsCache.assign.secret) { settingsCache.assign.abyss ||= settingsCache.assign.secret; delete settingsCache.assign.secret; }
  return settingsCache;
}
export async function catalog() {
  try { const data = JSON.parse(await readFile(catalogFile, 'utf8')); return Array.isArray(data.models) ? data.models.filter(m => nameOk(m.id)) : []; } catch { return []; }
}
export async function installed() {
  try {
    const d = await (await fetch(ollama + '/api/tags', {signal: AbortSignal.timeout(2500)})).json();
    return (d.models || []).filter(m => !m.remote_host && !m.name.includes('cloud')).map(m => ({name: m.name, size: m.size, modified: m.modified_at, digest: (m.digest || '').slice(0, 12), family: m.details?.family || '', params: m.details?.parameter_size || ''}));
  } catch { return []; }
}
// 使うモデルを決める: 画面での明示指定 → 保存した割り当て → 既定の優先順 → 何か入っているもの。
export function pickModel(names, requested, key = 'jarvis', assign = {}) {
  if (key === 'secret') key = 'abyss';
  if (requested) { if (!names.includes(requested)) throw new Error('選択したモデルはPC内にありません。モデルを選び直してください。'); return requested; }
  if (assign[key] && names.includes(assign[key])) return assign[key];
  for (const name of preference[key] || preference.jarvis) if (names.includes(name)) return name;
  return names.includes('gemma3:4b') ? 'gemma3:4b' : names[0];
}
export async function resolveModel(requested, key) {
  const names = (await installed()).map(m => m.name);
  return pickModel(names, requested, key, (await settings()).assign);
}

// 取得・更新。1本ずつ進め、進み具合を覚えておく（画面が閉じても続く）。
const pulls = new Map();
let queue = Promise.resolve();
function startPull(name) {
  if (!nameOk(name)) throw new Error('モデル名が正しくありません（クラウド課金モデルは追加できません）。');
  const current = pulls.get(name);
  if (current && ['queued', 'running'].includes(current.status)) return current;
  const job = {name, status: 'queued', percent: 0, detail: '順番待ち', startedAt: new Date().toISOString()};
  pulls.set(name, job);
  queue = queue.then(async () => {
    job.status = 'running'; job.detail = '接続中';
    try {
      const r = await fetch(ollama + '/api/pull', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({model: name, stream: true})});
      if (!r.ok || !r.body) throw new Error('Ollamaに接続できません。');
      const decoder = new TextDecoder(); let buffer = '';
      for await (const chunk of r.body) {
        buffer += decoder.decode(chunk, {stream: true});
        let cut; while ((cut = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, cut).trim(); buffer = buffer.slice(cut + 1); if (!line) continue;
          let event; try { event = JSON.parse(line); } catch { continue; }
          if (event.error) throw new Error(String(event.error).slice(0, 200));
          if (event.total) job.percent = Math.round((event.completed || 0) / event.total * 1000) / 10;
          job.detail = String(event.status || '').slice(0, 80);
        }
      }
      job.status = 'done'; job.percent = 100; job.detail = '最新です';
    } catch (e) { job.status = 'failed'; job.detail = e.message || '取得できませんでした'; }
    job.finishedAt = new Date().toISOString();
  });
  return job;
}

export async function modelData(kind, body = {}) {
  if (kind === 'modelList') {
    const [list, cat, s] = await Promise.all([installed(), catalog(), settings()]);
    const names = list.map(m => m.name);
    const effective = Object.fromEntries(assignable.map(key => [key, pickModel(names, '', key, s.assign) || '']));
    return {installed: list, catalog: cat.map(m => ({...m, installed: names.includes(m.id)})), assign: s.assign, effective, pulls: [...pulls.values()], settingsFile: 'model-settings.json', catalogFile: 'models.catalog.json'};
  }
  if (kind === 'modelPull') return {job: startPull(body.name)};
  if (kind === 'modelUpdateAll') {
    // 入っているモデルを全部引き直す（Ollamaは変わった層だけ取得する）。
    const list = await installed(); if (!list.length) throw new Error('Ollamaが起動していないか、モデルがありません。');
    return {jobs: list.filter(m => nameOk(m.name)).map(m => startPull(m.name))};
  }
  if (kind === 'modelAssign') {
    if (!assignable.includes(body.key)) throw new Error('割り当て先が正しくありません。');
    const s = await settings();
    if (!body.model) delete s.assign[body.key];
    else { if (!nameOk(body.model) || !(await installed()).some(m => m.name === body.model)) throw new Error('PC内にあるモデルを選んでください。'); s.assign[body.key] = body.model; }
    await writeFile(settingsFile, JSON.stringify(s, null, 2));
    return modelData('modelList');
  }
  throw new Error('未対応のモデル操作です。');
}
// 指定モデルをメモリから降ろす（シークレット終了時、画像生成の前）。
export async function unloadModels(only) {
  try {
    const d = await (await fetch(ollama + '/api/ps', {signal: AbortSignal.timeout(2500)})).json();
    await Promise.all((d.models || []).filter(m => !only || m.name === only).map(m => fetch(ollama + '/api/generate', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({model: m.name, keep_alive: 0})}).catch(() => {})));
    return {unloaded: (d.models || []).length};
  } catch { return {unloaded: 0}; }
}
