// E.D.E.N. の記憶。Project Artemis の _sync（NOW.md + 詳細）と同じ二層構造を、区画（scope）ごとに持つ。
//   <dir>/INDEX.md          上書き・2,000字以内 — 毎回読むのはこれだけ
//   <dir>/topics/<slug>.md  テーマ別の抽象ノート。索引が指したときだけ読む
//   <dir>/episodes/YYYY-MM.jsonl  生の出来事。追記のみ・月別（状態と履歴を混ぜない）
// 抽象化（出来事 → ノート → 索引）は無料のローカルモデルが行う（08_トークン消費削減方針.md）。
//
// v2.0（2026-11-13）: 区画を追加。personal は従来のシエルの記憶（memory/）をそのまま引き継ぎ、
// ジャービス・ラファエル・シエル・カーディナルが共有する。workspaceProject（しおん）、artemis（アルテミス・アビス）、
// common（カレッタ・デウス）は memory/scopes/<scope>/。区画をまたいで混ぜない。
// 整理のたびに索引とノートを共有脳 _brain/20_ai_memory/<区分>/ へ写し、Claude Code / Codex / Gemini も読めるようにする。
import {existsSync} from 'node:fs';
import {appendFile, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const base = process.env.EDEN_PUBLIC_MEMORY_DIR || join(root, 'memory');
const brainRoot = process.env.EDEN_PUBLIC_BRAIN_DIR || join(root, 'data', 'brain');
const model = process.env.EDEN_PUBLIC_MEMORY_MODEL || 'gemma4:12b', indexLimit = 2000, topicLimit = 2500, consolidateEvery = 12;
export const scopes = {
  personal: {label: 'マスター（本人）の記憶', brain: 'common'},
  workspaceProject: {label: 'プロジェクトの記憶', brain: 'workspaceProject'},
  artemis: {label: 'Project Artemis の記憶', brain: 'artemis'},
  common: {label: '共通の記憶', brain: 'common'},
};
export const topics = {master: 'マスターの好み・事実・目標', maintenance: 'E.D.E.N.保守で得た知見（原因と対策）', projects: '進行中の取り組み', episodes: '最近の出来事の要約'};
const consolidating = new Map();

const scopeOf = scope => Object.hasOwn(scopes, scope) ? scope : 'personal';
const dirOf = scope => scope === 'personal' ? base : join(base, 'scopes', scope);
const clip = (text, n) => { const chars = [...String(text)]; return chars.length > n ? chars.slice(0, n).join('') + '…' : chars.join(''); };
async function read(file, fallback = '') { try { return await readFile(file, 'utf8'); } catch { return fallback; } }
async function state(dir) { try { return JSON.parse(await read(join(dir, 'state.json'), '{}')); } catch { return {}; } }
async function local(system, user, predict = 600) {
  const r = await fetch('http://127.0.0.1:11434/api/chat', {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(120000),
    body: JSON.stringify({model, stream: false, think: false, keep_alive: '5m', options: {num_ctx: 8192, temperature: 0.2, num_predict: predict}, messages: [{role: 'system', content: system}, {role: 'user', content: user}]})});
  if (!r.ok) throw Error('local model unavailable');
  return ((await r.json()).message?.content || '').trim();
}

export async function memoryIndex(scope = 'personal') { return read(join(dirOf(scopeOf(scope)), 'INDEX.md')); }
// 索引は毎回。ノートは話題が触れたときだけ（有料エージェントに渡す文脈も小さく保つ）。
export async function recall(query = '', limit = 2500, scope = 'personal') {
  const dir = dirOf(scopeOf(scope)), parts = [await memoryIndex(scope)];
  const wants = {master: /好み|呼び方|覚えて|私|マスター|目標|予定/, maintenance: /バグ|不具合|修正|直|エラー|遅い|声|音声|改修|アプデ|デバッグ|機能/, projects: /プロジェクト|進捗|Artemis|アルテミス|プロジェクト|プロジェクト|開発|取り組み|記事|商品/, episodes: /前回|この前|さっき|最近|昨日|続き/};
  for (const [slug, pattern] of Object.entries(wants)) if (pattern.test(query)) { const note = await read(join(dir, 'topics', slug + '.md')); if (note) parts.push(`## ${topics[slug]}\n${note}`); }
  return clip(parts.filter(Boolean).join('\n\n'), limit);
}
// 全区画の索引（カーディナル用。本人の秘書として全体を見る）。
export async function recallAll(limit = 3000) {
  const parts = [];
  for (const scope of Object.keys(scopes)) { const index = await memoryIndex(scope); if (index.trim()) parts.push(`【${scopes[scope].label}】\n${index.trim()}`); }
  return clip(parts.join('\n\n'), limit);
}

export async function remember(event, scope = 'personal') {
  scope = scopeOf(scope); const dir = dirOf(scope), episodesDir = join(dir, 'episodes');
  await mkdir(episodesDir, {recursive: true});
  const entry = {at: new Date().toISOString(), ...event};
  await appendFile(join(episodesDir, entry.at.slice(0, 7) + '.jsonl'), JSON.stringify(entry) + '\n');
  const s = await state(dir); s.pending = (s.pending || 0) + 1; await writeFile(join(dir, 'state.json'), JSON.stringify(s));
  // 保守の結果と「覚えて」は即整理。会話はまとめて整理（手間を減らす）。
  if (event.kind === 'maintenance' || event.kind === 'explicit' || s.pending >= consolidateEvery) consolidate(scope).catch(() => {});
  return entry;
}

export function consolidate(scope = 'personal') {
  scope = scopeOf(scope);
  if (consolidating.has(scope)) return consolidating.get(scope);
  const job = (async () => {
    const dir = dirOf(scope), topicsDir = join(dir, 'topics'), episodesDir = join(dir, 'episodes'), label = scopes[scope].label;
    const s = await state(dir), since = s.consolidatedAt || '';
    const files = existsSync(episodesDir) ? (await readdir(episodesDir)).filter(f => f.endsWith('.jsonl')).sort().slice(-2) : [];
    const fresh = (await Promise.all(files.map(f => read(join(episodesDir, f))))).join('').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e && e.at > since);
    if (!fresh.length) return;
    await mkdir(topicsDir, {recursive: true});
    const events = clip(fresh.map(e => JSON.stringify(e)).join('\n'), 7000);
    for (const [slug, topic] of Object.entries(topics)) {
      if (slug === 'maintenance' && scope !== 'personal') continue;
      const current = await read(join(topicsDir, slug + '.md'));
      const updated = await local(
        `あなたは記憶の整理係。${label}のうち「${topic}」のノートを更新する。新しい出来事から、このテーマに関係する事実・傾向・教訓だけを抽象化して統合する。個々の会話の逐語は残さず、一般化した箇条書きにする。古くなった内容・重複は削り、既存ノートと矛盾する新しい事実があれば新しい方に直す。トークンやパスワード等の秘密情報、他人の個人情報は書かない。関係する出来事が無ければ、既存ノートをそのまま返す。出力はMarkdownの箇条書きのみ、${topicLimit}字以内。`,
        `既存ノート:\n${current || '（なし）'}\n\n新しい出来事(JSONL):\n${events}`, 900).catch(() => current);
      if (updated && updated !== current) await writeFile(join(topicsDir, slug + '.md'), clip(updated, topicLimit) + '\n');
    }
    const slugs = Object.keys(topics).filter(slug => slug !== 'maintenance' || scope === 'personal');
    const notes = (await Promise.all(slugs.map(async slug => `### ${slug}（${topics[slug]}）\n${await read(join(topicsDir, slug + '.md'))}`))).join('\n');
    const index = await local(
      `${label}の索引を作る。各テーマを2〜4行で抽象的に要約し、どのテーマに詳細があるかが分かるようにする。見出しは「## テーマ名」。秘密情報は書かない。${indexLimit}字以内。`, notes, 800).catch(() => '');
    if (index) await writeFile(join(dir, 'INDEX.md'), `# ${scope === 'personal' ? 'シエルの記憶' : label}（索引・自動更新）\n\n${clip(index, indexLimit)}\n`);
    await writeFile(join(dir, 'state.json'), JSON.stringify({...s, pending: 0, consolidatedAt: fresh.at(-1).at}));
    await shareToBrain(scope).catch(() => {});
  })().finally(() => consolidating.delete(scope));
  consolidating.set(scope, job);
  return job;
}

