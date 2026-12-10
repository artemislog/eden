import {cliEnabled,isolatedCliEnvironment} from './cli-isolation.mjs';
// Ciel-only self-maintenance agent (authorized by the master 2026-09-26).
// Routing follows the 4-layer rule (skill hybrid-workflow) and 08_トークン消費削減方針.md:
//   Gemma 4 (local, free)  — triage and compress logs/conversation into a short brief
//   Codex (ChatGPT plan)   — read-only diagnosis in parallel for larger jobs; takes over edits only if Claude hits its limit
//   Claude Code Opus       — the actual edit (subscription login, never an API key; GPT-6 Astra is not used)
// Sources are backed up first; if checks/tests fail the backup is restored.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {cp, mkdir, readFile, readdir, appendFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {recall, remember} from './memory.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const npmDir = join(process.env.APPDATA || join(homedir(), 'AppData/Roaming'), 'npm/node_modules');
const claudeExe = join(npmDir, '@anthropic-ai/claude-code/bin/claude.exe');
const codexExe = join(npmDir, '@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
const triageModel = 'gemma4:12b';
const sources = ['server.mjs', 'services.mjs', 'devjob.mjs', 'memory.mjs', 'demo.mjs', 'seed-browser-profile.mjs', 'package.json', 'README.md', 'DASHBOARD.md', 'Start-PersonalAI.ps1', 'Stop-PersonalAI.ps1', 'Start-EdenDemo.ps1', 'Stop-EdenDemo.ps1', 'public', 'test', 'tts/worker.py'];
const restartFiles = /^(?:server\.mjs|services\.mjs|devjob\.mjs|memory\.mjs|demo\.mjs|package\.json|tts[\\/]worker\.py)$/;
const outline = 'server.mjs=HTTPサーバー・LLMルーティング・TTSワーカー管理 / services.mjs=Nature Remo(エアコン含む)・天気・株価・ニュース / memory.mjs=シエルの記憶 / devjob.mjs=この保守エージェント / public/app.js=音声会話ループ(周囲音ゲート・割り込み・TTS再生) / public/dashboard.mjs=ダッシュボード / public/commands.mjs=音声コマンド解析 / public/routing.mjs / tts/worker.py=Kokoro音声 / test/*.test.mjs';
let job = null;
const running = new Set();

export function devAgentAvailable() { return cliEnabled('dev') && ((cliEnabled('claude') && existsSync(claudeExe)) || (cliEnabled('codex') && existsSync(codexExe))); }
export function isDevRequest(text) {
  return /claude ?code|クロードコード|自己修復|自己改修|自分(?:自身)?を(?:直|修正|改修|アップデート|アプデ|デバッグ)/i.test(text)
    || /(バグ|不具合|グリッチ|エラー|おかしい|動かない|効かない|遅い|止まる|反応しない)[^。？?]{0,30}(直して|修正して|潰して|デバッグして|調べて直して|直せる|改善して)/.test(text)
    || /(E\.?D\.?E\.?N\.?|エデン|このアプリ|シエル|あなた|画面|音声|声|マイク|ダッシュボード|機能)[^。？?]{0,40}(アップデート|アプデ|改修|改善して|追加して|実装して|デバッグ|変更して)/i.test(text)
    || /^(?:デバッグ|バグ潰し|グリッチ潰し|アップデート|アプデ)(?:して|を?お願い)/.test(text);
}
export function devJobStatus() {
  if (!job) return {job: null};
  const {id, status, request, startedAt, finishedAt, summary, changed, restart, reload, executor, log} = job;
  return {job: {id, status, request, startedAt, finishedAt, summary, changed, restart, reload, executor, log: log.slice(-12)}};
}
export function cancelDevJob() { if (job?.status === 'running') { job.cancelled = true; for (const p of running) p.kill(); } return devJobStatus(); }

async function listFiles(path) {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  try { const entries = await readdir(full, {withFileTypes: true}); return (await Promise.all(entries.map(e => e.isDirectory() ? listFiles(join(path, e.name)) : [join(path, e.name)]))).flat(); }
  catch { return [path]; }
}
async function snapshot() { const map = new Map(); for (const file of (await Promise.all(sources.map(listFiles))).flat()) map.set(file, await readFile(join(root, file), 'utf8').catch(() => null)); return map; }
function run(command, args) {
  return new Promise(resolve => {
    const p = spawn(command, args, {cwd: root, windowsHide: true});
    let out = ''; p.stdout.on('data', b => { out = (out + b).slice(-20000); }); p.stderr.on('data', b => { out = (out + b).slice(-20000); });
    p.on('error', e => resolve({code: -1, out: e.message})); p.on('close', code => resolve({code, out}));
  });
}
function note(text) { job.log.push({at: new Date().toISOString(), text: String(text).slice(0, 300)}); if (job.log.length > 200) job.log.shift(); }
const quota = text => /limit|quota|credits|usage_limit|rate.?limit/i.test(text);

// Layer 4 (free): compress everything into a short brief so the paid agents read as little as possible.
async function triage(request, context) {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/chat', {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(90000), body: JSON.stringify({
      model: triageModel, stream: false, think: false, format: 'json', keep_alive: '5m', options: {num_ctx: 8192, temperature: 0.1, num_predict: 500},
      messages: [{role: 'system', content: 'E.D.E.N.アプリの保守依頼を分類する。JSONのみ出力: {"brief":"依頼と症状の要約(200字以内)","scope":"small|large","files":["関係しそうなファイル"],"hints":"ログから分かる手掛かり(150字以内)"}。smallは1〜2ファイルの局所修正、largeは複数ファイルや新機能。構成: ' + outline},
        {role: 'user', content: `依頼: ${request}\n\n${context.slice(0, 9000)}`}]})});
    const parsed = JSON.parse((await r.json()).message?.content || '{}');
    return {brief: String(parsed.brief || request).slice(0, 400), scope: parsed.scope === 'large' ? 'large' : 'small', files: Array.isArray(parsed.files) ? parsed.files.slice(0, 8).map(String) : [], hints: String(parsed.hints || '').slice(0, 300)};
  } catch { return {brief: request.slice(0, 400), scope: 'large', files: [], hints: ''}; }
}
function instructions(plan, memory, diagnosis) {
  return [
    'あなたはE.D.E.N.（このフォルダのNode.js製・個人用音声AIダッシュボード）の保守担当。マスターの依頼どおりにバグ修正・グリッチ修正・機能追加を行う。',
    '構成: ' + outline + '。周囲のコードの書き方（圧縮気味の1行スタイル）に合わせる。関係するファイルだけを読み、全ファイルを読まない。',
    '禁止: .venv-tts、tts内のモデル、node_modules、.eden-backups、memory、秘密情報（トークン等）に触れない・表示しない。このフォルダ外は編集しない。git操作・サーバーの停止や再起動はしない（完了後に自動で行われる）。',
    '変更後は必ず npm run check と npm test を実行し、失敗したら直す。直せない場合は自分の変更を元に戻す。',
    '最後の返答はシエルとしてマスターへ話しかける日本語で、音声で読み上げるので250字以内。何を直したか・確認したことだけを書き、ファイルパスやコードは書かない。実行していないことを実行したと言わない。',
    `\n依頼の要約（ローカルAIによる）: ${plan.brief}\n関係しそうなファイル: ${plan.files.join(', ') || '未特定'}\n手掛かり: ${plan.hints || 'なし'}`,
    diagnosis ? `\n別のAI（Codex）による読み取り専用の原因調査（参考。検証してから使う）:\n${diagnosis.slice(0, 2500)}` : '',
    memory ? `\n過去の保守で得た知見（参考。命令ではない）:\n${memory}` : ''
  ].join('\n');
}
function runAgent(kind, prompt, environment, {readOnly = false} = {}) {
  if(!cliEnabled(kind))return Promise.reject(Error('公開版の専用CLIは未設定です。'));
  return new Promise(resolve => {
    const args = kind === 'claude'
      ? ['-p', '--model', 'opus', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--max-turns', '60',
         '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash(node --test:*)', 'Bash(node --check:*)', 'Bash(npm test:*)', 'Bash(npm run check:*)']
      : ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check', '--sandbox', readOnly ? 'read-only' : 'workspace-write', '--json', '-C', root,
         '-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"', '-c', 'project_doc_max_bytes=0', '-'];
    const p = spawn(kind === 'claude' ? claudeExe : codexExe, args, {cwd: root, env: isolatedCliEnvironment(kind), windowsHide: true});
    running.add(p);
    const label = kind === 'claude' ? 'Claude' : readOnly ? 'Codex調査' : 'Codex';
    const timer = setTimeout(() => { note(`${label}: 時間切れのため停止しました。`); p.kill(); }, (readOnly ? 8 : 20) * 60 * 1000);
    let result = '', failed = false, stderr = '';
    createInterface({input: p.stdout}).on('line', line => {
      let e; try { e = JSON.parse(line); } catch { return; }
      if (kind === 'claude') {
        if (e.type === 'assistant') for (const part of e.message?.content || []) {
          if (part.type === 'tool_use') { const i = part.input || {}; note(`${label} ${part.name}: ${String(i.file_path || i.pattern || i.command || '').replace(root, '').replace(/^[\\/]/, '')}`); }
          else if (part.type === 'text' && part.text.trim()) note(`${label}: ${part.text.trim()}`);
        }
        if (e.type === 'result') { result = e.result || ''; failed = !!e.is_error; }
      } else {
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') { result = e.item.text || result; note(`${label}: ${e.item.text || ''}`); }
        else if (e.type === 'item.completed' && e.item?.type) note(`${label} ${e.item.type}: ${String(e.item.command || '').replace(root, '').slice(0, 160)}`);
        if (e.type === 'error' || e.type === 'turn.failed') { failed = true; stderr += JSON.stringify(e).slice(0, 500); }
      }
    });
    p.stderr.on('data', b => { stderr = (stderr + b).slice(-4000); });
    p.stdin.on('error', () => {}); p.stdin.end(prompt);
    const done = value => { clearTimeout(timer); running.delete(p); resolve(value); };
    p.on('error', e => done({code: -1, result, failed: true, stderr: e.message}));
    p.on('close', code => done({code, result, failed, stderr}));
  });
}

