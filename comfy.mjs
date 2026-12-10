// E.D.E.N. v3.0 — 作画エンジン（ComfyUI、Docker）とのやり取り。
// エンジンは studio/engine/compose.yaml。使うときに起こし、画像はファイルにせず websocket で受け取る（SaveImageWebsocket）。
// 入力の画像も base64 で渡す（EdenLoadImageBase64）。シークレットでもエンジンの中に絵が残らない。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));
export const engineUrl = process.env.EDEN_PUBLIC_ENGINE_URL || 'http://127.0.0.1:8288';
// compose はローカルの写しから動かす（ネットワークドライブ上だと Docker が読めないことがある）。Setup-EDEN.ps1 が写す。
const buildDir = process.env.EDEN_PUBLIC_ENGINE_DIR || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'EDEN-Public', 'engine-build');
const dockerDesktop = 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe';

function run(command, args, { timeout = 120000 } = {}) {
  return new Promise(resolve => {
    let out = '', err = '';
    const child = spawn(command, args, { windowsHide: true });
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', b => { out = (out + b).slice(-20000); });
    child.stderr.on('data', b => { err = (err + b).slice(-20000); });
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: String(e.message) }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}
async function get(path, timeout = 4000) {
  const r = await fetch(engineUrl + path, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`engine ${r.status}`);
  return r.json();
}
async function post(path, body, timeout = 15000) {
  const r = await fetch(engineUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const text = await r.text(); let data = {}; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!r.ok) { const e = new Error(engineError(data) || `engine ${r.status}`); e.data = data; throw e; }
  return data;
}
function engineError(data) {
  const nodeErrors = data?.node_errors && Object.values(data.node_errors).flatMap(n => (n.errors || []).map(e => `${n.class_type}: ${e.message} ${e.details || ''}`));
  return [data?.error?.message, ...(nodeErrors || [])].filter(Boolean).join(' / ').slice(0, 500);
}

// ---- 状態 ----
let objectInfo = null;
export async function engineUp() { try { await get('/system_stats', 2500); return true; } catch { return false; } }
export async function engineState() {
  const up = await engineUp();
  const docker = existsSync(dockerDesktop) || (await run('docker', ['--version'], { timeout: 8000 })).code === 0;
  let models = null, stats = null;
  if (up) {
    try {
      stats = await get('/system_stats');
      const info = await nodeInfo();
      // 選択肢は ["a","b"] の形と、新しい ["COMBO", {options:[...]}] の形がある
      const list = (cls, input) => { const spec = info[cls]?.input?.required?.[input]; return Array.isArray(spec?.[0]) ? spec[0] : spec?.[0] === 'COMBO' ? spec[1]?.options || [] : []; };
      models = { checkpoints: list('CheckpointLoaderSimple', 'ckpt_name'), controlnet: list('ControlNetLoader', 'control_net_name'), upscale: list('UpscaleModelLoader', 'model_name'), gguf: list('UnetLoaderGGUF', 'unet_name'), ipadapter: !!info.IPAdapterAdvanced, inpaint: !!info.INPAINT_ApplyFooocusInpaint };
    } catch { /* 起動途中 */ }
  }
  const ready = !!models?.checkpoints.some(n => /noobai/i.test(n));
  return { up, docker, ready, edit: !!models?.gguf.some(n => /kontext/i.test(n)), models, gpu: stats?.devices?.[0] ? { name: stats.devices[0].name, vramFree: stats.devices[0].vram_free } : null };
}
export async function nodeInfo() { if (!objectInfo) objectInfo = await get('/object_info', 20000); return objectInfo; }

// ---- 起こす・休ませる ----
let starting = null;
export function ensureEngine(onStage = () => {}) {
  if (starting) return starting;
  starting = (async () => {
    if (await engineUp()) return true;
    if ((await run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 15000 })).code !== 0) {
      if (!existsSync(dockerDesktop)) throw new Error('Docker Desktop が入っていません。Setup-EDEN.ps1 を実行してください。');
      onStage('Docker を起動しています（1分ほど）');
      spawn(dockerDesktop, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 3000)); if ((await run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 15000 })).code === 0) break; if (i === 59) throw new Error('Docker を起動できませんでした。Docker Desktop を開いて確認してください。'); }
    }
    if (!existsSync(join(buildDir, 'compose.yaml'))) throw new Error('作画エンジンの設定が見つかりません。Setup-EDEN.ps1 を実行してください。');
    onStage('作画エンジンを起動しています');
    const up = await run('docker', ['compose', '-f', join(buildDir, 'compose.yaml'), 'up', '-d', '--no-build'], { timeout: 180000 });
    if (up.code !== 0) throw new Error('作画エンジンを起動できませんでした: ' + (up.err || up.out).split('\n').filter(Boolean).at(-1)?.slice(0, 200));
    for (let i = 0; i < 90; i++) { await new Promise(r => setTimeout(r, 2000)); if (await engineUp()) { objectInfo = null; return true; } }
    throw new Error('作画エンジンの応答がありません（docker compose logs で確認できます）。');
  })().finally(() => { starting = null; });
  return starting;
}
// VRAM を会話用モデルへ返す。シークレット終了時は、エンジンの記録（指示の履歴）も消す。
export async function engineRelease({ forget = false } = {}) {
  if (!await engineUp()) return false;
  await post('/free', { unload_models: true, free_memory: true }).catch(() => {});
  // /free は次の区切りで効く。会話モデルを読み込む前に、実際に空くまで少し待つ（最大4秒）。
  for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 500)); try { const d = (await get('/system_stats')).devices?.[0]; if (d && d.vram_free > d.vram_total * 0.7) break; } catch { break; } }
  if (forget) await post('/history', { clear: true }).catch(() => {});
  return true;
}
// ---- 人物の LoRA の学習（学習専用コンテナ。使うときだけ起こし、終われば消える）----
export function runTrainer(job, { onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!existsSync(join(buildDir, 'trainer', 'Dockerfile'))) return reject(new Error('学習の環境が入っていません。Setup-EDEN.ps1 を実行してください。'));
    const name = 'eden-train-' + randomUUID().slice(0, 8);
    const child = spawn('docker', ['compose', '-f', join(buildDir, 'compose.yaml'), 'run', '--rm', '-T', '--name', name, 'trainer', 'python', '/opt/eden/train.py'], { windowsHide: true });
    let result = null, tail = '', buffer = '';
    const stop = () => { spawn('docker', ['rm', '-f', name], { windowsHide: true }); child.kill(); };
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', chunk => {
      buffer += chunk; let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1);
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.progress !== undefined) onProgress(e.progress, e.stage); else if (e.done || e.error) result = e;
      }
    });
    child.stderr.on('data', b => { tail = (tail + b).slice(-4000); });
    child.on('error', reject);
    child.on('close', () => {
      if (signal?.aborted) return reject(new Error('中止しました。'));
      if (result?.done) return resolve(result);
      const log = (result?.log || tail || '').split('\n').filter(Boolean);
      reject(new Error(/out of memory|CUDA out/i.test(log.join('\n')) ? 'GPUメモリが足りませんでした。学習の解像度を下げてください。' : '学習に失敗しました: ' + (log.at(-1) || result?.error || '原因不明').slice(0, 300)));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(job));
  });
}
export async function engineCall(path, body) { return post(path, body, 60000); }
export async function engineUpload(path, buffer) { const r = await fetch(engineUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: buffer, signal: AbortSignal.timeout(300000) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `engine ${r.status}`); return d; }
export async function engineGet(path) { return get(path, 10000); }
// 学習の前に作画エンジンを止める（Docker 全体のメモリ上限 16GB を、作画エンジンが12GBほど抱えるため。次に描くとき自動で起きる）。
export async function engineStop() {
  if (!existsSync(join(buildDir, 'compose.yaml'))) return false;
  const r = await run('docker', ['compose', '-f', join(buildDir, 'compose.yaml'), 'stop', 'engine'], { timeout: 60000 });
  objectInfo = null; return r.code === 0;
}
export async function engineInterrupt() { if (await engineUp()) await post('/interrupt', {}).catch(() => {}); }