// 共有脳へ写す（正本は memory/ 側。共有脳のファイルは鏡で、毎回上書き）。
// eden-brain の GAS が 20_ai_memory を「AI記憶」ドキュメントへまとめ、ノートブック経由で他のAIも読める。
export async function shareToBrain(scope = 'personal') {
  scope = scopeOf(scope);
  const target = join(brainRoot, scopes[scope].brain);
  if (!existsSync(target)) return {shared: false};
  const dir = dirOf(scope), index = await memoryIndex(scope);
  if (!index.trim()) return {shared: false};
  const notes = [];
  for (const slug of Object.keys(topics)) { const note = await read(join(dir, 'topics', slug + '.md')); if (note.trim()) notes.push(`## ${topics[slug]}\n${note.trim()}`); }
  const body = `---\nname: eden-memory-${scope}\ndescription: E.D.E.N.（ローカルAI）が会話から抽象化した${scopes[scope].label}。自動更新・鏡写し（正本は Project Artemi/apps/personal-ai/memory）\n---\n\n${index.trim()}\n\n${notes.join('\n\n')}\n`;
  await writeFile(join(target, `eden__memory__${scope}.md`), body);
  return {shared: true};
}
export async function memoryStatus() {
  const result = {};
  for (const scope of Object.keys(scopes)) { const dir = dirOf(scope), s = await state(dir); result[scope] = {label: scopes[scope].label, hasIndex: !!(await memoryIndex(scope)).trim(), pending: s.pending || 0, consolidatedAt: s.consolidatedAt || ''}; }
  return result;
}
