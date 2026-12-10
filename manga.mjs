// E.D.E.N. v3.0 — 漫画スタジオ。ネーム（設計図）→ コマ割り → 作画 → ふきだし → 部分修正 → 書き出し。
// 作画は作画エンジン（comfy.mjs、Docker の ComfyUI）、ネームはPC内のLLM（または契約内の Claude Code）。
// 作品は「ピクチャ\EDEN Studio\manga\<id>」に保存。シークレットの作品はメモリにだけ置き、終了で消す。
import { mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { queueJob, refData, studioOutputRoot, studyMaterial, studyStyle, studioLlm } from './studio.mjs';
import { ensureEngine, engineState, engineRelease, engineStop, runGraph, runTrainer, engineCall, engineUpload, engineGet, engineUp } from './comfy.mjs';
import { panelGraph, inpaintGraph, eraseGraph, kontextGraph } from './manga-graphs.mjs';
import { layoutPage, drawSize, placeBalloons } from './public/manga-layout.mjs';
import { resolveModel, unloadModels } from './models.mjs';
import { claudeChat, claudeAvailable } from './engines.mjs';

const root = process.env.EDEN_PUBLIC_MANGA_DIR || join(studioOutputRoot, 'manga');
const projects = new Map();      // id → 作品（開いたもの）
const memImages = new Map();     // シークレットの絵: "id/key" → PNG
const newId = () => randomBytes(8).toString('hex');
const isId = v => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v);
const str = (v, n) => typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, n) : '';
const num = (v, lo, hi, d) => Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d;
const pick = (v, list, d) => list.includes(v) ? v : d;

// ---- 描いてはいけないもの: 未成年に見える人物の性的な描写。シークレットでも止める。 ----
const minorWords = /\b(loli|lolicon|shota|shotacon|child|children|kid|kids|toddler|minor|underage|elementary school|preschool|baby)\b/i;
const sexualWords = /\b(nsfw|nude|naked|nipples?|sex|sexual|penis|vagina|pussy|cum|explicit|erotic|hentai|porn|lewd|topless|bottomless|genitals?)\b/i;
function guard(text) { if (minorWords.test(text) && sexualWords.test(text)) throw new Error('未成年に見える人物の性的な描写は描けません。指示を変えてください。'); }