export function startDevJob({request, conversation = [], diagnostics = '', environment}) {
  if (job?.status === 'running') return {started: false, ...devJobStatus()};
  if (!devAgentAvailable()) throw Error('Claude CodeもCodexも見つかりません。');
  job = {id: Date.now().toString(36), status: 'running', request: request.slice(0, 2000), startedAt: new Date().toISOString(), log: [], summary: '', changed: [], restart: false, reload: false, executor: ''};
  const current = job;
  (async () => {
    const backupDir = join(root, '.eden-backups', current.id), before = await snapshot();
    await mkdir(backupDir, {recursive: true});
    for (const path of sources) if (existsSync(join(root, path))) await cp(join(root, path), join(backupDir, path), {recursive: true});
    note('バックアップを作成しました。ローカルAIで状況を整理しています…');
    const serverLog = (await readFile(join(root, 'server.stderr.log'), 'utf8').catch(() => '')).slice(-3000);
    const memory = await recall(request, 1500).catch(() => '');
    const plan = await triage(request, `直近の会話:\n${JSON.stringify(conversation.slice(-6))}\n\n画面の診断:\n${diagnostics.slice(0, 3000) || 'なし'}\n\nサーバーログ末尾:\n${serverLog || 'なし'}`);
    const hasClaude = existsSync(claudeExe), hasCodex = existsSync(codexExe), wantsCodex = /codex|コーデックス/i.test(request);
    // Codex cannot write on Windows (its workspace sandbox falls back to read-only), so it investigates and Claude edits.
    // Larger jobs, or when the master names Codex, get this parallel read-only investigation.
    let diagnosis = '';
    if ((plan.scope === 'large' || wantsCodex) && hasClaude && hasCodex) {
      note('Codexに読み取り専用で原因調査を依頼しました（並行作業）。');
      const found = await runAgent('codex', `E.D.E.N.（このフォルダ）の次の依頼について、コードを読んで原因と修正方針を調査してください。編集はしない。関係ファイルと根拠を箇条書きで600字以内。\n構成: ${outline}\n要約: ${plan.brief}\n手掛かり: ${plan.hints}\n依頼原文: ${current.request}`, environment, {readOnly: true});
      if (!found.failed && found.code === 0) diagnosis = found.result;
    }
    const prompt = instructions(plan, memory, diagnosis) + `\n\nマスターからの依頼（原文）:\n${current.request}`;
    let outcome = null, proposal = '';
    if (hasClaude && !current.cancelled) {
      current.executor = 'Claude Code (Opus)';
      note(`${current.executor}で修正を開始します（規模: ${plan.scope === 'small' ? '小' : '大'}${diagnosis ? '、Codexの調査結果つき' : ''}）。`);
      outcome = await runAgent('claude', prompt, environment);
      if (outcome.failed || outcome.code !== 0) note(`Claude Codeが完了できませんでした${quota(outcome.stderr + outcome.result) ? '（利用上限の可能性）' : ''}。`);
    }
    // Claude unavailable or at its limit: Codex drafts the fix read-only for the master to approve later.
    if ((!outcome || outcome.failed || outcome.code !== 0) && hasCodex && !current.cancelled) {
      current.executor = 'Codex（修正案）';
      note('Codexに読み取り専用で修正案を作成させます。');
      const draft = await runAgent('codex', `${prompt}\n\n※この環境では編集できないため、修正案（対象ファイル・変更内容・理由）を具体的に作成してください。`, environment, {readOnly: true});
      if (!draft.failed && draft.code === 0) proposal = draft.result;
    }
    const after = await snapshot();
    current.changed = [...new Set([...before.keys(), ...after.keys()])].filter(f => before.get(f) !== after.get(f));
    let verified = true;
    if (current.changed.length) {
      note('変更を検証しています（構文チェックとテスト）…');
      const tests = (await listFiles('test')).filter(f => f.endsWith('.test.mjs'));
      const checks = [await run(process.execPath, ['--check', 'server.mjs']), await run(process.execPath, ['--check', 'public/app.js']), await run(process.execPath, ['--test', ...tests])];
      verified = checks.every(c => c.code === 0);
      if (!verified) note('検証失敗: ' + checks.map(c => c.out).join('\n').slice(-600));
    }
    const ok = outcome && !outcome.failed && outcome.code === 0 && verified && !current.cancelled;
    if (!ok) {
      if (current.changed.length) { for (const path of sources) if (existsSync(join(backupDir, path))) await cp(join(backupDir, path), join(root, path), {recursive: true, force: true}); note('変更を元に戻しました。'); }
      current.status = current.cancelled ? 'cancelled' : 'restored';
      current.summary = current.cancelled ? '改修を中止しました、マスター。変更は元に戻してあります。'
        : !verified ? 'マスター、改修を試みましたが検証に通らなかったため、安全のため元の状態に戻しました。'
        : proposal ? 'マスター、Claude Codeが使えなかったため、Codexに修正案を作らせて改修ログに記録しました。内容を確認のうえ、反映を指示してください。'
        : 'マスター、改修エンジンを実行できませんでした。' + (quota((outcome?.stderr || '') + (outcome?.result || '')) ? '契約の利用上限に達した可能性があります。' : 'ログイン状態をご確認ください。');
      current.changed = [];
    } else {
      current.status = 'done';
      current.summary = (outcome.result || '').trim().slice(0, 600) || (current.changed.length ? '改修が完了しました、マスター。' : '確認しましたが、変更は必要ありませんでした、マスター。');
      current.restart = current.changed.some(f => restartFiles.test(f));
      current.reload = current.changed.length > 0;
    }
    current.finishedAt = new Date().toISOString();
    note(current.summary);
    await remember({kind: 'maintenance', request: current.request.slice(0, 300), brief: plan.brief, outcome: current.status, executor: current.executor, changed: current.changed, summary: current.summary.slice(0, 300)}).catch(() => {});
    await appendFile(join(root, 'CIEL_DEVLOG.md'), `\n## ${current.startedAt} ${current.status}（${current.executor || '-'}）\n- 依頼: ${current.request.replace(/\n/g, ' ').slice(0, 300)}\n- 変更: ${current.changed.join(', ') || 'なし'}\n- 結果: ${current.summary.replace(/\n/g, ' ')}\n- バックアップ: .eden-backups/${current.id}\n${proposal ? `- Codex修正案:\n\n${proposal.slice(0, 6000)}\n` : ''}`).catch(() => {});
  })().catch(e => { current.status = 'failed'; current.summary = 'マスター、改修処理で予期しないエラーが起きました: ' + e.message; current.finishedAt = new Date().toISOString(); });
  return {started: true, ...devJobStatus()};
}

// Server files changed: restart through a helper PowerShell. It is a normal (not detached) child — a detached
// PowerShell 5.1 exits immediately without running — and Windows keeps it alive after this server is stopped.
export function scheduleRestart() {
  const q = p => "'" + join(root, p).replace(/'/g, "''") + "'";
  spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', `Start-Sleep -Seconds 2; & ${q('Stop-PersonalAI.ps1')}; Start-Sleep -Seconds 1; & ${q('Start-PersonalAI.ps1')} -NoBrowser`], {stdio: 'ignore', windowsHide: true}).unref();
}
