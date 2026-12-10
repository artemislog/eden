import {cliEnabled,isolatedCliEnvironment} from './cli-isolation.mjs';
// E.D.E.N. v2.0 — 追加の思考エンジンと、回線の状態（オンライン／オフライン）。
//   claude : Claude Code CLI を契約ログインのまま非対話で呼ぶ。APIキーは渡さない（従量課金に流れない）。追加購入はしない。
//   dots   : ChatGPT 側のキャラクター（Dots）。公開APIが無いので E.D.E.N. からは自動で話せない。登録した会話URLを開く「手動の橋渡し」。
//   offline: 回線が無いとき／手動で切ったときは、クラウド系を使わず、最後に取れた値（控え）を返す。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const npmDir = join(process.env.APPDATA || join(homedir(), 'AppData/Roaming'), 'npm/node_modules');
const claudeExe = process.env.EDEN_PUBLIC_CLAUDE || join(npmDir, '@anthropic-ai/claude-code/bin/claude.exe');
export const claudeAvailable = () => cliEnabled('claude') && existsSync(claudeExe);

export function claudeChat({ system, messages, signal, environment, cwd, timeout = 150000 }) {
  return new Promise((resolve, reject) => {
    if (!claudeAvailable()) return reject(new Error('Claude Codeが見つかりません。ローカルAIを選択してください。'));
    // 道具はWeb検索と閲覧だけ。ファイル・コマンド・MCPは使わせない。会話は保存しない。
    const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config', '--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch', '--system-prompt', system.slice(0, 24000)];
    const child = spawn(claudeExe, args, { cwd, env: isolatedCliEnvironment('claude'), windowsHide: true, signal });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', b => { out += b; if (out.length > 2000000) child.kill(); });
    child.stderr.on('data', b => { err = (err + b).slice(-8000); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      let data = null; try { data = JSON.parse(out.slice(out.indexOf('{'))); } catch { /* 下で判定 */ }
      const text = typeof data?.result === 'string' ? data.result.trim() : '';
      if (code !== 0 || data?.is_error || !text) {
        const details = out.slice(-2000) + err;
        if (/limit|quota|credit|usage|overage|rate/i.test(details)) return reject(new Error('Claudeの契約の利用上限に達した可能性があります。追加購入は行いません。ローカルAIに切り替えてください。'));
        if (/login|auth|credential|401/i.test(details)) return reject(new Error('Claude Codeのログインを確認できません（claude を一度起動してログインしてください）。APIキーは使いません。'));
        return reject(new Error('Claude Codeから応答を得られませんでした。ローカルAIを選ぶか、しばらくして再送してください。'));
      }
      resolve({ text, engine: 'claude', model: 'Claude Code / 契約内', web: true });
    });
    child.stdin.on('error', () => {});
    child.stdin.end('次の会話の最後のuser発言に、指定された人格の口調で回答してください。最新情報が必要なときだけWeb検索を使ってください。\n' + JSON.stringify(messages));
  });
}

// ---- 回線の状態 ----
const net = { forced: false, online: true, checkedAt: 0 };
async function probe() {
  try { await fetch('https://www.gstatic.com/generate_204', { method: 'HEAD', signal: AbortSignal.timeout(3500) }); net.online = true; }
  catch { net.online = false; }
  net.checkedAt = Date.now();
  return net.online;
}
export async function networkState(refresh = false) {
  if (!net.forced && (refresh || Date.now() - net.checkedAt > 60000)) await probe();
  return { offline: net.forced || !net.online, forced: net.forced, online: net.online, checkedAt: net.checkedAt ? new Date(net.checkedAt).toISOString() : '' };
}
// 待たずに今わかっている状態を返す（古ければ裏で確かめ直す）。
export function networkPeek() {
  if (!net.forced && Date.now() - net.checkedAt > 60000) { net.checkedAt = Date.now(); probe().catch(() => {}); }
  return { offline: net.forced || !net.online, forced: net.forced, online: net.online };
}
export const isOffline = () => net.forced || !net.online;
export async function setOffline(forced) { net.forced = !!forced; if (!net.forced) await probe(); return networkState(); }

// ---- 最後に取れた値の控え（オフライン時・提供元が落ちているときに返す） ----
const cacheFile = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'EDEN-Public', 'offline-cache.json');
let lastGood = null, saveTimer = null;
async function loadCache() { if (lastGood) return lastGood; try { lastGood = JSON.parse(await readFile(cacheFile, 'utf8')); } catch { lastGood = {}; } return lastGood; }
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(async () => { try { await mkdir(join(cacheFile, '..'), { recursive: true }); await writeFile(cacheFile, JSON.stringify(lastGood)); } catch { /* 控えは無くても動く */ } }, 2000); saveTimer.unref?.(); }
export const cacheable = new Set(['weather', 'markets', 'quotes', 'news']);
export async function withLastGood(kind, key, load, persist = true) {
  const store = await loadCache(), id = `${kind}:${key}`;
  if (!isOffline()) {
    try { const data = await load(); if (persist) { store[id] = { at: new Date().toISOString(), data }; const keys = Object.keys(store); if (keys.length > 60) delete store[keys[0]]; scheduleSave(); } return data; }
    catch (error) { if (!store[id]) throw error; }
  }
  if (store[id]) return { ...store[id].data, stale: true, cachedAt: store[id].at };
  throw new Error('オフラインです。この情報はまだ控えがありません（一度オンラインで開くと、次からはオフラインでも前回の値を表示します）。');
}