// ---- 絵の指示（NoobAI-XL は Danbooru 形式のタグがいちばん効く） ----
const QUALITY_TAGS = 'masterpiece, best quality, newest, absurdres, highres';
// 「comic」はコマ割りされた絵（中にさらにコマや文字）を呼ぶので入れない。1コマ＝1枚の絵として描かせる。
const MONO_TAGS = 'monochrome, greyscale, screentone, hatching, lineart';
const BASE_NEG = 'worst quality, low quality, normal quality, lowres, bad anatomy, bad hands, extra digits, fewer digits, missing fingers, extra arms, jpeg artifacts, signature, watermark, username, artist name, text, english text, japanese text, speech bubble, logo, comic, 4koma, multiple panels, multiple views, split screen, panel border, border, frame, blurry, sketch, unfinished';
const ascii = v => String(v || '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();
export function panelPrompt(project, panel, extra = '') {
  const mono = project.settings.mono !== false;
  const chars = (panel.chars || []).map(id => project.characters.find(c => c.id === id)).filter(Boolean);
  // 人数タグ（1girl, 2boys …）は登場人物の一覧から決める。ネームの書き手が数え違えても、絵の人数が狂わない。
  let tags = ascii(panel.tags);
  if (chars.length && chars.every(c => c.gender === 'girl' || c.gender === 'boy')) {
    tags = tags.replace(/\b(\d\+?(girls?|boys?|others?)|multiple (girls|boys)|solo|no humans)\b\s*,?/gi, ' ').replace(/(,\s*)+/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '');
    const girls = chars.filter(c => c.gender === 'girl').length, boys = chars.filter(c => c.gender === 'boy').length, others = 0;
    const count = (n, word) => n ? (n >= 6 ? `6+${word}s` : n === 1 ? `1${word}` : `${n}${word}s`) : '';
    tags = [count(girls, 'girl'), count(boys, 'boy'), count(others, 'other'), chars.length === 1 && 'solo', tags].filter(Boolean).join(', ');
  }
  // 引きの絵では背景を描き込ませる（人物だけが浮いた、背景の無いコマを防ぐ）
  const scenery = ['wide', 'full', 'cowboy'].includes(panel.shot) && 'detailed background, scenery';
  const positive = [QUALITY_TAGS, mono && MONO_TAGS, ...chars.map(c => c.lora?.trigger && ascii(c.lora.trigger)), tags, scenery, ...chars.map(c => ascii(c.tags)), ascii(extra), ascii(project.settings.style?.tags), ascii(project.settings.extraTags)].filter(Boolean).join(', ');
  const negative = [BASE_NEG, mono && 'color, colored, colorful', !project.secret && 'nsfw, nude, nipples', ascii(project.settings.extraNegative)].filter(Boolean).join(', ');
  guard(positive);
  return { positive, negative };
}

// ---- ネーム（漫画の設計図）を書く ----
export function nameRule(pages, secret) {
  return `あなたは商業誌で連載を持つ漫画家の、原作とネームの担当。依頼から、${pages}ページの読切漫画のネームを作る。
【構成】1ページ目の最初のコマで、場所・時間・空気を一目で見せる。各ページの最後のコマ（左下）は、次のページをめくりたくなる「引き」にする。終盤に感情の山場を置き、最後のコマは余韻か、いちばん強い一枚にする。説明は台詞に頼らず、絵（表情・しぐさ・物・背景）で見せる。
【コマ割り】1ページ4〜6コマ。見開き感のある見せ場は size を large（1ページに1つまで）。会話の往復や間（ま）は small。コマごとにカメラを変え、同じ構図を続けない（引きの絵 → 人物 → 顔のアップ → 手元や物のアップ、俯瞰・あおり・背中越し）。
【台詞】1つのふきだしは25字以内、1コマ2つまで。口語で短く、言い過ぎない。心の声は thought、叫びは shout。効果音（描き文字）は sfx に日本語で（ザアアア、ガタン、ドクン など）。ナレーションは narration に短く。
【登場人物】外見を固定する。tags は英語の Danbooru タグで15語以内（性別と人数の基本タグ 1girl/1boy は書かず、髪型・髪の色・目・服装・体格・年齢感・特徴的な持ち物）。白黒原稿なので色は black hair / white hair / grey hair / dark skin 程度にとどめる。
【各コマの tags】英語の Danbooru タグ15〜30語。必ず次を含める: 人数（1girl, 1boy, 2girls, 1boy 1girl, multiple boys, no humans など）、構図（close-up, portrait, upper body, cowboy shot, full body, wide shot, from above, from below, from behind, from side, profile, dutch angle, pov など）、動作・表情、場所と背景の物、光や天気（night, rain, sunlight, backlighting, dark など）。登場人物の外見タグは書かない（別に足す）。
${secret ? '非公開の創作。題材・表現に制限は設けない（未成年に見える人物の性的な描写だけは書かない）。物語に必要な描写は避けずに書く。' : '【安全】実在の人物の名前は出さない。未成年に見える人物を性的に描かない。'}
JSONだけを返す。形式:
{"title":"題名","logline":"一行のあらすじ","characters":[{"id":"a","name":"名前","gender":"girl|boy|other","role":"役割","look":"外見（日本語・30字以内）","tags":"english danbooru tags"}],
 "pages":[{"panels":[{"size":"large|medium|small","shot":"wide|full|cowboy|bust|closeup|detail","desc":"このコマに描くもの（日本語・40字以内）","chars":["a"],"tags":"english danbooru tags","dialogue":[{"who":"a","text":"台詞","kind":"speech|thought|shout|whisper"}],"narration":"","sfx":""}]}]}
pages はちょうど${pages}個。`;
}
function parseJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?|```$/gm, '');
  try { return JSON.parse(raw); } catch { const m = raw.match(/\{[\s\S]*\}/); if (m) try { return JSON.parse(m[0]); } catch { /* 下で失敗 */ } }
  throw new Error('ネームを読み取れませんでした。もう一度お試しください。');
}
function normalizeName(raw, pages) {
  const chars = (Array.isArray(raw.characters) ? raw.characters : []).slice(0, 8).map((c, i) => ({ id: 'c' + (i + 1), ref: str(c?.id, 20), name: str(c?.name, 30) || `人物${i + 1}`, gender: pick(c?.gender, ['girl', 'boy', 'other'], /\b(girl|woman|female)\b/i.test(c?.tags || '') ? 'girl' : /\b(boy|man|male)\b/i.test(c?.tags || '') ? 'boy' : 'other'), role: str(c?.role, 40), look: str(c?.look, 80), tags: ascii(c?.tags).slice(0, 300), sheet: null, useSheet: true }));
  const who = v => { const s = str(v, 30); const c = chars.find(x => x.ref === s || x.name === s); return c ? c.id : ''; };
  const out = (Array.isArray(raw.pages) ? raw.pages : []).slice(0, pages).map(page => ({
    id: newId(), balloons: [],
    panels: (Array.isArray(page?.panels) ? page.panels : []).slice(0, 8).map(p => ({
      id: newId(), size: pick(p?.size, ['large', 'medium', 'small'], 'medium'), shot: pick(p?.shot, ['wide', 'full', 'cowboy', 'bust', 'closeup', 'detail'], 'bust'),
      desc: str(p?.desc, 120), tags: ascii(p?.tags).slice(0, 400), chars: (Array.isArray(p?.chars) ? p.chars : []).map(who).filter(Boolean).slice(0, 4),
      dialogue: (Array.isArray(p?.dialogue) ? p.dialogue : []).slice(0, 3).map(d => ({ who: who(d?.who), text: str(d?.text, 60), kind: pick(d?.kind, ['speech', 'thought', 'shout', 'whisper'], 'speech') })).filter(d => d.text),
      narration: str(p?.narration, 60), sfx: str(p?.sfx, 16), rect: null, image: null, history: [], seed: null, view: { x: 0.5, y: 0.5, zoom: 1 }, trace: null,
    })).filter(p => p.tags || p.desc),
  })).filter(p => p.panels.length);
  for (const c of chars) delete c.ref;
  if (!out.length) throw new Error('ネームを作れませんでした。依頼を少し具体的にしてお試しください。');
  return { title: str(raw.title, 60) || '無題', logline: str(raw.logline, 160), characters: chars, pages: out };
}
export function layoutProject(project, { keepBalloons = false } = {}) {
  for (const page of project.pages) {
    const rects = layoutPage(page.panels);
    for (const p of page.panels) p.rect = rects.find(r => r.id === p.id) ? (({ x, y, w, h }) => ({ x, y, w, h }))(rects.find(r => r.id === p.id)) : null;
    if (!keepBalloons) page.balloons = page.panels.flatMap(p => p.rect ? placeBalloons(p.rect, p, p.chars) : []);
  }
  return project;
}

// ---- 物語を足していく（続きを作る・1ページを作り直す）----
// これまでの話を書き手に渡す。長い作品は、前半をあらすじに、直近のページを詳しく渡す。
export function storySoFar(project, upto = project.pages.length) {
  const name = id => project.characters.find(c => c.id === id)?.name || '';
  const pageText = (pg, i) => `${i + 1}ページ: ` + pg.panels.map((p, j) => `(${j + 1})${p.desc}${p.dialogue.length ? ' 「' + p.dialogue.map(d => (name(d.who) ? name(d.who) + ':' : '') + d.text).join('」「') + '」' : ''}${p.narration ? ' N:' + p.narration : ''}`).join(' ');
  const pages = project.pages.slice(0, upto).map(pageText);
  let text = pages.join('\n');
  if (text.length > 6000) text = '（前半は省略）\n' + pages.slice(-6).join('\n');
  return `背景・作者の設定: ${str(project.idea, 4000)}\n題名: ${project.title}\nあらすじ: ${project.logline}\n登場人物: ${project.characters.map(c => `${c.id}=${c.name}（${c.role || ''}・${c.look || ''}・tags: ${c.tags}）`).join(' / ')}\nこれまでのネーム:\n${text || '（まだ無い）'}`;
}
export function continueRule(pages, secret, from, mode) {
  const base = nameRule(pages, secret).replace(/^あなたは[^\n]*\n/, '');
  const what = mode === 'redo'
    ? `既にある読切の${from}ページ目だけを、新しく書き直す（前後のページとつながるように）。pages はちょうど1個。`
    : `連載中の漫画の続き（${from}ページ目から${from + pages - 1}ページ目まで）のネームを作る。前のページの最後の引きを受けて始め、${pages}ページの最後で次が読みたくなる引きを作る。話を急いで終わらせない（指示に「完結」とあるときだけ終わらせる）。`;
  return `あなたは商業誌で連載を持つ漫画家の、原作とネームの担当。${what}\n登場人物は、既にいる人物の id（c1 など）をそのまま使う。新しい人物を出すときだけ characters に足す（既にいる人物は書かない）。title と logline は空文字でよい。\n${base}`;
}
// 続き・作り直しのネームを、作品の人物と突き合わせて整える（既存の人物は id または名前で、新しい人物は番号を足して加える）。
export function normalizeMore(raw, project, pages) {
  const known = project.characters, added = [];
  for (const c of Array.isArray(raw.characters) ? raw.characters : []) {
    const nameOf = str(c?.name, 30); if (!nameOf || known.some(k => k.name === nameOf || k.id === str(c?.id, 8)) || added.length >= 4) continue;
    added.push({ id: 'c' + (known.length + added.length + 1), ref: str(c?.id, 20), name: nameOf, gender: pick(c?.gender, ['girl', 'boy', 'other'], 'other'), role: str(c?.role, 40), look: str(c?.look, 80), tags: ascii(c?.tags).slice(0, 300), sheet: null, useSheet: true, dataset: [], lora: null });
  }
  const all = [...known, ...added];
  const who = v => { const s = str(v, 30); const c = all.find(x => x.id === s || x.ref === s || x.name === s); return c ? c.id : ''; };
  const out = (Array.isArray(raw.pages) ? raw.pages : []).slice(0, pages).map(page => ({
    id: newId(), balloons: [],
    panels: (Array.isArray(page?.panels) ? page.panels : []).slice(0, 8).map(p => ({
      id: newId(), size: pick(p?.size, ['large', 'medium', 'small'], 'medium'), shot: pick(p?.shot, ['wide', 'full', 'cowboy', 'bust', 'closeup', 'detail'], 'bust'),
      desc: str(p?.desc, 120), tags: ascii(p?.tags).slice(0, 400), chars: (Array.isArray(p?.chars) ? p.chars : []).map(who).filter(Boolean).slice(0, 4),
      dialogue: (Array.isArray(p?.dialogue) ? p.dialogue : []).slice(0, 3).map(d => ({ who: who(d?.who), text: str(d?.text, 60), kind: pick(d?.kind, ['speech', 'thought', 'shout', 'whisper'], 'speech') })).filter(d => d.text),
      narration: str(p?.narration, 60), sfx: str(p?.sfx, 16), rect: null, image: null, history: [], seed: null, view: { x: 0.5, y: 0.5, zoom: 1 }, trace: null,
    })).filter(p => p.tags || p.desc),
  })).filter(p => p.panels.length);
  for (const c of added) delete c.ref;
  if (!out.length) throw new Error('続きのネームを作れませんでした。もう一度お試しください。');
  return { pages: out, added };
}
// 書き手を呼ぶ（PC内・アビス・Claude Code）。
async function callWriter({ writer, secret, system, request, pages, signal, environment, cwd }) {
  if (writer === 'claude' && !secret) return (await claudeChat({ system, messages: [{ role: 'user', content: request }], signal, environment, cwd, timeout: 600000 })).text;
  const model = await resolveModel('', writer === 'abyss' || writer === 'deep' ? 'abyss' : 'manga');
  return JSON.stringify(await studioLlm(system, request, { json: true, predict: 1200 * pages + 800, temperature: 0.85, model, signal, ctx: 16384 }));
}

// ---- 保存と読み込み ----
const dirOf = id => join(root, id);
async function persist(project) {
  project.updatedAt = new Date().toISOString();
  if (project.secret) return;
  await mkdir(join(dirOf(project.id), 'img'), { recursive: true });
  await writeFile(join(dirOf(project.id), 'project.json'), JSON.stringify(project));
}
async function putImage(project, buffer) {
  const key = newId();
  if (project.secret) memImages.set(project.id + '/' + key, buffer);
  else { await mkdir(join(dirOf(project.id), 'img'), { recursive: true }); await writeFile(join(dirOf(project.id), 'img', key + '.png'), buffer); }
  return key;
}
export async function mangaImage(id, key) {
  if (!isId(id) || !isId(key)) return null;
  const memory = memImages.get(id + '/' + key); if (memory) return memory;
  if (projects.get(id)?.secret) return null;
  return readFile(join(dirOf(id), 'img', key + '.png')).catch(() => null);
}
async function imageB64(project, key) { const data = key && await mangaImage(project.id, key); return data ? data.toString('base64') : null; }
async function open(id) {
  if (!isId(id)) throw new Error('作品の指定が正しくありません。');
  if (projects.has(id)) return projects.get(id);
  let data; try { data = JSON.parse(await readFile(join(dirOf(id), 'project.json'), 'utf8')); } catch { throw new Error('その作品は見つかりません（シークレットの作品は終了で消えます）。'); }
  data.id = id; data.secret = false; projects.set(id, data); return data;
}
const knownKeys = project => new Set([...project.pages.flatMap(pg => pg.panels.flatMap(p => [p.image, p.trace, ...(p.history || [])])), ...project.characters.flatMap(c => [c.sheet, ...(c.dataset || [])]), ...(project.settings.style?.keys || [])].filter(Boolean));
// 画面から戻ってきた作品を検める（絵の鍵は、もともと持っていたものだけ通す）。
function sanitize(input, existing) {
  const keys = knownKeys(existing), key = v => (isId(v) && keys.has(v) ? v : null);
  const characters = (Array.isArray(input.characters) ? input.characters : []).slice(0, 8).map((c, i) => ({ id: str(c?.id, 8) || 'c' + (i + 1), name: str(c?.name, 30), gender: pick(c?.gender, ['girl', 'boy', 'other'], 'other'), role: str(c?.role, 40), look: str(c?.look, 80), tags: ascii(c?.tags).slice(0, 300), sheet: key(c?.sheet), useSheet: c?.useSheet !== false,
    dataset: (Array.isArray(c?.dataset) ? c.dataset : []).map(key).filter(Boolean).slice(0, 40), lora: cleanLora(c?.lora) }));
  const ids = new Set(characters.map(c => c.id));
  const balloon = b => ({ id: str(b?.id, 12) || newId().slice(0, 8), kind: pick(b?.kind, ['speech', 'thought', 'shout', 'whisper', 'narration', 'sfx'], 'speech'), text: str(b?.text, 80), who: str(b?.who, 8),
    x: num(b?.x, -100, 1100, 500), y: num(b?.y, -100, 1514, 500), tail: b?.tail && typeof b.tail === 'object' ? { x: num(b.tail.x, -100, 1100, 500), y: num(b.tail.y, -100, 1514, 500) } : null, size: num(b?.size, 20, 200, 56), rotate: num(b?.rotate, -45, 45, 0), scale: num(b?.scale, 0.5, 2.5, 1) });
  const pages = (Array.isArray(input.pages) ? input.pages : []).slice(0, 24).map(pg => ({
    id: isId(pg?.id) ? pg.id : newId(),
    balloons: (Array.isArray(pg?.balloons) ? pg.balloons : []).slice(0, 40).map(balloon).filter(b => b.text),
    panels: (Array.isArray(pg?.panels) ? pg.panels : []).slice(0, 10).map(p => ({
      id: isId(p?.id) ? p.id : newId(), size: pick(p?.size, ['large', 'medium', 'small'], 'medium'), shot: pick(p?.shot, ['wide', 'full', 'cowboy', 'bust', 'closeup', 'detail'], 'bust'),
      desc: str(p?.desc, 120), tags: ascii(p?.tags).slice(0, 400), chars: (Array.isArray(p?.chars) ? p.chars : []).filter(c => ids.has(c)).slice(0, 4),
      dialogue: (Array.isArray(p?.dialogue) ? p.dialogue : []).slice(0, 3).map(d => ({ who: str(d?.who, 8), text: str(d?.text, 60), kind: pick(d?.kind, ['speech', 'thought', 'shout', 'whisper'], 'speech') })).filter(d => d.text),
      narration: str(p?.narration, 60), sfx: str(p?.sfx, 16),
      rect: p?.rect && typeof p.rect === 'object' ? { x: num(p.rect.x, 0, 1000, 0), y: num(p.rect.y, 0, 1414, 0), w: num(p.rect.w, 20, 1000, 300), h: num(p.rect.h, 20, 1414, 300) } : null,
      image: key(p?.image), history: (Array.isArray(p?.history) ? p.history : []).map(key).filter(Boolean).slice(-12), seed: Number.isInteger(p?.seed) ? p.seed : null,
      view: { x: num(p?.view?.x, 0, 1, 0.5), y: num(p?.view?.y, 0, 1, 0.5), zoom: num(p?.view?.zoom, 1, 3, 1) }, trace: key(p?.trace),
    })),
  })).filter(pg => pg.panels.length);
  const s = input.settings || {};
  return { ...existing, title: str(input.title, 60) || existing.title, logline: str(input.logline, 160), characters, pages: pages.length ? pages : existing.pages,
    settings: { ...existing.settings, quality: pick(s.quality, ['draft', 'final'], existing.settings.quality), tone: pick(s.tone, ['tone', 'grey'], existing.settings.tone), mono: s.mono !== false,
      extraTags: ascii(s.extraTags).slice(0, 200), extraNegative: ascii(s.extraNegative).slice(0, 200), style: existing.settings.style ? { ...existing.settings.style, weight: num(s.style?.weight, 0, 1.2, existing.settings.style.weight) } : null } };
}
export async function mangaList() {
  const list = [];
  for (const id of await readdir(root).catch(() => [])) {
    if (!isId(id)) continue;
    try { const p = projects.get(id) || JSON.parse(await readFile(join(dirOf(id), 'project.json'), 'utf8')); list.push({ id, title: p.title, pages: p.pages.length, updatedAt: p.updatedAt, cover: p.pages[0]?.panels.find(x => x.image)?.image || null }); } catch { /* 壊れたものは出さない */ }
  }
  for (const p of projects.values()) if (p.secret) list.push({ id: p.id, title: p.title, pages: p.pages.length, updatedAt: p.updatedAt, cover: p.pages[0]?.panels.find(x => x.image)?.image || null, secret: true });
  return list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 60);
}
export function cleanLora(l) {
  if (!l || typeof l !== 'object' || !/^eden\/[A-Za-z0-9_-]{1,64}\.safetensors$/.test(l.file || '')) return null;
  return { file: l.file, trigger: ascii(l.trigger).slice(0, 40), strength: num(l.strength, 0, 1.5, 0.85), on: l.on !== false, steps: Number.isInteger(l.steps) ? l.steps : null, trainedAt: str(l.trainedAt, 40), source: pick(l.source, ['trained', 'imported'], 'trained') };
}
export function mangaPurgeSecret() {
  let removed = 0;
  stopAllSecretExternal().catch(() => {});
  engineUp().then(up => up && engineCall('/eden/lora/delete', { prefix: 'secret-' })).catch(() => {}); // シークレットで作った LoRA も消す
  for (const [id, p] of projects) if (p.secret) { projects.delete(id); removed++; }
  for (const k of memImages.keys()) memImages.delete(k);
  return removed;
}

// Safe archive transfer. Only project content and referenced image bytes are portable.
export async function mangaExport(id) {
  const p = await open(id), clean = sanitize(p, p);
  const settings = { quality: clean.settings.quality, tone: clean.settings.tone, mono: clean.settings.mono, extraTags: clean.settings.extraTags, extraNegative: clean.settings.extraNegative,
    style: p.settings.style ? { keys: p.settings.style.keys, weight: p.settings.style.weight, tags: str(p.settings.style.tags, 500), note: str(p.settings.style.note, 1000) } : null };
  const content = { title: clean.title, logline: clean.logline, idea: str(p.idea, 4000), characters: clean.characters, pages: clean.pages, settings };
  const images = {}; let total = 0;
  for (const key of knownKeys(content)) { const b = await mangaImage(p.id, key); if (!b) throw new Error('参照画像が欠けています。ZIP保存を中止しました。'); total += b.length; if(total > 24_000_000) throw new Error('画像合計が24MBを超えます。作品を分けてください。'); images[key] = b.toString('base64'); }
  return { archive: { app: 'E.D.E.N.', version: 1, kind: 'manga', project: content, images }, warning: 'LoRA本体・生成モデルは含みません。別環境では再設定が必要です。' };
}
function archiveImage(s) {
  if (typeof s !== 'string' || s.length > 27_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4) throw new Error('画像形式が不正です。');
  const b=Buffer.from(s,'base64');
  let width=0,height=0;
  if(b.length>=24 && b.subarray(0,8).toString('hex')==='89504e470d0a1a0a') {width=b.readUInt32BE(16);height=b.readUInt32BE(20);}
  else if(b.length>=12 && b[0]===255 && b[1]===216) {
    let at=2; while(at+4<b.length) { if(b[at++]!==255)break;while(b[at]===255)at++;const marker=b[at++];if(marker===218||marker===217)break;const length=b.readUInt16BE(at);if(length<2||at+length>b.length)break;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=7){height=b.readUInt16BE(at+3);width=b.readUInt16BE(at+5);break;}at+=length; }
  } else if(b.length>=30 && b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP') {
    const format=b.toString('ascii',12,16);
    if(format==='VP8X'){width=1+b.readUIntLE(24,3);height=1+b.readUIntLE(27,3);}
    else if(format==='VP8 ' && b.subarray(23,26).toString('hex')==='9d012a'){width=b.readUInt16LE(26)&16383;height=b.readUInt16LE(28)&16383;}
    else if(format==='VP8L' && b[20]===47){const bits=b.readUInt32LE(21);width=1+(bits&16383);height=1+((bits>>>14)&16383);}
  }
  if (!width || !height || width>8192 || height>8192 || b.length>20_000_000) throw new Error('8192px以下のPNG/JPEG/WebP画像を使用してください。');
  return b;
}
export async function mangaImport(archive, secret) {
  if (!archive || archive.app!=='E.D.E.N.' || archive.version!==1 || archive.kind!=='manga') throw new Error('漫画作品のZIPではありません。');
  const input=archive.project, images=archive.images;
  if (!input || !Array.isArray(input.pages) || !input.pages.length || input.pages.length>24 || !Array.isArray(input.characters) || input.characters.length>8 || !images || typeof images!=='object' || Array.isArray(images) || Object.keys(images).length>500) throw new Error('作品データの形式が不正です。');
  if(input.pages.some(pg=>!pg||!Array.isArray(pg.panels)||!pg.panels.length||pg.panels.length>10)) throw new Error('ページ構成が不正です。');
  let total=0; const buffers=new Map();
  for (const [k,s] of Object.entries(images)) { if(!isId(k)) throw new Error('画像識別子が不正です。'); const b=archiveImage(s); total+=b.length; if(total>24_000_000) throw new Error('画像合計は24MBまでです。'); buffers.set(k,b); }
  const s=input.settings||{}, style=s.style && typeof s.style==='object' ? { keys: (Array.isArray(s.style.keys)?s.style.keys:[]).filter(isId).slice(0,4), weight:num(s.style.weight,0,1.2,.7), tags:ascii(s.style.tags).slice(0,500), note:str(s.style.note,1000) } : null;
  const shell={id:newId(),secret:secret===true,createdAt:new Date().toISOString(),idea:str(input.idea,4000),title:'読み込んだ漫画',characters:input.characters,pages:input.pages,settings:{quality:'final',tone:'tone',mono:true,writer:secret?'secret':'local',style}};
  const p=sanitize(input,shell);
  // LoRA files are not portable or trusted; retain the label only in the ZIP, not as an executable local model selection.
  for(const c of p.characters) c.lora=null;
  const keys=knownKeys(p); for(const k of keys) if(!buffers.has(k)) throw new Error('必要な参照画像が不足しています。');
  // No writes before full validation; each import receives a new project ID.
  try {
    const mapping=new Map(); for(const k of keys) mapping.set(k,await putImage(p,buffers.get(k)));
    const remap=k=>mapping.get(k)||null;
    for(const pg of p.pages) { pg.id=newId(); for(const panel of pg.panels) { panel.id=newId(); panel.image=remap(panel.image); panel.trace=remap(panel.trace); panel.history=panel.history.map(remap).filter(Boolean); } }
    for(const c of p.characters) { c.sheet=remap(c.sheet); c.dataset=c.dataset.map(remap).filter(Boolean); }
    if(p.settings.style) p.settings.style.keys=p.settings.style.keys.map(remap).filter(Boolean);
    await persist(p); projects.set(p.id,p); return {project:p,warning:'画像・人物設定を復元しました。LoRA・モデルは必要に応じ再設定してください。画風や人物の完全一致は保証されません。'};
  } catch(e) { for(const k of memImages.keys()) if(k.startsWith(p.id+'/')) memImages.delete(k); if(!p.secret) await rm(dirOf(p.id),{recursive:true,force:true}).catch(()=>{}); throw e; }
}

// ---- 作画 ----
async function drawPanel(project, panel, { signal, onProgress, seed }) {
  if (!panel.rect) layoutProject(project, { keepBalloons: true });
  const { positive, negative } = panelPrompt(project, panel);
  const size = drawSize(panel.rect), style = project.settings.style;
  const chars = (panel.chars || []).map(id => project.characters.find(c => c.id === id)).filter(Boolean);
  // 人物の見本（キャラクター表）は、顔をそろえたい寄りのコマだけに使う。引きの絵に使うと、見本の白い背景まで写って背景が消える。
  const sheet = chars.length === 1 && !chars[0].lora && chars[0].useSheet && chars[0].sheet && ['bust', 'closeup'].includes(panel.shot) ? await imageB64(project, chars[0].sheet) : null;
  // 同じコマに LoRA を持つ人物が複数いると顔が混ざるので、それぞれの効きを弱める（2人で7割、3人以上で6割）
  const withLora = chars.filter(c => c.lora?.file && c.lora.on !== false), share = withLora.length >= 3 ? 0.6 : withLora.length === 2 ? 0.7 : 1;
  const loras = withLora.map(c => ({ file: c.lora.file, strength: Math.round((c.lora.strength ?? 0.85) * share * 100) / 100 }));
  const styleImages = style?.keys?.length ? (await Promise.all(style.keys.map(k => imageB64(project, k)))).filter(Boolean) : [];
  const trace = panel.trace ? await imageB64(project, panel.trace) : null;
  panel.seed = Number.isInteger(seed) ? seed : randomInt(1, 2 ** 31 - 1);
  const [png] = await runGraph(panelGraph({ positive, negative, ...size, seed: panel.seed, quality: project.settings.quality, loras,
    style: styleImages.length ? { images: styleImages, weight: style.weight } : null, character: sheet ? { image: sheet, weight: 0.3 } : null, // 強すぎると見本の白い背景まで写る
    trace: trace ? { image: trace, strength: 0.65, kind: 'lineart' } : null }), { signal, onProgress });
  if (!png) throw new Error('絵を受け取れませんでした。');
  const key = await putImage(project, png);
  panel.image = key; panel.history = [...(panel.history || []), key].slice(-12);
  return key;
}
async function drawSheet(project, character, { signal, onProgress }) {
  const positive = [QUALITY_TAGS, project.settings.mono !== false && MONO_TAGS, 'solo, cowboy shot, standing, looking at viewer, white background, simple background', ascii(character.tags)].filter(Boolean).join(', ');
  guard(positive);
  const [png] = await runGraph(panelGraph({ positive, negative: BASE_NEG + (project.settings.mono !== false ? ', color' : '') + (project.secret ? '' : ', nsfw, nude'), width: 832, height: 1216, seed: randomInt(1, 2 ** 31 - 1), quality: project.settings.quality }), { signal, onProgress });
  character.sheet = await putImage(project, png);
  return character.sheet;
}
async function prepareGpu(step) { step(undefined, '作画エンジンを準備しています'); await unloadModels().catch(() => {}); await ensureEngine(stage => step(undefined, stage)); }

// ---- 窓口（/api/manga） ----
export async function mangaApi(kind, body, { environment, offline, cwd }) {
  if (kind === 'mangaState') { const [engine, list] = await Promise.all([engineState(), mangaList()]); return { engine, projects: list, claude: claudeAvailable() }; }
  if (kind === 'mangaEngineStart') return queueJob({ type: 'manga', secret: false }, async ({ step }) => { await ensureEngine(stage => step(0.3, stage)); return { engine: await engineState() }; });
  if (kind === 'mangaExport') return mangaExport(body.id);
  if (kind === 'mangaImport') return mangaImport(body.archive, body.secret === true);
  if (kind === 'mangaList') return { projects: await mangaList() };
  if (kind === 'mangaLoad') return { project: await open(body.id) };
  if (kind === 'mangaDelete') { const p = await open(body.id); projects.delete(p.id); if (!p.secret) await rm(dirOf(p.id), { recursive: true, force: true }); return { projects: await mangaList() }; }
  if (kind === 'mangaSave') { const p = await open(body.project?.id); const next = sanitize(body.project || {}, p); if (body.relayout) layoutProject(next, { keepBalloons: body.relayout !== 'all' }); projects.set(p.id, next); await persist(next); return { project: next }; }
  if (kind === 'mangaUse') { const p = await open(body.id), panel = p.pages.flatMap(pg => pg.panels).find(x => x.id === body.panelId); if (!panel || !panel.history.includes(body.key)) throw new Error('その絵は見つかりません。'); panel.image = body.key; await persist(p); return { project: p }; }

  if (kind === 'mangaName') {
    const idea = str(body.idea, 4000), pages = num(body.pages, 1, 8, 4), secret = body.secret === true;
    const writer = secret ? (body.writer === 'abyss' ? 'abyss' : 'secret') : pick(body.writer, ['local', 'deep', 'claude'], 'local');
    if (idea.length < 2) throw new Error('どんな漫画にするかを書いてください。');
    const refBuffers = (Array.isArray(body.refs) ? body.refs : []).slice(0, 4).map(refData).filter(Boolean);
    return queueJob({ type: 'manga', secret }, async ({ signal, step }) => {
      await engineRelease().catch(() => {}); // 文章を書くモデルにGPUを返す
      step(0.02, '資料を読んでいます');
      const material = await studyMaterial(idea, { signal, offline, secret, step: (p, s) => step(0.05, s) }).catch(e => { if (signal.aborted) throw e; return null; });
      const style = refBuffers.length ? await studyStyle(refBuffers, { signal, step: (p, s) => step(0.08, s) }) : null;
      const request = [idea, material?.brief && `\n${material.brief}\n（資料の事実は変えない。${secret ? '' : '実在の人物は名前を出さず、立場や役割で描く。'}）`].filter(Boolean).join('\n');
      step(0.1, writer === 'claude' ? 'Claude Code がネームを書いています' : 'ネームを書いています（数分かかります）');
      let text;
      if (writer === 'claude') text = (await claudeChat({ system: nameRule(pages, false), messages: [{ role: 'user', content: request }], signal, environment, cwd, timeout: 600000 })).text;
      else {
        const model = await resolveModel('', writer === 'abyss' ? 'abyss' : writer === 'deep' ? 'abyss' : 'manga');
        text = JSON.stringify(await studioLlm(nameRule(pages, secret), request, { json: true, predict: 1200 * pages + 800, temperature: 0.85, model, signal, ctx: 16384 }));
      }
      const name = normalizeName(parseJson(text), pages);
      const project = { id: newId(), secret, createdAt: new Date().toISOString(), idea, ...name,
        settings: { quality: pick(body.quality, ['draft', 'final'], 'final'), tone: pick(body.tone, ['tone', 'grey'], 'tone'), mono: body.mono !== false, writer, extraTags: ascii(body.extraTags).slice(0, 200), extraNegative: '', style: null },
        material: material ? { sources: material.sources, summary: material.summary, hooks: material.hooks } : null };
      if (refBuffers.length) project.settings.style = { keys: await Promise.all(refBuffers.map(b => putImage(project, b))), weight: 0.7, tags: style?.tags || '', note: style?.note || '' };
      layoutProject(project);
      projects.set(project.id, project); await persist(project);
      return { project };
    });
  }

  // 続きを作る（1〜4ページ）／1ページを作り直す。draw なら、そのまま新しいページの絵も描く。
  if (kind === 'mangaContinue' || kind === 'mangaRedoPage') {
    const project = await open(body.id), redo = kind === 'mangaRedoPage';
    const index = redo ? num(body.page, 0, project.pages.length - 1, 0) : project.pages.length;
    const pages = redo ? 1 : num(body.pages, 1, 4, 1), direction = str(body.direction, 1500);
    if (project.pages.length + (redo ? 0 : pages) > 24) throw new Error('1つの作品は24ページまでです。新しい作品として続けてください。');
    const writer = project.secret ? (body.writer === 'abyss' ? 'abyss' : 'secret') : pick(body.writer, ['local', 'deep', 'claude'], project.settings.writer && ['local', 'deep', 'claude'].includes(project.settings.writer) ? project.settings.writer : 'local');
    return queueJob({ type: 'manga', secret: project.secret, label: redo ? `${index + 1}ページを作り直す` : `続き${pages}ページ` }, async ({ signal, step, job }) => {
      await engineRelease().catch(() => {});
      step(0.05, redo ? `${index + 1}ページのネームを書き直しています` : `続き（${index + 1}〜${index + pages}ページ）のネームを書いています`);
      const context = redo ? storySoFar(project) + (project.pages[index + 1] ? `\n（${index + 1}ページの後は、上の${index + 2}ページ目につながる）` : '') : storySoFar(project);
      const request = `${context}\n\n${redo ? `${index + 1}ページ目の書き直しの方向` : '続きの方向'}: ${direction || 'おまかせ（これまでの流れを自然に、面白く進める）'}`;
      const text = await callWriter({ writer, secret: project.secret, system: continueRule(pages, project.secret, index + 1, redo ? 'redo' : 'continue'), request, pages, signal, environment, cwd });
      const more = normalizeMore(parseJson(text), project, pages);
      project.characters.push(...more.added);
      if (redo) project.pages.splice(index, 1, ...more.pages); else project.pages.push(...more.pages);
      const fresh = new Set(more.pages.map(p => p.id));
      for (const pg of project.pages.filter(p => fresh.has(p.id))) { const rects = layoutPage(pg.panels); for (const p of pg.panels) { const r = rects.find(x => x.id === p.id); p.rect = r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null; } pg.balloons = pg.panels.flatMap(p => p.rect ? placeBalloons(p.rect, p, p.chars) : []); }
      await persist(project); job.partial = { project };
      if (body.draw) {
        await prepareGpu(step);
        const todo = project.pages.filter(p => fresh.has(p.id)).flatMap(pg => pg.panels);
        for (let i = 0; i < todo.length; i++) { step(0.2 + i / todo.length * 0.8, `描いています ${i + 1}/${todo.length}`); await drawPanel(project, todo[i], { signal, onProgress: p => step(0.2 + (i + p) / todo.length * 0.8) }); await persist(project); job.partial = { project }; }
      }
      return { project, pages: more.pages.map(p => project.pages.indexOf(p)), added: more.added.map(c => c.name) };
    });
  }

  if (kind === 'mangaDraw' || kind === 'mangaSheet') {
    const project = await open(body.id);
    return queueJob({ type: 'manga', secret: project.secret }, async ({ signal, step, job }) => {
      await prepareGpu(step);
      if (kind === 'mangaSheet') {
        const list = project.characters.filter(c => !body.charId || c.id === body.charId);
        for (let i = 0; i < list.length; i++) { step(i / list.length, `キャラクター表を描いています ${i + 1}/${list.length}（${list[i].name}）`); await drawSheet(project, list[i], { signal, onProgress: p => step((i + p) / list.length) }); await persist(project); job.partial = { project }; }
        return { project };
      }
      const wanted = new Set(Array.isArray(body.panels) ? body.panels : []);
      const all = project.pages.flatMap((pg, pi) => pg.panels.map((p, i) => ({ p, label: `${pi + 1}ページ ${i + 1}コマ目` })));
      const todo = all.filter(({ p }) => wanted.size ? wanted.has(p.id) : !p.image);
      if (!todo.length) return { project };
      for (let i = 0; i < todo.length; i++) {
        step(i / todo.length, `描いています ${i + 1}/${todo.length}（${todo[i].label}）`);
        await drawPanel(project, todo[i].p, { signal, seed: wanted.size && Number.isInteger(body.seed) ? body.seed : undefined, onProgress: p => step((i + p) / todo.length) });
        await persist(project); job.partial = { project };
      }
      return { project };
    });
  }

  // 部分修正: 画面が範囲を切り出して送る（image＝切り出した絵、mask＝白が直す所）。結果は画面が元の絵に合成して /api/manga/image に戻す。
  if (kind === 'mangaFix') {
    const project = await open(body.id), panel = project.pages.flatMap(pg => pg.panels).find(x => x.id === body.panelId);
    if (!panel) throw new Error('コマが見つかりません。');
    const op = pick(body.op, ['inpaint', 'erase', 'edit'], 'inpaint'), image = typeof body.image === 'string' && /^[A-Za-z0-9+/=]+$/.test(body.image) ? body.image : '', mask = typeof body.mask === 'string' && /^[A-Za-z0-9+/=]+$/.test(body.mask) ? body.mask : '';
    if (!image || image.length > 12000000) throw new Error('直す範囲の絵を受け取れませんでした。');
    if (op !== 'edit' && !mask) throw new Error('直す所を塗ってください。');
    const instruction = str(body.prompt, 400);
    if (op === 'edit' && !instruction) throw new Error('どう直すかを書いてください。');
    return queueJob({ type: 'manga', secret: project.secret }, async ({ signal, step }) => {
      let english = '';
      if (instruction) {
        step(0.05, '指示を整えています');
        await engineRelease().catch(() => {});
        english = String(await studioLlm(op === 'edit'
          ? 'Translate the user\'s image-edit request into one short English instruction for an instruction-based image editor (FLUX Kontext). Start with a verb. Mention only what should change, then add: "Keep the black-and-white manga line art style, composition and everything else unchanged." Output the instruction only.'
          : 'Convert the request into English Danbooru-style tags for an anime image generator, comma-separated, max 25 words, describing what should appear in the painted area. Output tags only.', instruction, { predict: 120, temperature: 0.2, signal })).split('\n')[0].replace(/^["']|["']$/g, '').slice(0, 400);
        guard(english);
      }
      await prepareGpu(step);
      const seed = randomInt(1, 2 ** 31 - 1), onProgress = p => step(0.15 + p * 0.85, op === 'edit' ? '言葉で直しています（1〜2分）' : op === 'erase' ? '消しています' : '描き直しています');
      let graph;
      if (op === 'erase') graph = eraseGraph({ image, mask, seed });
      else if (op === 'edit') { if (!(await engineState()).edit) throw new Error('「言葉で直す」のモデルが入っていません（Setup-EDEN.ps1 -WithEdit）。'); graph = kontextGraph({ image, instruction: english, seed }); }
      else { const { positive, negative } = panelPrompt(project, panel, english); graph = inpaintGraph({ image, mask, positive, negative, seed, denoise: num(body.strength, 0.3, 1, 1) }); }
      const [png] = await runGraph(graph, { signal, onProgress });
      if (!png) throw new Error('結果を受け取れませんでした。');
      return { image: png.toString('base64'), instruction: english };
    });
  }

  // ---- 外のアプリで描く ----
  if (kind === 'mangaExternal') { const project = await open(body.id); return startExternal(project, str(body.panelId, 20), body.image); }
  if (kind === 'mangaExternalPoll') { const item = externals.get(body.token); if (!item) throw new Error('外のアプリとのつながりは終わっています。'); const data = item.ready; item.ready = null; return { image: data ? data.toString('base64') : null }; }
  if (kind === 'mangaExternalStop') { await stopExternalEdit(body.token); return { stopped: true }; }

  // ---- 人物の LoRA（顔を固定する）----
  // 1) 学習用の絵を描く（向き・表情・構図を変えて）。キャラクター表があれば見本にして、ばらつきを抑える。
  if (kind === 'mangaLoraDataset') {
    const project = await open(body.id), character = project.characters.find(c => c.id === body.charId);
    if (!character) throw new Error('人物が見つかりません。');
    const count = num(body.count, 4, 16, 10);
    return queueJob({ type: 'manga', secret: project.secret }, async ({ signal, step, job }) => {
      await prepareGpu(step);
      const sheet = character.sheet ? await imageB64(project, character.sheet) : null, mono = project.settings.mono !== false;
      const views = ['portrait, looking at viewer, smile', 'upper body, from side, profile, serious', 'upper body, three quarter view, surprised', 'close-up, face, looking at viewer, calm', 'cowboy shot, standing, looking away', 'upper body, from above, looking up', 'upper body, from below, angry', 'portrait, sad, looking down', 'full body, standing, simple pose', 'upper body, laughing, eyes closed', 'portrait, head tilt, embarrassed', 'upper body, hand on own chin, thinking', 'close-up, determined, wind, hair blowing', 'upper body, crossed arms, smirk', 'full body, walking', 'portrait, crying, tears'];
      character.dataset = [...(character.dataset || [])];
      for (let i = 0; i < count; i++) {
        step(i / count, `学習用の絵を描いています ${i + 1}/${count}（${character.name}）`);
        const count1 = character.gender === 'girl' ? '1girl' : character.gender === 'boy' ? '1boy' : '';
        // 下描き調にならないよう、清書の線と陰影を求め、背景は白だけにする（学習で画風まで寄らないように）
        const positive = [QUALITY_TAGS, mono && 'monochrome, greyscale, screentone, clean lineart, shading', count1, 'solo', views[i % views.length], ascii(character.tags), 'white background'].filter(Boolean).join(', ');
        guard(positive);
        const [png] = await runGraph(panelGraph({ positive, negative: BASE_NEG + (mono ? ', color, colored, colorful, blue theme, green theme' : ''), width: 1024, height: 1024, seed: randomInt(1, 2 ** 31 - 1), quality: 'final', character: sheet ? { image: sheet, weight: 0.3 } : null }), { signal, onProgress: p => step((i + p) / count) });
        character.dataset.push(await putImage(project, png)); character.dataset = character.dataset.slice(-40);
        await persist(project); job.partial = { project };
      }
      return { project };
    });
  }
  // 2) 学習する。選んだ絵（学習用の絵＋自分で足した絵）から LoRA を作り、その人物に固定する。
  if (kind === 'mangaLoraTrain') {
    const project = await open(body.id), character = project.characters.find(c => c.id === body.charId);
    if (!character) throw new Error('人物が見つかりません。');
    const keys = (Array.isArray(body.keys) ? body.keys : character.dataset || []).filter(k => (character.dataset || []).includes(k));
    if (keys.length < 4) throw new Error('学習には絵が4枚以上いります（10〜20枚が目安）。');
    const steps = num(body.steps, 100, 3000, Math.max(600, Math.min(1500, keys.length * 80))), size = num(body.size, 512, 1024, 768);
    return queueJob({ type: 'manga', secret: project.secret }, async ({ signal, step }) => {
      step(0.01, '学習の準備をしています（作画エンジンをいったん止めます）'); await unloadModels().catch(() => {}); await engineStop().catch(() => {}); // GPUとメモリを学習だけに空ける
      const images = (await Promise.all(keys.map(k => imageB64(project, k)))).filter(Boolean);
      const trigger = character.lora?.trigger || 'edn' + randomBytes(3).toString('hex'), name = `${project.secret ? 'secret-' : ''}${project.id}-${character.id}-${Date.now().toString(36)}`;
      const count1 = character.gender === 'girl' ? '1girl' : character.gender === 'boy' ? '1boy' : '';
      step(0.02, `${character.name} を学習しています（${images.length}枚・${steps}手。10〜40分）`);
      const adopted = await runTrainer({ name, images, grey: project.settings.mono !== false, caption: [trigger, count1, 'solo', ascii(character.tags)].filter(Boolean).join(', '), steps, resolution: size, rank: 16, learning_rate: 0.0002, seed: randomInt(1, 2 ** 31 - 1) },
        { signal, onProgress: (p, stage) => step(0.02 + p * 0.96, stage === 'caching' ? `${character.name}: 学習の下ごしらえ（絵を読み込んでいます）` : stage === 'training' ? `${character.name} を学習しています（${Math.round(p * steps)}/${steps}手）` : undefined) });
      if (character.lora?.file && character.lora.source === 'trained') await engineCall('/eden/lora/delete', { name: character.lora.file.slice(5, -12) }).catch(() => {}); // 前に学習したものは置き換える
      character.lora = { file: adopted.file, trigger, strength: 0.85, on: true, steps, trainedAt: new Date().toISOString(), source: 'trained' };
      await persist(project);
      return { project };
    });
  }
  if (kind === 'mangaLoraList') { await ensureEngine(); return engineGet('/eden/loras'); }
  if (kind === 'mangaLoraAssign') {
    const project = await open(body.id), character = project.characters.find(c => c.id === body.charId);
    if (!character) throw new Error('人物が見つかりません。');
    character.lora = body.lora === null ? null : cleanLora({ ...body.lora, source: body.lora?.source || 'imported' });
    if (body.lora !== null && !character.lora) throw new Error('LoRA の指定が正しくありません。');
    await persist(project); return { project };
  }
  return undefined;
}

// ---- 外のアプリ（Krita など）で描く: 絵をファイルにして開き、保存されたら画面へ渡す ----
const externals = new Map();   // token → {file, mtime, secret, ready:Buffer|null, timer}
const editRoot = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'EDEN-Public', 'edit');
const kritaPaths = ['C:\\Program Files\\Krita (x64)\\bin\\krita.exe', join(process.env.LOCALAPPDATA || '', 'Programs', 'Krita (x64)', 'bin', 'krita.exe')];
async function startExternal(project, panelId, imageB64) {
  if (!/^[A-Za-z0-9+/=]+$/.test(imageB64 || '') || imageB64.length > 30_000_000) throw new Error('絵を受け取れませんでした。');
  await mkdir(editRoot, { recursive: true });
  const token = newId(), file = join(editRoot, `${project.secret ? 'secret-' : ''}${panelId}-${token.slice(0, 6)}.png`);
  await writeFile(file, Buffer.from(imageB64, 'base64'));
  const krita = kritaPaths.find(p => existsSync(p)), quiet = process.env.EDEN_PUBLIC_EXTERNAL_EDITOR === 'none'; // 確認用: アプリを開かない
  if (quiet) { /* ファイルだけ用意する */ } else if (krita) spawn(krita, [file], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  else spawn('cmd', ['/c', 'start', '', file], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); // 既定の画像編集アプリ
  const item = { file, secret: project.secret, mtime: (await stat(file)).mtimeMs, ready: null, size: 0 };
  // 保存を待つ（書き終わるまで大きさが落ち着くのを確かめてから読む）
  item.timer = setInterval(async () => {
    try { const s = await stat(file); if (s.mtimeMs !== item.mtime) { if (s.size === item.size && s.size > 0) { item.mtime = s.mtimeMs; const data = await readFile(file); if (data.subarray(0, 4).toString('hex') === '89504e47') item.ready = data; } item.size = s.size; } } catch { /* 書き込み中 */ }
  }, 1000);
  externals.set(token, item);
  setTimeout(() => stopExternalEdit(token), 6 * 3600_000).unref?.();
  return { token, app: krita ? 'Krita' : '既定の画像アプリ', file: project.secret ? '' : file };
}
export async function stopExternalEdit(token) { const item = externals.get(token); if (!item) return; clearInterval(item.timer); externals.delete(token); await rm(item.file, { force: true }).catch(() => {}); }
export async function stopAllSecretExternal() { for (const [token, item] of externals) if (item.secret) await stopExternalEdit(token); }

// 画面で合成した絵を、そのコマの新しい版として受け取る。
export async function mangaPutImage(id, panelId, buffer) {
  const project = await open(id), panel = project.pages.flatMap(pg => pg.panels).find(x => x.id === panelId);
  if (!panel) throw new Error('コマが見つかりません。');
  if (!Buffer.isBuffer(buffer) || buffer.length < 100 || buffer.length > 20_000_000 || buffer.subarray(0, 4).toString('hex') !== '89504e47') throw new Error('PNG の絵を送ってください。');
  const key = await putImage(project, buffer);
  panel.image = key; panel.history = [...(panel.history || []), key].slice(-12);
  await persist(project);
  return { key, project };
}
// 顔を固定する: 自分で用意した絵を、その人物の学習用の絵に足す。
export async function mangaPutDataset(id, charId, buffer) {
  const project = await open(id), character = project.characters.find(c => c.id === charId);
  if (!character) throw new Error('人物が見つかりません。');
  if (!Buffer.isBuffer(buffer) || buffer.length < 100 || buffer.length > 20_000_000 || buffer.subarray(0, 4).toString('hex') !== '89504e47') throw new Error('PNG の絵を送ってください。');
  character.dataset = [...(character.dataset || []), await putImage(project, buffer)].slice(-40);
  await persist(project);
  return { project };
}
// 持ち込みの LoRA ファイルを作画エンジンの置き場へ。
export async function mangaImportLora(name, buffer) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name || '')) throw new Error('LoRA の名前は英数字と _ - だけにしてください。');
  if (!Buffer.isBuffer(buffer) || buffer.length < 1000) throw new Error('LoRA のファイルを受け取れませんでした。');
  await ensureEngine();
  return engineUpload('/eden/lora/upload?name=' + name, buffer);
}
// 画像から漫画: 貼った絵をコマの下絵にする（なぞって描き直す）。
export async function mangaPutTrace(id, panelId, buffer) {
  const project = await open(id), panel = project.pages.flatMap(pg => pg.panels).find(x => x.id === panelId);
  if (!panel) throw new Error('コマが見つかりません。');
  if (!Buffer.isBuffer(buffer) || buffer.length < 100 || buffer.length > 20_000_000) throw new Error('下絵を受け取れませんでした。');
  panel.trace = await putImage(project, buffer); panel.history = [...(panel.history || [])];
  await persist(project);
  return { project };
}
