import {cliEnabled,isolatedCliEnvironment} from './cli-isolation.mjs';
// E.D.E.N.Brain（Gemini Notebook / NotebookLM）への問い合わせ。2026-09-28新設（D43）。
// 重い読解はノートブック側（ソース21件を根拠に回答）、話し方はローカルLLMのペルソナが担当する。
// 経路: notebooklm-mcp-cli の `nlm notebook query`（非公式。ブラウザのログイン情報を使う。APIキー・課金なし）。
// ログインが切れたらマスターが `nlm login` を1回実行する。失敗時は呼び出し側が従来の経路へ戻す。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const nlm = process.env.EDEN_PUBLIC_NLM || join(homedir(), '.local', 'bin', 'nlm.exe');
export const brainNotebook = process.env.EDEN_PUBLIC_BRAIN_NOTEBOOK || '';

// 「ブレインに聞いて」など、明示的にノートブックを指したときだけ使う（使いすぎない＝非公式経路の負荷を抑える）
export function isBrainRequest(text = '') {
  return /ブレイン|brain|ノートブック|notebook|ノートブックlm|日記(?:に|で|から|を)|記録(?:から|によると|を調べ)|前に(?:話|言|決め)た|覚えてる/i.test(text);
}

export function brainAvailable() { return cliEnabled('nlm') && Boolean(brainNotebook) && existsSync(nlm); }

export function askBrain(question, signal, timeout = 120000) {
  return new Promise((resolve, reject) => {
    if (!brainAvailable()) return reject(new Error('nlm（NotebookLM CLI）が見つかりません。'));
    const child = spawn(nlm, ['notebook', 'query', brainNotebook, question.slice(0, 2000)], { windowsHide: true, signal, env: isolatedCliEnvironment('nlm') });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', (b) => { out += b; if (out.length > 2000000) child.kill(); });
    child.stderr.on('data', (b) => { err = (err + b).slice(-4000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', () => {
      clearTimeout(timer);
      const start = out.indexOf('{');
      let data = null;
      try { data = JSON.parse(out.slice(start)); } catch { /* 下で判定 */ }
      if (!data?.answer) {
        const details = out + err;
        return reject(new Error(/expired|Authentication|login/i.test(details) ? 'E.D.E.N.Brainのログインが切れています（nlm login が必要）。' : 'E.D.E.N.Brainから回答を得られませんでした。'));
      }
      resolve({ answer: cleanAnswer(data.answer), sources: (data.sources_used || []).length });
    });
  });
}

// 引用番号 [1, 2] と「💡 次のステップのアイデア」以降（ノートブック側の定型の提案）を落とす。
// ★区切り線 --- は見出しの間にも使われる。--- で切ると本文が消えて冒頭1行だけになる（2026-09-28、シエルが中身を作話した原因）
export function cleanAnswer(text = '') {
  const tail = text.search(/\n\s*(?:-{3,}\s*\n\s*)?💡|\n\s*\*{0,2}次のステップのアイデア/);
  return (tail >= 0 ? text.slice(0, tail) : text)
    .replace(/\s*\[\d+(?:\s*[-,，、]\s*\d+)*\]/g, '')
    .replace(/\*\*/g, '')
    .replace(/\n\s*-{3,}\s*(?=\n|$)/g, '')
    .trim();
}

// 直前の依頼がブレイン宛てなら、続けての質問（「Omni系は？」など）もブレインへ回す
export function continuesBrain(messages = []) {
  const users = messages.filter((m) => m.role === 'user');
  if (users.length < 2) return false;
  const last = users.at(-1)?.content || '';
  return last.length <= 120 && users.slice(-3, -1).some((m) => isBrainRequest(m.content || ''));
}