// ---- 使わないときは休ませる: 最後の作画から一定時間たったらエンジンを止める（PCのメモリを返す。次に描くとき自動で起きる）----
let lastUsed = Date.now(), idleTimer = null;
export function markEngineUsed() { lastUsed = Date.now(); }
export function startIdleStop({ minutes = Number(process.env.EDEN_PUBLIC_ENGINE_IDLE_MIN || 20), isBusy = () => false } = {}) {
  clearInterval(idleTimer);
  if (!(minutes > 0)) return;
  idleTimer = setInterval(async () => {
    if (isBusy() || starting || Date.now() - lastUsed < minutes * 60000) return;
    if (await engineUp()) { await engineStop().catch(() => {}); }
  }, 60000);
  idleTimer.unref?.();
}

// ---- 実行: グラフを送り、SaveImageWebsocket から PNG を受け取る ----
export async function runGraph(graph, { onProgress = () => {}, signal, timeout = 900000 } = {}) {
  markEngineUsed();
  const clientId = randomUUID(), images = [];
  const ws = new WebSocket(engineUrl.replace(/^http/, 'ws') + '/ws?clientId=' + clientId);
  ws.binaryType = 'arraybuffer';
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('作画エンジンに接続できませんでした。')); });
  let promptId = null;
  const finished = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('作画が時間内に終わりませんでした。')), timeout);
    const stop = error => { clearTimeout(timer); error ? reject(error) : resolve(); };
    signal?.addEventListener('abort', () => { engineInterrupt(); stop(new Error('中止しました。')); }, { once: true });
    ws.onclose = () => stop(new Error('作画エンジンとの接続が切れました。'));
    ws.onmessage = event => {
      if (typeof event.data !== 'string') {
        const bytes = Buffer.from(event.data);
        const at = bytes.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])); // 先頭の種別ヘッダーを飛ばして PNG を取り出す
        if (at >= 0 && at <= 16) images.push(bytes.subarray(at));
        return;
      }
      let message; try { message = JSON.parse(event.data); } catch { return; }
      const data = message.data || {};
      if (promptId && data.prompt_id && data.prompt_id !== promptId) return;
      if (message.type === 'progress') onProgress(data.value / Math.max(1, data.max), data.node);
      else if (message.type === 'executing' && data.node === null && data.prompt_id === promptId) stop();
      else if (message.type === 'execution_success' && data.prompt_id === promptId) stop();
      else if (message.type === 'execution_error') stop(new Error('作画に失敗しました: ' + String(data.exception_message || '').split('\n')[0].slice(0, 240)));
      else if (message.type === 'execution_interrupted') stop(new Error('中止しました。'));
    };
  });
  try {
    const queued = await post('/prompt', { prompt: graph, client_id: clientId });
    promptId = queued.prompt_id;
    await finished; markEngineUsed();
    return images;
  } catch (e) {
    if (/out of memory|OOM/i.test(e.message)) throw new Error('GPUメモリが足りませんでした。仕上げを「下描き」にするか、コマを小さくしてください。');
    throw e;
  } finally { ws.onclose = null; ws.close(); }
}
