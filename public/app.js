import {initCompanionPanel} from './companion-panel.mjs';
// E.D.E.N. v2.1 — 画面の本体。表に立つ3人（ジャービス・ラファエル・シエル）の切替、ラファエルが従えるエージェント
// （カーディナル・しおん・アルテミス・カレッタ。声は出さず、報告を画面に出す）、シークレットモード＝アビス（文字だけ・記録なし）、
// 連続会話（割り込み・周囲の音の除外）、待機と呼びかけ起動、合議、画像の添付、回線の状態。音声まわりは v1.7 までの調整を引き継いでいる。
import { readJsonLines } from './ndjson.mjs';
import { resolveRoute } from './routing.mjs';
import { parseCommand, followUpCommand, parseVoiceChange } from './commands.mjs';
import { initDashboard } from './dashboard.mjs';
import { speechSafeText } from './speech.mjs';
import { initVoiceTuner } from './voice-tuner.mjs';
import { personaMeta as modes, personaIds, mainIds, agentIds, secretId, matchWake, edenName } from './persona-meta.mjs';
import { initCore } from './core.mjs';
import { initStudio } from './studio-ui.mjs';
import { initManga } from './manga-ui.mjs';
import { initModels } from './models-ui.mjs';
import { composerKeydown } from './composer.mjs';
import { parseMusicCommand, isMusicStopRequest } from './music-command.mjs';
import { removePlaybackEcho } from './echo-filter.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const storageKey = 'eden-public-v1';
let companionPanel;
let voiceTuner = null, dashboard, studio, manga, followLatest = true, micStream, micAnalyser, micFrequency, cancelPlayback;
let saved = {}; try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch {}
const cleanHistory = list => Array.isArray(list) ? list.filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.length <= 12000).slice(-100) : [];
let history = cleanHistory(saved.history);
let voicePrefs = saved.voices && typeof saved.voices === 'object' ? saved.voices : {};
let dotsUrls = saved.dots && typeof saved.dots === 'object' ? saved.dots : {};
// 起動のたびにジャービスから始める（声の好みと会話はこの端末に残る）。
const requestedMode = params.get('mode');
// allowed = 表に立つAI、agents = ラファエルの配下、agent = いまラファエルが従えているエージェント（いなければ null）。
let allowed = [...mainIds], agents = [...agentIds], agent = agentIds.includes(requestedMode) ? requestedMode : null, modelInfo = null, secretResume = false;
let mode = agent ? 'raphael' : mainIds.includes(requestedMode) ? requestedMode : 'jarvis', token = '', busy = false, controller, recognition, listening = false, realtimeActive = false, recognitionFinal = '', recognitionTimer, voices = [], speechGeneration = 0, neuralVoice = false, speechQueue = [], speechPlaying = false, speechOpen = false, speechFinished, audioContext, activeAnalyser, frequencyData, voiceBands = { level: 0, bass: 0, mid: 0, high: 0 };
// v2.0 の状態
let secret = false, normalHistory = null, standby = false, offline = false, serverStatus = {}, attachments = [], lastUserAt = performance.now(), localSttReady = false;

$('engine').value = 'auto';
// いま画面に出ているAI（シークレット中はアビス、エージェントを従えていればそのエージェント）。担当モデル・提案・情報の面はこれで決まる。
const viewId = () => secret ? secretId : agent || mode;
$('memory-profile').value = typeof saved.memory === 'string' ? saved.memory.slice(0, 4000) : '';
$('realtime-mode').checked = saved.realtime !== false;
$('auto-speak').checked = saved.autoSpeak !== false;
$('noise-gate').value = ['low', 'normal', 'strict'].includes(saved.gate) ? saved.gate : 'normal';
$('require-name').checked = saved.requireName === true;
$('speech-rate').value = ['1', '1.15', '1.3', '1.5'].includes(saved.speechRate) ? saved.speechRate : '1';
$('idle-standby').value = ['0', '3', '10', '30'].includes(saved.idle) ? saved.idle : '3';
$('wake-brief').checked = saved.wakeBrief !== false;
$('local-stt').checked = saved.localStt === true;
$('cloud-choice').value = saved.cloud === 'claude' ? 'claude' : 'codex';
const speechRate = () => Number($('speech-rate').value) || 1;
function persist() {
  // シークレット中の会話は保存しない（通常の会話を元のまま残す）。
  try { localStorage.setItem(storageKey, JSON.stringify({ history: secret ? (normalHistory || []) : history, voices: voicePrefs, dots: dotsUrls, memory: $('memory-profile').value.slice(0, 4000), realtime: $('realtime-mode').checked, autoSpeak: $('auto-speak').checked, gate: $('noise-gate').value, requireName: $('require-name').checked, speechRate: $('speech-rate').value, idle: $('idle-standby').value, wakeBrief: $('wake-brief').checked, localStt: $('local-stt').checked, cloud: $('cloud-choice').value })); }
  catch { notice('ブラウザの保存領域が使えないため、履歴は今回の画面内だけに残ります。'); }
}

// ---- 声の門番: マイクの音量を直近の部屋の音量（テレビ・換気扇）と比べ、はっきり大きい声だけ受け付ける ----
const gateMargins = { low: 5, normal: 8, strict: 12 };
let gateAnalyser, gateWave, gateTimer, ambientSamples = [], ambientLevel = -70, voicedTicks = [], sessionStartedAt = 0, bargedIn = false, interrupted = false, partialReply = '', spokenRef = '', spokenAt = 0, lastExchangeAt = 0, autoplayWarned = false, echoUntil = 0;
let interruptTicks = [], interruptCandidate = null, overlappedResult = false;
function aiActive() { return busy || speechOpen || speechPlaying || document.body.classList.contains('speaking'); }
function sampleMic() {
  if (!gateAnalyser || audioContext?.state !== 'running') return; gateAnalyser.getFloatTimeDomainData(gateWave); let sum = 0; for (const v of gateWave) sum += v * v;
  const db = 10 * Math.log10(sum / gateWave.length + 1e-12), now = performance.now();
  if (!aiActive()) ambientSamples.push([now, db]); while (ambientSamples.length && ambientSamples[0][0] < now - 15000) ambientSamples.shift();
  if (ambientSamples.length >= 25) { const sorted = ambientSamples.map(s => s[1]).sort((a, b) => a - b); ambientLevel = sorted[Math.floor(sorted.length * .6)]; }
  const margin = gateMargins[$('noise-gate').value || 'normal'];
  if (db > -60 && db - ambientLevel >= margin) voicedTicks.push(now); while (voicedTicks.length && voicedTicks[0] < now - 12000) voicedTicks.shift();
  // 割り込みは、近くで続けて話している音量があるときだけ。単発の物音は数えない。
  if (db > -48 && db - ambientLevel >= margin) interruptTicks.push(now);
  while (interruptTicks.length && interruptTicks[0] < now - 1600) interruptTicks.shift();
}
function nearVoice(since, minimum = 6) { if (!gateAnalyser || audioContext?.state !== 'running') return true; return voicedTicks.filter(t => t >= since - 1000).length >= minimum; }
function nearInterruptVoice(now) {
  if (!gateAnalyser || audioContext?.state !== 'running') return false;
  const ticks = interruptTicks.filter(t => t >= Math.max(sessionStartedAt, now - 1200));
  if (!ticks.length || now - ticks.at(-1) > 500) return false;
  let start = ticks.length - 1;
  while (start > 0 && ticks[start] - ticks[start - 1] <= 85) start--;
  return ticks.at(-1) - ticks[start] >= 320;
}
function shouldInterrupt(text, finalResult = false) {
  const clean = normalizeSpeech(text), now = performance.now();
  const explicit = !!matchWake(text) || edenName.test(text) || stopOnly.test(clean);
  if (clean.length < (explicit ? 2 : 4) || !nearInterruptVoice(now)) { interruptCandidate = null; return false; }
  // 途中候補の一瞬の誤認識では止めない。確定、または同じ発話が続いたときに受理。
  if (!interruptCandidate || !(clean.startsWith(interruptCandidate.text) || interruptCandidate.text.startsWith(clean))) {
    interruptCandidate = { text: clean, at: now }; return finalResult;
  }
  return finalResult || now - interruptCandidate.at >= 220;
}
function markUserSpeech(since) { ambientSamples = ambientSamples.filter(([t]) => t < since - 1000); }
function normalizeSpeech(text) { return text.normalize('NFKC').replace(/[\s、。，．,.!！?？「」『』（）()・…]/g, ''); }
function rememberSpoken(text) { if (performance.now() - spokenAt > 20000) spokenRef = ''; spokenRef = (spokenRef + normalizeSpeech(text)).slice(-1500); spokenAt = performance.now(); }
function longestCommon(a, b) { let best = ''; const row = new Array(b.length + 1).fill(0); for (let i = 1; i <= a.length; i++) { let prev = 0; for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = a[i - 1] === b[j - 1] ? prev + 1 : 0; if (row[j] > best.length) best = a.slice(i - row[j], i); prev = keep; } } return best; }
// スピーカーから出た E.D.E.N. 自身の声をマイクが拾った分を取り除く。
function stripEcho(heard) { heard = heard.trim(); if (!spokenRef || !(aiActive() || sessionStartedAt < echoUntil || performance.now() < echoUntil)) return heard; return removePlaybackEcho(heard, spokenRef); }
const stopOnly = /^(?:ストップ|止めて|とめて|止まって|待って|ちょっと待って|静かに|黙って|もういい|もういいよ|大丈夫|オッケー|ok|stop)$/i;
const sleepWords = /^(?:おやすみ(?:なさい)?|スタンバイ|待機(?:して|モード)?|スリープ|休んで(?:いいよ)?|またあとで|good ?night|stand ?by)[。！!\s]*$/i;
function acceptUtterance(heard, acceptedInterruption = false) {
  if (!heard) return '';
  const text = stripEcho(heard);
  if (text.length < 2) return '';
  const wake = matchWake(text), named = edenName.test(text) || !!wake;
  // 短い名前の呼びかけは音量サンプルが足りないことがある。反響除去後の明示呼びかけを優先する。
  if (!acceptedInterruption && !named && !nearVoice(sessionStartedAt)) { if (!standby) notice('周囲の音（テレビなど）と判断して無視しました。'); return ''; }
  // 待機中は、名前で呼ばれたときだけ起きる。
  if (standby) { if (!named) return ''; markUserSpeech(sessionStartedAt); wakeUp(wake?.id || mode, text.slice(wake ? wake.length : 0).replace(edenName, '').replace(/^[、,。！!\s]+/, ''), !!wake); return ''; }
  if (!acceptedInterruption && $('require-name').checked && !named && performance.now() - Math.max(lastUserAt, lastExchangeAt) >= 180000) { notice('名前で呼ばれていないため聞き流しました。「エデン」または各AIの名前で呼びかけてください。'); return ''; }
  markUserSpeech(sessionStartedAt);
  if (stopOnly.test(normalizeSpeech(text))) { stopSpeech(); notice('読み上げを止めました。'); return ''; }
  if (sleepWords.test(text.replace(edenName, '').replace(/^[、,\s]+/, ''))) { enterStandby('待機します。名前を呼べば起きます。'); return ''; }
  return text.replace(edenName, '').replace(/^[、,\s]+/, '') || '';
}
function bargeIn() { bargedIn = true; if (busy) { interrupted = true; controller?.abort(); } stopSpeech(); setState('LISTENING'); notice('割り込みを受け付けました。どうぞ。'); }
async function waitIdle() { for (let i = 0; i < 60 && busy; i++) await new Promise(r => setTimeout(r, 50)); }

// 直近の通知と画面のエラー。シエルの自己保守エージェントへ診断として渡す（シークレット中は溜めない）。
const diagnosticsLog = []; function diag(text) { if (secret) return; diagnosticsLog.push(new Date().toLocaleTimeString('ja-JP') + ' ' + String(text).slice(0, 300)); if (diagnosticsLog.length > 30) diagnosticsLog.shift(); }
window.addEventListener('error', e => diag('ERROR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno)); window.addEventListener('unhandledrejection', e => diag('REJECT ' + (e.reason?.message || e.reason)));
function notice(text = '') { $('notice').textContent = text; if (text) diag(text); }
async function api(kind, body = {}, options = {}) { if (!token) await status(); const r = await fetch('/api/dashboard', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify({ ...body, kind }), signal:options.signal }); const d = await r.json(); if (!r.ok) throw Error(d.error || '取得できませんでした。'); return d; }

// シエルの自己保守はサーバーの裏で進む。見に行って、声で報告し、変更があれば再読込する。
let devWatch;
function watchDevJob() {
  clearInterval(devWatch); let lastLog = ''; devWatch = setInterval(async () => {
    try {
      const { job } = await api('devJob'); if (!job) return clearInterval(devWatch);
      const latest = job.log?.at(-1)?.text || ''; if (job.status === 'running') { if (latest !== lastLog) { lastLog = latest; notice(`シエル改修中${job.executor ? '（' + job.executor + '）' : ''}: ${latest}`); } return; }
      clearInterval(devWatch); history.push({ role: 'assistant', content: job.summary, mode: 'ciel', at: new Date().toISOString() }); history = history.slice(-100); persist(); render(); notice(`シエルの改修: ${({ done: '完了', restored: '元に戻しました', cancelled: '中止', failed: '失敗' })[job.status] || job.status}${job.changed?.length ? ' · 変更 ' + job.changed.length + '件' : ''}`);
      const after = () => { if (job.restart) { api('devJobRestart').catch(() => {}); notice('改修を反映するため再起動しています…'); setTimeout(function wait() { fetch('/api/status').then(r => r.ok ? location.reload() : setTimeout(wait, 1500)).catch(() => setTimeout(wait, 1500)); }, 4000); } else if (job.reload) setTimeout(() => location.reload(), 600); else if (realtimeActive) startListening(); };
      if ($('auto-speak').checked) speak(job.summary, 'ciel', after); else after();
    } catch {}
  }, 4000);
}

// ---- 読み上げ ----
function setState(text) { $('core-state').textContent = text; }
function stopSpeech() { if (speechPlaying || speechOpen) echoUntil = performance.now() + 1500; speechGeneration++; cancelPlayback?.(); cancelPlayback = null; speechQueue = []; speechOpen = false; speechPlaying = false; speechFinished = null; activeAnalyser = null; voiceBands = { level: 0, bass: 0, mid: 0, high: 0 }; document.documentElement.style.setProperty('--voice-level', '0'); window.speechSynthesis?.cancel(); document.querySelectorAll('audio[data-ai-voice]').forEach(a => { a.pause(); a.remove(); }); document.body.classList.remove('speaking'); if (!busy) setState(listening ? 'LISTENING' : 'STANDBY'); }
function localVoices() { return window.speechSynthesis?.getVoices() || []; }
function populateVoices() {
  voices = localVoices(); const selected = voicePrefs[mode]; $('voice-select').replaceChildren();
  const opt = document.createElement('option'); opt.value = ''; opt.textContent = neuralVoice ? 'Kokoroニューラル音声（推奨）' : '自動選択'; $('voice-select').append(opt);
  for (const v of voices) { const option = document.createElement('option'); option.value = v.voiceURI; option.textContent = `${v.name} / ${v.lang}`; $('voice-select').append(option); }
  $('voice-select').value = voices.some(v => v.voiceURI === selected) ? selected : '';
  const japanese = voices.filter(v => /^ja/i.test(v.lang));
  $('voice-note').textContent = neuralVoice ? 'Kokoro 82Mの専用プロファイルをPC内で生成します。手動選択時はブラウザ音声を使います。' : japanese.length ? `日本語音声 ${japanese.length} 種類。AIごとの高さ・速度を適用します。` : '日本語音声がまだ見つかりません。Windowsの音声設定で日本語音声を追加できます。';
}
function browserSpeak(text, chosenMode, current) {
  return new Promise(resolve => {
    const profile = modes[chosenMode] || modes.jarvis; voices = localVoices();
    const lang = profile.lang === 'en' ? /^en/i : /^ja/i, pool = voices.filter(v => lang.test(v.lang));
    const preferred = voices.find(v => v.voiceURI === voicePrefs[chosenMode]); const ranked = pool.sort((a, b) => /Natural|Online|Nanami|Aoi|Aria|Guy/i.test(b.name) - /Natural|Online|Nanami|Aoi|Aria|Guy/i.test(a.name)); const chosen = preferred || ranked[personaIds.indexOf(chosenMode) % Math.max(ranked.length, 1)];
    if (!chosen) { resolve(); return; } const utterance = new SpeechSynthesisUtterance(text); utterance.voice = chosen; utterance.lang = chosen.lang; utterance.pitch = profile.pitch; utterance.rate = Math.min(2, profile.rate * speechRate()); utterance.onend = resolve; utterance.onerror = resolve; if (current === speechGeneration) (rememberSpoken(text), window.speechSynthesis.speak(utterance)); else resolve();
  });
}
async function prepareNeuralAudio(part, chosenMode) { const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify({ text: part, mode: chosenMode }) }); if (!r.ok) throw Error(); return r.blob(); }
function resumeAudio() { return Promise.race([audioContext.resume().catch(() => {}), new Promise(r => setTimeout(r, 300))]); }
async function connectVoiceAnalyser(audio) { try { const AudioEngine = window.AudioContext || window.webkitAudioContext; if (!AudioEngine) return () => {}; audioContext ||= new AudioEngine(); if (audioContext.state === 'suspended') await resumeAudio(); if (audioContext.state !== 'running') return () => {}; const source = audioContext.createMediaElementSource(audio); const analyser = audioContext.createAnalyser(); analyser.fftSize = 256; analyser.smoothingTimeConstant = .72; source.connect(analyser); analyser.connect(audioContext.destination); activeAnalyser = analyser; frequencyData = new Uint8Array(analyser.frequencyBinCount); return () => { if (activeAnalyser === analyser) activeAnalyser = null; try { source.disconnect(); analyser.disconnect(); } catch {} }; } catch { return () => {}; } }
// ニューラル音声が使えずブラウザ音声に切り替わったことを、黙って済ませず表示する。
let fallbackShownAt = 0, labelBeforeFallback = '';
function voiceFallback(on) { const label = $('connection-label'); if (on) { if (!document.body.classList.contains('voice-fallback')) { labelBeforeFallback = label.textContent; document.body.classList.add('voice-fallback'); label.textContent = '代替音声で読み上げ中'; } if (performance.now() - fallbackShownAt > 60000) { fallbackShownAt = performance.now(); notice('ニューラル音声が使えないため、ブラウザの読み上げで話しています（音声エンジンの準備中か停止中です）。'); diag('VOICE FALLBACK'); } } else if (document.body.classList.contains('voice-fallback')) { document.body.classList.remove('voice-fallback'); label.textContent = labelBeforeFallback || label.textContent; } }
async function playSpeechPart(item, chosenMode, current) {
  const part = item.text;
  if (current !== speechGeneration) return;
  if (item.audio) try { const blob = await item.audio; if (current !== speechGeneration) return; if (!blob) throw Error('No audio'); const audio = document.createElement('audio'); audio.dataset.aiVoice = ''; audio.src = URL.createObjectURL(blob); audio.playbackRate = speechRate(); audio.preservesPitch = true; document.body.append(audio); const disconnect = await connectVoiceAnalyser(audio); await new Promise(resolve => { cancelPlayback = resolve; audio.onended = resolve; audio.onerror = resolve; if (current === speechGeneration) (rememberSpoken(part), audio.play()).catch(e => { if (e?.name === 'NotAllowedError' && !autoplayWarned) { autoplayWarned = true; notice('ブラウザの自動再生制限で声が出せません。画面を一度クリックしてください。'); } resolve(); }); else resolve(); }); if (current === speechGeneration) cancelPlayback = null; disconnect(); URL.revokeObjectURL(audio.src); audio.remove(); voiceFallback(false); return; } catch { voiceFallback(true); }
  await browserSpeak(part, chosenMode, current);
}
function finishSpeech(current) { if (current !== speechGeneration) return; lastExchangeAt = performance.now(); echoUntil = lastExchangeAt + 1500; document.body.classList.remove('speaking'); if (!busy) setState(listening ? 'LISTENING' : 'STANDBY'); const done = speechFinished; speechFinished = null; done?.(); }
async function playSpeechQueue(chosenMode, current) { if (speechPlaying || current !== speechGeneration) return; const part = speechQueue.shift(); if (!part) { if (!speechOpen) finishSpeech(current); return; } speechPlaying = true; document.body.classList.add('speaking'); setState('SPEAKING'); await playSpeechPart(part, chosenMode, current); if (current !== speechGeneration) return; speechPlaying = false; playSpeechQueue(chosenMode, current); }
function startSpeechFlow(chosenMode = mode, onComplete) { stopSpeech(); speechOpen = true; speechFinished = onComplete; const current = speechGeneration; return { push(text) { if (current !== speechGeneration) return; const clean = speechSafeText(text); if (clean) { const item = { text: clean }; if (neuralVoice && !voicePrefs[chosenMode]) item.audio = prepareNeuralAudio(clean, chosenMode).catch(() => null); speechQueue.push(item); playSpeechQueue(chosenMode, current); } }, close() { if (current !== speechGeneration) return; speechOpen = false; playSpeechQueue(chosenMode, current); } }; }
function speak(text, chosenMode = mode, onComplete) { const flow = startSpeechFlow(chosenMode, onComplete); for (const part of text.match(/[^。！？!?.\n]{1,110}[。！？!?.\n]?/g) || []) flow.push(part); flow.close(); }
const resumeAfterSpeech = () => realtimeActive && startListening();

// ---- 表示 ----
function messageNode(m) {
  const profile = modes[m.mode] || modes.jarvis; const article = document.createElement('article'); article.className = `message ${m.role}${m.council ? ' council' : ''}${m.report ? ' report' : ''}`;
  if (m.role === 'assistant') article.style.setProperty('--speaker', profile.color.join(','));
  const meta = document.createElement('div'); meta.className = 'message-meta';
  const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = m.role === 'user' ? '⌁' : profile.glyph;
  const name = document.createElement('b'); name.textContent = m.role === 'user' ? 'MASTER' : profile.name + (m.council ? ' · 意見' : m.report ? ' · 報告（声なし）' : '');
  const time = document.createElement('time'); time.textContent = m.welcome ? '' : (m.at ? new Date(m.at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '');
  meta.append(avatar, name, time); const body = document.createElement('div'); body.className = 'message-body'; body.textContent = m.content; article.append(meta);
  { const shown = m.images || (m.image ? [m.image] : []); if (shown.length) { const strip = document.createElement('div'); strip.className = 'message-images'; for (const src of shown) { const img = document.createElement('img'); img.className = 'message-image'; img.alt = '添付した画像'; img.src = src; strip.append(img); } article.append(strip); } }
  article.append(body);
  if (m.role === 'assistant' && !m.council) {
    const actions = document.createElement('div'); actions.className = 'message-actions'; const play = document.createElement('button'); play.textContent = '▷ 再生'; play.onclick = () => speak(m.content, m.mode || mode);
    const copy = document.createElement('button'); copy.textContent = 'コピー'; copy.onclick = async () => { try { await navigator.clipboard.writeText(m.content); copy.textContent = 'コピーしました'; setTimeout(() => copy.textContent = 'コピー', 1800); } catch { notice('コピーできませんでした。文章を選択してコピーしてください。'); } };
    // 声を出すのは表の3人だけ。エージェントの報告とアビスの文章は、コピーだけできる。
    if (profile.tier === 'main' && !m.report) actions.append(play); actions.append(copy);
    // v2.3: アビスの書いた話を、そのまま創作スタジオへ渡して漫画にする（アビスとの共作）。
    if (profile.tier === 'secret' && !m.welcome && m.content.length > 40) { const draw = document.createElement('button'); draw.textContent = 'この話を漫画にする'; draw.onclick = () => manga.open({ idea: m.content.slice(0, 3800) }); actions.append(draw); }
    article.append(actions);
  }
  return article;
}
const starters = {
  jarvis: [['今日の段取りを決める', '今日やりたいことを整理したい。まず何から伝えればいい？'], ['部屋を整える', '今の室温と湿度を教えて。快適にするなら何を操作すればいい？']],
  raphael: [['市場をざっと見る', '日経平均、ドル円、S&P500の今の値と前日比を教えて。'], ['ニュースを3件に絞る', '今日のニュースから、重要な3件と理由を短く教えて。'], ['配下の全員に諮る', 'みんなに聞いて。来月いちばん力を入れるべきことは何だと思う？']],
  ciel: [['アイデアを深める', 'アイデアを一緒に具体化したい。短い質問を一つずつして。'], ['今日を振り返る', '今日あったことを話すから、気づきを一緒に整理して。']],
  cardinal: [['全体の優先順位', '個人・プロジェクト・Artemisの全体を見て、今いちばん先にやるべきことを1つ挙げて。'], ['運用の現在地', 'Artemisの運用の現在地を報告して。止まっているものと判断待ちを分けて。']],
  shion: [['商品の紹介文', 'プロジェクトの商品紹介文を一緒に作りたい。まず誰に届けたいかを聞いて。'], ['今週の発信', '今週のSNS発信の案を3つ出して。季節と天気も踏まえて。']],
  artemis: [['体験を記事にする', '今日やった作業を記事にしたい。芯になる出来事を聞き出して。'], ['見出しを磨く', '記事の見出し案を5つ出したい。まず題材を聞いて。']],
  abyss: [['短編の書き出し', '夜の港町を舞台に、秘密を抱えた二人の短編の書き出しを800字で書いて。'], ['人物を作る', '長編の主人公を作りたい。矛盾を抱えた人物像を3案出して。'], ['世界観を掘る', '魔法の代わりに「音」が力を持つ世界の、歴史と禁忌を考えて。']],
  caretta: [['Small talk', 'Let us have a short chat in English. Ask me about my day.'], ['Rephrase my English', 'Please make this sentence sound natural: I am very tired because many works today.']],
};
function renderSuggestions() {
  const list = starters[viewId()] || starters.jarvis;
  $('suggestions').replaceChildren(...list.map(([label, prompt]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.disabled = busy; b.onclick = () => { $('prompt').value = prompt; $('prompt').focus(); }; return b; }));
}
function greetingText() { return secret ? modes[secretId].greeting : agent && mode === 'raphael' ? `告。${modes[agent].jp}を従えています。\n${modes[agent].jp}の報告は画面に出します。結論は私からお伝えします。` : modes[mode].greeting; }
function render() {
  const previousScroll = $('messages').scrollTop;
  const items = history.length ? history : [{ role: 'assistant', mode: secret ? secretId : mode, content: greetingText(), welcome: true }];
  $('messages').replaceChildren(...items.map(messageNode));
  $('message-count').textContent = history.filter(m => !m.council && !m.report).length || ''; $('suggestions').hidden = history.length > 0; $('messages').scrollTop = followLatest ? $('messages').scrollHeight : previousScroll;
}
function paint() {
  // 表に出るのは、シークレット中はアビス、それ以外は表の3人。エージェントを従えているときも、表はラファエルのまま。
  const p = secret ? modes[secretId] : modes[mode], a = !secret && agent && mode === 'raphael' ? modes[agent] : null;
  document.documentElement.dataset.mode = secret ? secretId : mode; document.documentElement.style.setProperty('--hue', p.color.join(',')); document.documentElement.style.setProperty('--agent', (a || p).color.join(','));
  document.body.classList.toggle('with-agent', !!a);
  document.title = `E.D.E.N. — ${p.name}${a ? ' ▸ ' + a.name : ''}`;
  $('core-class').textContent = p.role; $('core-name').textContent = p.name; $('core-description').textContent = a ? a.description : p.description;
  $('core-agent').hidden = !a; if (a) { $('core-agent-glyph').textContent = a.glyph; $('core-agent-name').textContent = a.name; $('core-agent-role').textContent = `${a.role} · 声なし`; }
  $('personality').textContent = a ? `${a.jp}の報告は画面に、結論はラファエルが声で` : p.personality; $('voice-preview').hidden = secret; $('voice-preview').textContent = p.voice + ' ▷';
  $('prompt').placeholder = (a || p).placeholder;
  $('multi-toggle').hidden = secret || !p.multi; $('dots-button').hidden = secret; $('attach-button').hidden = false;
  document.querySelectorAll('#persona-rail .mode').forEach(b => { const on = !secret && (b.dataset.mode === mode || (!!a && b.dataset.mode === agent)); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  renderSuggestions();
}
function buildRail() {
  const button = (id, kind) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'mode' + (kind ? ' ' + kind : ''); b.dataset.mode = id; b.style.setProperty('--speaker', modes[id].color.join(',')); b.title = kind ? `${modes[id].jp} — ${modes[id].role}（ラファエルの配下・声なし）` : `${modes[id].jp} — ${modes[id].role}`; const g = document.createElement('span'); g.className = 'mode-icon'; g.textContent = modes[id].glyph; const n = document.createElement('b'); n.textContent = kind ? modes[id].name.split(' ')[0] : modes[id].name; b.append(g, n); b.onclick = () => pickPersona(id); return b; };
  const group = document.createElement('div'); group.className = 'agent-group'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'ラファエルの配下のエージェント');
  const tag = document.createElement('span'); tag.className = 'agent-group-label'; tag.textContent = 'ラファエルの配下'; group.append(tag, ...agents.map(id => button(id, 'agent')));
  $('persona-rail').replaceChildren(...allowed.map(id => button(id, ''))); companionPanel?.renderRail();
  $('standby-names').textContent = allowed.map(id => modes[id].jp).join('　') + (agents.length ? `\n${agents.map(id => modes[id].jp).join('　')}（ラファエルが応えます）` : '');
}
// ---- ラファエルの配下のエージェント ----
function refreshView() { paint(); render(); engineNote(); drawModelChoice(); refreshDots(); hideBrief(); dashboard?.modeChanged(); studio?.modeChanged(); }
function callAgent(id, announce = true) {
  if (busy || secret || !agents.includes(id)) return;
  if(companionPanel){companionPanel.open(id);return;}
  if (mode !== 'raphael') switchMode('raphael', false, id); else { stopSpeech(); agent = id; refreshView(); }
  const a = modes[id]; notice(`ラファエルが${a.jp}を従えました。報告は画面に出て、結論はラファエルが伝えます。`);
  if (!announce) return;
  if ($('auto-speak').checked) speak(`告。${a.jp}を呼び出しました。ご用件をどうぞ。`, 'raphael', resumeAfterSpeech); else if (realtimeActive) startListening();
}
function releaseAgent() { if (busy || !agent) return; agent = null; refreshView(); notice('エージェントを下げました。ラファエル本人が答えます。'); }
// 印や一覧を押したとき。従えているエージェントをもう一度押すと下げる。アビスはシークレットモードの入口。
function pickPersona(id) { if (id === secretId) { if (!secret) $('secret-dialog').showModal(); return; } if (agents.includes(id) && agent === id && mode === 'raphael') releaseAgent(); else switchMode(id); }
function applyRecognitionLanguage() { if (recognition) recognition.lang = modes[mode].lang === 'en' ? 'en-US' : 'ja-JP'; }
function switchMode(next, announce = true, withAgent = null) {
  if (next === secretId) return pickPersona(next);
  if (agents.includes(next)) return callAgent(next, announce);
  if (!modes[next] || !allowed.includes(next) || busy) return; clearTimeout(recognitionTimer); recognitionFinal = ''; recognition?.abort(); stopSpeech(); mode = next; agent = next === 'raphael' && agents.includes(withAgent) ? withAgent : null; const p = modes[mode];
  document.body.classList.remove('mode-transition'); void document.body.offsetWidth; document.body.classList.add('mode-transition'); setTimeout(() => document.body.classList.remove('mode-transition'), 900);
  paint(); applyRecognitionLanguage(); drawModelChoice(); $('multi-mode').checked = false; populateVoices(); render(); engineNote(); refreshDots(); hideBrief();
  dashboard?.modeChanged(); studio?.modeChanged(); companionPanel?.renderRail();
  if (token && !secret) api('warm', { mode }).catch(() => {});
  if (announce) { notice(`${p.jp}に切り替えました。会話の続きから話せます。`); if ($('auto-speak').checked) speak(p.greeting, mode, resumeAfterSpeech); else if (realtimeActive) startListening(); }
}
// ---- ローカルモデル: どのAIでも切り替えられる。選ぶと、そのAIの担当モデルとして保存する（設定の「モデル」と同じ保存先） ----
function drawModelChoice() {
  const select = $('local-model'), key = viewId(), kept = select.value, names = (modelInfo ? modelInfo.installed.map(m => m.name) : serverStatus.localModels || []).toSorted((a, b) => a.localeCompare(b));
  const option = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };
  select.replaceChildren(option('', modelInfo ? `自動（${modelInfo.effective[key] || 'なし'}）` : 'モデルは自動'), ...names.map(name => option(name, name)));
  select.value = modelInfo ? (names.includes(modelInfo.assign[key]) ? modelInfo.assign[key] : '') : names.includes(kept) ? kept : '';
  select.title = `${modes[key].jp}が使うPC内のモデル`; $('local-model-who').textContent = modes[key].jp;
}
async function loadModelChoice() { try { modelInfo = await api('modelList'); } catch { modelInfo = null; } drawModelChoice(); engineNote(); }
const currentModel = () => modelInfo?.effective[viewId()] || $('local-model').value || 'モデル自動';
// ダミーモードなど保存できないときだけ、その場かぎりの指定として送る。
function route() { return resolveRoute(mode, $('engine').value, modelInfo ? '' : $('local-model').value, { secret, offline }); }
function engineNote() {
  const automatic = $('engine').value === 'auto', current = route(), local = current.engine === 'local', smart = current.engine === 'smart', a = !secret && agent && mode === 'raphael' ? modes[agent] : null;
  $('local-model-block').hidden = !secret && !local && !smart;
  $('engine').disabled = secret || busy;
  $('engine-note').textContent = secret ? 'アビスはPC内のモデルだけで書きます。クラウドAIには送らず、声も出しません。'
    : a && (local || smart) ? `${a.jp}がPC内で報告を書き（声なし）、ラファエルが結論を話します。`
    : a ? 'クラウドを選んでいる間は、ラファエル本人が答えます（エージェントはPC内でだけ動きます）。'
    : offline && automatic ? 'オフラインのため、PC内のAIだけで答えます。'
      : automatic ? (local ? '無料のPC内処理。返答を生成しながら読み上げます。' : `ふだんはPC内。調べものが必要なときだけ ${$('cloud-choice').value === 'claude' ? 'Claude Code' : 'Codex'}（契約内）へ回します。`)
        : local ? '無料のPC内処理。返答を生成しながら読み上げます。' : current.engine === 'claude' ? 'Claude Codeの契約の利用枠を使います。上限に達したら止まります（追加購入なし）。' : 'ChatGPT契約の利用枠を使います。上限に達したら止まります（追加購入なし）。';
  $('footer-engine').textContent = secret ? `PC内のみ · ${currentModel()}` : a && (local || smart) ? `${a.jp} → ラファエル · PC内` : smart ? 'PC内 ⇄ 契約内クラウド' : local ? `PC内 · ${currentModel()}` : current.engine === 'claude' ? 'Claude Code · 契約内' : 'Codex · ChatGPT契約内';
  persist();
}
function applyNetwork(network) {
  offline = !!network?.offline; $('net-chip').hidden = !offline; $('net-chip').textContent = network?.forced ? 'オフライン（手動）' : 'オフライン'; $('offline-mode').checked = !!network?.forced; document.body.classList.toggle('offline', offline);
  $('offline-note').textContent = offline ? (network?.forced ? 'オフラインモード中です。PC内のAI・声・創作スタジオだけを使い、天気・相場・ニュースは前回の値を表示します。' : '回線が見つからないため、自動でオフライン動作になっています。') : '回線が切れたときは自動でオフライン動作になります。天気・相場・ニュースは前回の値を表示します。';
  engineNote();
}
async function status() {
  try {
    const r = await fetch('/api/status'); if (!r.ok) throw Error(); const d = await r.json(); serverStatus = d; token = d.token; neuralVoice = !!d.neuralVoice;
    const nextAgents = Array.isArray(d.agents) ? d.agents.filter(id => agentIds.includes(id)) : agents;
    if ((Array.isArray(d.personas) && d.personas.join() !== allowed.join()) || nextAgents.join() !== agents.join()) { if (Array.isArray(d.personas)) allowed = d.personas.filter(id => mainIds.includes(id)); agents = nextAgents; if (!allowed.includes(mode)) mode = allowed[0]; if (!agents.includes(agent)) agent = null; buildRail(); paint(); }
    $('secret-toggle').hidden = d.secretPersona !== secretId;
    const engines = [d.local && 'PC内AI', d.codex && 'Codex', d.claude && 'Claude Code'].filter(Boolean);
    $('connection-label').textContent = engines.length ? engines.join(' · ') + (neuralVoice ? ' · 声' : '') : 'AI接続を確認してください'; $('connection-dot').classList.toggle('off', !engines.length); populateVoices();
    for (const [value, ok] of [['codex', d.codex], ['claude', d.claude]]) { const option = $('engine').querySelector(`option[value="${value}"]`); if (option) option.disabled = !ok; }
    drawModelChoice(); if (!d.demo) loadModelChoice(); else modelInfo = null; applyNetwork(d.network); dashboard?.setDemo(!!d.demo); document.body.classList.toggle('demo', !!d.demo);
    if (route().engine === 'local' && !d.local) notice('Ollamaを起動してください。PC内のAIが見つかりません。');
  } catch { notice('アプリに接続できません。起動ファイルから再起動してください。'); $('connection-label').textContent = '未接続'; $('connection-dot').classList.add('off'); }
}
function pending(on) { busy = on; document.body.classList.toggle('working', on); $('send-button').hidden = on; $('stop-button').hidden = !on; $('engine').disabled = on || secret; $('local-model').disabled = on; $('clear-chat').disabled = on; $('secret-toggle').disabled = on; document.querySelectorAll('#persona-rail .mode').forEach(b => b.disabled = on); document.querySelectorAll('#suggestions button').forEach(b => b.disabled = on); setState(on ? 'THINKING' : document.body.classList.contains('speaking') ? 'SPEAKING' : 'STANDBY'); }
function pushExchange(text, reply, speakAs = mode) { history.push({ role: 'user', content: text, mode, at: new Date().toISOString() }, { role: 'assistant', content: reply, mode: speakAs, at: new Date().toISOString() }); history = history.slice(-100); persist(); render(); if ($('auto-speak').checked) speak(reply, speakAs, resumeAfterSpeech); else if (realtimeActive) startListening(); }

// ---- 送信 ----
async function send(event) {
  event?.preventDefault(); if (busy) return; let text = $('prompt').value.trim(); if (!text && !attachments.length) return; if (!text) text = modes[mode].lang === 'en' ? 'Please describe this image.' : (attachments.length > 1 ? 'これらの画像について教えて。' : 'この画像について教えて。');
  lastUserAt = performance.now();
  let command = secret ? { text } : parseCommand(text);
  if (!secret && !command.aircon && !command.appliance) { const offer = followUpCommand(text, history.filter(m => m.role === 'assistant').at(-1)?.content || ''); if (offer) command = { ...command, aircon: offer.aircon, appliance: offer.appliance }; }
  // 「アビス」と呼ばれたら、シークレットモードを始めるか確認する（勝手には入らない）。
  if (command.mode === secretId && dashboard?.wakeEnabled()) { $('prompt').value = ''; recognitionFinal = ''; pickPersona(secretId); notice('アビスはシークレットモードです。始める場合は「シークレットを始める」を押してください。'); if (realtimeActive) recognitionTimer = setTimeout(startListening, 250); return; }
  if (command.mode && dashboard?.wakeEnabled() && (allowed.includes(command.mode) || agents.includes(command.mode))) {
    // 名前だけで呼ばれたら、そのAIが担当の情報をひとこと報告して起きる（エージェントの名前なら、ラファエルが従えて報告する）。
    if (!command.text) { $('prompt').value = ''; recognitionFinal = ''; wakeUp(command.mode, '', true); return; }
    if (agents.includes(command.mode)) { if (!(mode === 'raphael' && agent === command.mode)) callAgent(command.mode, false); } else if (command.mode !== mode || agent) switchMode(command.mode, false);
    text = command.text;
  }
  if (command.tab === 'studio') { dashboard?.show('studio'); notice('創作スタジオを開きました。'); }
  else if (command.tab) { dashboard?.show(command.tab); notice('表示を切り替えました。'); }
  if (command.appliance || command.aircon) {
    if (!token) { await status(); if (!token) return; }
    $('prompt').value = ''; recognitionFinal = ''; stopSpeech();
    try { const result = command.aircon ? await dashboard.operateAircon(command.aircon) : await dashboard.operateAppliance(command.appliance); notice(result.message); pushExchange(text, result.message); } catch (e) { notice(e.message); if (realtimeActive) setTimeout(startListening, 500); } return;
  }
  // 「シエルの声を少し低くして」など。会話AIを通さずに声の設定を変え、変えた声で確認を読み上げる。
  const musicCommand = !secret && parseMusicCommand(text);
  if (musicCommand) {
    $('prompt').value = ''; recognitionFinal = ''; stopSpeech(); pending(true);
    try { const result = await music.run({...musicCommand,closeOnPause:true}); pushExchange(text, result.message); notice(result.message); }
    catch (e) { $('prompt').value = text; notice(e.message); }
    finally { pending(false); if (realtimeActive) recognitionTimer = setTimeout(startListening, 500); }
    return;
  }
  const voiceChange = !secret && voiceTuner && parseVoiceChange(text, mode);
  if (voiceChange && modes[voiceChange.mode]?.tier !== 'main') { $('prompt').value = ''; recognitionFinal = ''; notice(`${modes[voiceChange.mode]?.jp || 'このAI'}は声を出しません。話すのはジャービス・ラファエル・シエルです。`); if (realtimeActive) recognitionTimer = setTimeout(startListening, 250); return; }
  if (voiceChange) {
    if (!token) { await status(); if (!token) return; }
    $('prompt').value = ''; recognitionFinal = ''; stopSpeech();
    try { const message = await voiceTuner.change(voiceChange); notice(message); pushExchange(text, message, voiceChange.mode); } catch (e) { notice(e.message); if (realtimeActive) setTimeout(startListening, 500); } return;
  }
  if ((command.handled && (!command.mode || dashboard?.wakeEnabled())) || !text) { $('prompt').value = ''; recognitionFinal = ''; if (realtimeActive) recognitionTimer = setTimeout(startListening, 250); return; }
  if (!token) { await status(); if (!token) return; }
  followLatest = true; hideBrief();
  clearTimeout(recognitionTimer); recognitionFinal = ''; stopSpeech(); if (!realtimeActive) recognition?.abort(); const selectedMode = secret ? secretId : mode, selectedAgent = !secret && mode === 'raphael' ? agent : null, images = attachments.splice(0), extras = []; drawAttachments();
  const user = { role: 'user', content: text, mode: selectedMode, at: new Date().toISOString(), ...(images.length ? { images: images.map(i => i.url) } : {}) }; history.push(user); $('prompt').value = ''; persist(); render(); pending(true); notice('応答を生成しています…'); controller = new AbortController(); interrupted = false; partialReply = '';
  // 考えている間・話している間も聞き続ける（マスターが割り込めるように）。
  if (realtimeActive) recognitionTimer = setTimeout(startListening, 200);
  try {
    // エージェントの報告は文脈として渡す（成果物の本文がそこにある）。それを受けたラファエルの伝達と、合議の個別意見は渡さない。
    const messages = history.filter(m => !m.council && !m.relay).slice(-24).map(({ role, content }) => ({ role, content: content.slice(0, 12000) })); const selectedRoute = route();
    const payload = secret ? { mode: selectedMode, ...selectedRoute, secret: true, messages, stream: true }
      : { mode: selectedMode, ...selectedRoute, ...(selectedAgent ? { agent: selectedAgent } : {}), cloud: $('cloud-choice').value, multi: $('multi-mode').checked && !!modes[selectedMode].multi, memory: $('memory-profile').value.trim(), dashboard: dashboard?.snapshot(), ...(selectedMode === 'ciel' ? { diagnostics: diagnosticsLog.join('\n').slice(-5500) } : {}), messages, stream: true };
    if (images.length) payload.images = images.map(i => i.data);
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify(payload), signal: controller.signal });
    // シエルは最初の文のあと、長めの句でまとめて話す（つなぎ目を減らす）。
    let d, flow, speechBuffer = '', spokenParts = 0, reportNode = null;
    if (r.headers.get('content-type')?.includes('application/x-ndjson')) {
      if ($('auto-speak').checked && !secret) flow = startSpeechFlow(selectedMode, resumeAfterSpeech);
      const article = messageNode({ role: 'assistant', mode: selectedMode, content: '', welcome: true }), content = article.querySelector('.message-body'); article.querySelector('.message-actions')?.remove(); $('messages').append(article);
      const breakAt = modes[selectedMode].lang === 'en' ? /^([\s\S]*?[.!?\n](?=\s|$)|[\s\S]{90,}?[,;])/ : selectedMode === 'ciel' ? null : /^([\s\S]*?[。！？\n]|[\s\S]{72,}?[、,])/;
      for await (const event of readJsonLines(r.body)) {
        if (event.type === 'error') throw Error(event.error);
        // エージェントの報告: 声に出さず、画面にだけ出す。このあとラファエルが結論を話す。
        if (event.type === 'agentStart') { reportNode = messageNode({ role: 'assistant', mode: event.persona, content: '', report: true, at: new Date().toISOString() }); reportNode.querySelector('.message-actions')?.remove(); article.before(reportNode); setState('AGENT'); notice(`${modes[event.persona]?.jp || ''}が報告を書いています（声なし）…`); }
        if (event.type === 'agentDelta' && reportNode) { reportNode.querySelector('.message-body').textContent += event.text; if (followLatest) $('messages').scrollTop = $('messages').scrollHeight; }
        if (event.type === 'agent') { const report = { role: 'assistant', mode: event.persona, content: event.text, report: true, at: new Date().toISOString() }; history.push(report); extras.push(report); const node = messageNode(report); if (reportNode) reportNode.replaceWith(node); else article.before(node); reportNode = null; notice(`${modes[event.persona]?.jp || ''}の報告を受け取りました。ラファエルが伝えます…`); if (followLatest) $('messages').scrollTop = $('messages').scrollHeight; }
        if (event.type === 'council') { const opinion = { role: 'assistant', mode: event.persona, content: event.text, council: true, at: new Date().toISOString() }; history.push(opinion); extras.push(opinion); article.before(messageNode(opinion)); notice(`${modes[event.persona]?.jp || ''}の意見を受け取りました…`); if (followLatest) $('messages').scrollTop = $('messages').scrollHeight; }
        if (event.type === 'delta') { content.textContent += event.text; partialReply = content.textContent; speechBuffer += event.text; let match; while ((match = speechBuffer.match(breakAt || (spokenParts ? /^([\s\S]{40,}?[。！？\n]|[\s\S]{110,}?[、,])/ : /^([\s\S]*?[。！？\n]|[\s\S]{72,}?[、,])/)))) { spokenParts++; flow?.push(match[1]); speechBuffer = speechBuffer.slice(match[1].length); } setState('RESPONDING'); if (!bargedIn) notice(flow ? '生成しながら会話中…（話しかけると割り込めます）' : '返答を受信中…'); if (followLatest) $('messages').scrollTop = $('messages').scrollHeight; }
        if (event.type === 'done') d = event;
      }
      if (!d) throw Error('応答が途中で切れました。再送してください。');
      flow?.push(speechBuffer); flow?.close();
    } else { d = await r.json(); if (!r.ok) throw Error(d.error || '返答を取得できませんでした。'); }
    history.push({ role: 'assistant', content: d.text, mode: selectedMode, at: new Date().toISOString(), ...(d.agent ? { relay: true } : {}) }); if (d.devJob) watchDevJob(); history = history.slice(-100); persist(); render(); notice(`${d.model} · ${(d.elapsedMs / 1000).toFixed(1)}秒${d.routeReason ? ' · ' + d.routeReason : ''}${d.fallback ? ' · PC内へ自動退避' : ''}`); pending(false); lastExchangeAt = performance.now();
    if (flow && !speechPlaying && !speechOpen && realtimeActive) startListening(); if (!flow && $('auto-speak').checked && !secret) speak(d.text, selectedMode, resumeAfterSpeech); else if (!flow && realtimeActive) startListening();
  } catch (e) {
    if (interrupted && e.name === 'AbortError') { interrupted = false; if (partialReply.trim()) history.push({ role: 'assistant', content: partialReply.trim() + '…（割り込みで中断）', mode: selectedMode, at: new Date().toISOString() }); history = history.slice(-100); persist(); render(); lastExchangeAt = performance.now(); return; }
    stopSpeech(); history = history.filter(m => m !== user && !extras.includes(m)); persist(); render(); $('prompt').value = text; notice(e.name === 'AbortError' ? '生成を停止しました。入力内容は戻しています。' : e.message); if (realtimeActive) setTimeout(() => !busy && startListening(), 500);
  } finally { if (busy) pending(false); controller = null; $('prompt').focus(); }
}

// ---- 画像の添付（PC内の画像対応モデルが読む） ----
// v2.3: 何枚でも（4枚まで）。ファイル選択・クリップボードからの貼り付け（Ctrl+V）・ドロップのどれでも添付できる。
function drawAttachments() {
  const box = $('attachment'); box.hidden = !attachments.length; $('attach-file').value = '';
  box.replaceChildren(...attachments.map((a, i) => { const item = document.createElement('figure'), img = document.createElement('img'), drop = document.createElement('button'); img.src = a.url; img.alt = `添付した画像 ${i + 1}`; drop.type = 'button'; drop.textContent = '×'; drop.setAttribute('aria-label', `画像 ${i + 1} を外す`); drop.onclick = () => { URL.revokeObjectURL(a.url); attachments.splice(i, 1); drawAttachments(); }; item.append(img, drop); return item; }));
  if (attachments.length) { const note = document.createElement('span'); note.textContent = `画像 ${attachments.length}枚（PC内のモデルが読みます）`; box.append(note); }
}
function clearAttachment() { for (const a of attachments.splice(0)) URL.revokeObjectURL(a.url); drawAttachments(); }
async function addAttachments(files) {
  for (const file of files) {
    if (attachments.length >= 4) { notice('一度に見せられる画像は4枚までです。'); break; }
    try {
      // 長辺1280pxへ縮めてJPEGにする（送る量を抑える。元の画像は変更しない）。
      const bitmap = await createImageBitmap(file), scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale); const c = canvas.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86)), data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(blob); });
      attachments.push({ data, url: URL.createObjectURL(blob) }); drawAttachments();
    } catch { notice('この画像は読み込めませんでした。'); }
  }
  if (attachments.length) { notice(`画像を${attachments.length}枚添付しました。PC内のモデルが読みます（クラウドへは送りません）。`); $('prompt').focus(); }
}
const pastedImages = list => [...(list || [])].filter(f => f.type.startsWith('image/'));
$('attach-button').onclick = () => $('attach-file').click();
$('attach-file').onchange = () => addAttachments(pastedImages($('attach-file').files));
// 創作スタジオを開いているときの貼り付けは、スタジオの「参考の絵」になる（studio-ui.mjs）。それ以外は会話への添付。
document.addEventListener('paste', event => { if (document.body.classList.contains('studio-open') || document.querySelector('dialog[open]')) return; const files = pastedImages(event.clipboardData?.files); if (files.length) { event.preventDefault(); dashboard?.show('dialogue'); addAttachments(files); } });
$('chat-form').addEventListener('dragover', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); });
$('chat-form').addEventListener('drop', event => { const files = pastedImages(event.dataTransfer?.files); if (files.length) { event.preventDefault(); addAttachments(files); } });

// ---- マイク ----
function updateMicButton() { document.body.classList.toggle('listening', listening); const label = $('mic-button').querySelector('span'); $('mic-button').classList.toggle('listening', listening || realtimeActive); label.textContent = realtimeActive ? (listening ? '会話中 · 押して終了' : '準備中') : (listening ? '聞き取り停止' : $('realtime-mode').checked ? '声で話す' : '音声入力'); }
function startListening() { if ($('companions-dialog')?.open) return; if (!recognition || !realtimeActive || listening) return; clearTimeout(recognitionTimer); recognitionFinal = ''; if (!aiActive() && !standby) $('prompt').value = ''; try { recognition.start(); } catch { recognitionTimer = setTimeout(startListening, 500); } }
function stopRealtime(message = '連続会話を終了しました。') { realtimeActive = false; clearInterval(gateTimer); gateTimer = null; gateAnalyser = null; micStream?.getTracks().forEach(t => t.stop()); micStream = null; micAnalyser = null; clearTimeout(recognitionTimer); recognitionFinal = ''; recognition?.abort(); listening = false; updateMicButton(); if (!busy) setState('STANDBY'); notice(message); }
async function monitorMicrophone() {
  if (micStream || !navigator.mediaDevices?.getUserMedia) return;
  // autoGainControl は切る（遠くのテレビが、近くの声と同じ大きさに持ち上げられないように）。
  try { const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }); if (!realtimeActive) { stream.getTracks().forEach(t => t.stop()); return; } micStream = stream; const Engine = window.AudioContext || window.webkitAudioContext; audioContext ||= new Engine(); await resumeAudio(); const source = audioContext.createMediaStreamSource(stream); micAnalyser = audioContext.createAnalyser(); micAnalyser.fftSize = 256; source.connect(micAnalyser); micFrequency = new Uint8Array(micAnalyser.frequencyBinCount); gateAnalyser = audioContext.createAnalyser(); gateAnalyser.fftSize = 1024; source.connect(gateAnalyser); gateWave = new Float32Array(gateAnalyser.fftSize); ambientSamples = []; voicedTicks = []; clearInterval(gateTimer); gateTimer = setInterval(sampleMic, 40); } catch {}
}
function beginRealtime(quiet = false) {
  if (!recognition) { notice('このブラウザは音声入力に対応していません。Microsoft EdgeまたはChromeで開いてください。'); return; }
  if (secret) { notice('アビスは文字だけで応えます。シークレット中は声もマイクも使いません。'); return; }
  realtimeActive = true; monitorMicrophone(); $('realtime-mode').checked = true; if (!secret) $('auto-speak').checked = true; persist(); stopSpeech(); updateMicButton(); if (!quiet) notice('連続会話を開始します。マスター、お話しください。'); recognitionTimer = setTimeout(startListening, 150);
}
// 音声認識をPC内で行う（Chrome の on-device 認識。対応していなければ通常の認識のまま）。
async function prepareLocalStt() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition; localSttReady = false;
  if (!recognition || !$('local-stt').checked) { if (recognition && 'processLocally' in recognition) recognition.processLocally = false; return; }
  if (!('processLocally' in recognition) || typeof Recognition.available !== 'function') { $('local-stt-note').textContent = 'このブラウザはPC内の音声認識に対応していません。通常の音声認識を使います。'; return; }
  try {
    const langs = ['ja-JP']; let state = await Recognition.available({ langs, processLocally: true });
    if (state === 'downloadable' || state === 'downloading') { $('local-stt-note').textContent = 'PC内認識用の言語データを取得しています…'; await Recognition.install({ langs, processLocally: true }); state = await Recognition.available({ langs, processLocally: true }); }
    if (state === 'available') { recognition.processLocally = true; localSttReady = true; $('local-stt-note').textContent = '音声認識はPC内で行われます（音声は外へ送られません）。'; }
    else $('local-stt-note').textContent = 'このPCでは日本語のPC内認識が使えません。通常の音声認識を使います。';
  } catch { $('local-stt-note').textContent = 'PC内認識を準備できませんでした。通常の音声認識を使います。'; }
}
function setupMic() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SpeechRecognition) { updateMicButton(); $('mic-button').onclick = () => notice('このブラウザは音声入力に対応していません。Microsoft EdgeまたはChromeで開いてください。'); return; }
  recognition = new SpeechRecognition(); applyRecognitionLanguage(); recognition.interimResults = true; recognition.continuous = false; let prefix = '', musicOnly = false;
  recognition.onstart = () => { musicOnly = music.isPlaying(); listening = true; bargedIn = false; overlappedResult = false; interruptCandidate = null; sessionStartedAt = performance.now(); prefix = realtimeActive ? '' : $('prompt').value; recognitionFinal = ''; updateMicButton(); if (aiActive() || standby) return; setState('LISTENING'); notice(realtimeActive ? '聞き取り中です。話し終えると自動で送信します。' : '聞き取り中です。終了後、内容を確認して送信してください。'); };
  recognition.onresult = e => {
    recognitionFinal = Array.from(e.results).map(r => r[0].transcript).join('').trim();
    // 音楽中の歌詞や部屋の会話は入力欄にも会話にも渡さない。
    musicOnly ||= music.isPlaying();
    if (musicOnly) return;
    if (standby) return;
    if (realtimeActive && aiActive() && !bargedIn) { overlappedResult = true; const own = stripEcho(recognitionFinal); if (!shouldInterrupt(own, Array.from(e.results).every(r => r.isFinal))) return; bargeIn(); }
    $('prompt').value = (prefix + (realtimeActive ? stripEcho(recognitionFinal) : recognitionFinal)).slice(0, 6000);
  };
  recognition.onend = () => {
    const duringMusic = musicOnly || music.isPlaying(); musicOnly = false;
    if (duringMusic) {
      const heard = stripEcho(recognitionFinal); recognitionFinal = ''; listening = false;
      bargedIn = false; overlappedResult = false; interruptCandidate = null; updateMicButton();
      if (isMusicStopRequest(heard) && nearVoice(sessionStartedAt)) {
        music.run({action:'pause',closeOnPause:true}).then(()=>{lastUserAt=performance.now();lastExchangeAt=lastUserAt;if(standby)wakeUp(mode);notice('音楽を止めました。会話できます。');}).catch(e=>notice(e.message));
      }
      if(realtimeActive) recognitionTimer=setTimeout(startListening,250);
      return;
    }
    listening = false; updateMicButton(); if (!realtimeActive) { if (!busy) setState('STANDBY'); return; }
    const heard = recognitionFinal.trim(), wasBargeIn = bargedIn; recognitionFinal = ''; bargedIn = false;
    // E.D.E.N. がまだ話している間は、割り込み以外は自分の声の反響か部屋の音。
    const text = wasBargeIn || (!overlappedResult && !aiActive()) ? acceptUtterance(heard, wasBargeIn) : '';
    overlappedResult = false; interruptCandidate = null;
    if (text) { $('prompt').value = text; recognitionTimer = setTimeout(async () => { await waitIdle(); if (realtimeActive && !busy && $('prompt').value.trim()) send(); else if (realtimeActive) startListening(); }, wasBargeIn ? 50 : 150); }
    else { if (!aiActive() && !standby) $('prompt').value = ''; if (!aiActive() && !heard && !standby) notice('聞き取りを続けています。マスター、お話しください。'); recognitionTimer = setTimeout(startListening, 250); }
  };
  recognition.onerror = e => { listening = false; updateMicButton(); if (e.error === 'aborted') return; if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopRealtime('マイクの利用が許可されていません。画面をクリックすると会話を開始します。'); armStartOnGesture(); return; } if (e.error === 'no-speech' && realtimeActive) return; if (realtimeActive && ['network', 'audio-capture'].includes(e.error)) { notice(e.error === 'network' ? (offline ? 'オフラインのため音声認識サービスに届きません。文字で入力するか、設定の「音声認識をPC内で行う」をお試しください。' : '音声認識サービスに接続できません。再試行しています…') : 'マイクを取得できません。接続を確認してください。'); return; } if (e.error === 'language-not-supported') { $('local-stt').checked = false; persist(); prepareLocalStt(); notice('この言語はPC内認識に未対応でした。通常の音声認識へ戻します。'); return; } notice('音声を認識できませんでした。再度お試しください。'); };
  $('mic-button').onclick = () => { if (realtimeActive) { stopRealtime(); return; } if (listening) { recognition.stop(); return; } if (busy) return; if ($('realtime-mode').checked) { beginRealtime(); return; } stopSpeech(); prefix = $('prompt').value; try { recognition.start(); } catch { notice('音声入力の終了を待ってから再度押してください。'); } };
  updateMicButton();
}

// ---- 待機と呼びかけ起動 ----
function hideBrief() { $('brief-card').hidden = true; }
function showBrief(brief) {
  $('brief-title').textContent = modes[brief.mode]?.lang === 'en' ? 'Right now' : `${modes[brief.mode]?.jp || ''}からの報告`;
  $('brief-items').replaceChildren(...brief.items.flatMap(item => { const dt = document.createElement('dt'); dt.textContent = item.label; const dd = document.createElement('dd'); dd.textContent = item.value; return [dt, dd]; }));
  $('brief-card').hidden = !brief.items.length;
}
function tickStandbyClock() { const now = new Date(); $('standby-clock').textContent = now.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false }); $('standby-date').textContent = now.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }); }
function enterStandby(message = '') {
  if (standby || secret) return; stopSpeech(); if (busy) controller?.abort(); standby = true; document.body.classList.add('standby-on'); $('standby').hidden = false; tickStandbyClock(); hideBrief(); setState('STANDBY');
  $('standby-hint').textContent = recognition ? '名前を呼ぶと起きます' : 'このブラウザでは声で起こせません。画面を押してください';
  if (message) notice(message);
  if (recognition && !realtimeActive) beginRealtime(true);
}
// named = 名前で呼ばれた（画面を押して起こしたときは、従えているエージェントをそのままにする）。
async function wakeUp(id = mode, rest = '', named = false) {
  const wasStandby = standby; standby = false; document.body.classList.remove('standby-on'); $('standby').hidden = true; lastUserAt = performance.now(); lastExchangeAt = performance.now();
  if (id === secretId) { pickPersona(secretId); notice('アビスはシークレットモードです。始める場合は「シークレットを始める」を押してください。'); if (realtimeActive) startListening(); return; }
  if (agents.includes(id)) { if (!(mode === 'raphael' && agent === id)) callAgent(id, false); }
  else if (allowed.includes(id) && (id !== mode || (named && agent))) switchMode(id, false);
  if (rest && rest.length >= 2) { $('prompt').value = rest; send(); return; }
  // エージェントは声を出さない。報告は画面に出し、ラファエルが声で伝える。
  const who = agent && mode === 'raphael' ? agent : mode, w = modes[who], viaAgent = who !== mode;
  const fallback = () => { notice(`${viaAgent ? 'ラファエルが' + w.jp + 'を従えて' : modes[mode].jp + 'が'}起きました。`); if ($('auto-speak').checked) speak(viaAgent ? `告。${w.jp}を呼び出しました。ご用件をどうぞ。` : modes[mode].greeting, mode, resumeAfterSpeech); else if (realtimeActive) startListening(); };
  if (!$('wake-brief').checked || secret) return fallback();
  try {
    notice(`${w.jp}が状況を確認しています…`);
    const snapshot = dashboard?.snapshot() || {}, brief = await api('brief', { mode: who, location: snapshot.location || null, tasks: snapshot.tasks || [] });
    if (brief.mode !== (agent && mode === 'raphael' ? agent : mode) || standby) return;
    showBrief(brief); notice(viaAgent ? `ラファエルが${w.jp}の報告を受け取りました。` : wasStandby ? `${w.jp}が起きました。` : `${w.jp}に切り替えました。`);
    const spoken = !viaAgent ? brief.text : w.lang === 'en' ? `告。${w.jp}の報告を画面に出しました。ご用件をどうぞ。` : `告。${w.jp}からの報告です。${(brief.spoken || []).join('')}ご用件をどうぞ。`;
    if ($('auto-speak').checked) speak(spoken, mode, resumeAfterSpeech); else if (realtimeActive) startListening();
  } catch { fallback(); }
}
$('standby-button').onclick = () => enterStandby(); $('standby-wake').onclick = () => wakeUp(mode);
$('standby').addEventListener('click', e => { if (e.target === $('standby') || e.target.closest('.standby-inner')) wakeUp(mode); });
setInterval(() => {
  if (standby) tickStandbyClock();
  const minutes = Number($('idle-standby').value);
  if (minutes && realtimeActive && !standby && !secret && !aiActive() && !recognitionFinal.trim() && !document.querySelector('dialog[open]') && performance.now() - Math.max(lastUserAt, lastExchangeAt) >= minutes * 60000) enterStandby();
}, 5000);

// ---- シークレットモード ----
async function startSecret() {
  // シークレットモード＝アビス。文字だけで応え、声もマイクも使わない。
  $('secret-dialog').close(); if (busy || secret) return; stopSpeech(); secretResume = realtimeActive; if (realtimeActive) stopRealtime('');
  normalHistory = history; history = []; secret = true; document.body.classList.add('secret'); $('secret-chip').hidden = false; $('secret-toggle').setAttribute('aria-pressed', 'true'); $('secret-toggle').textContent = 'シークレット終了'; $('engine').value = 'auto'; clearAttachment(); diagnosticsLog.length = 0;
  // v3.0: シークレットは創作専用。開くのは創作の画面（漫画・小説と挿絵・動画）。アビスとの相談は「対話」で続けられる。
  paint(); render(); drawModelChoice(); engineNote(); studio?.secretChanged(true); manga?.secretChanged(true); dashboard?.show('studio'); studio?.open('comic'); notice('アビスが起きました。創作の画面です（漫画・小説と挿絵・動画）。ここから先は何も保存しません。相談は「対話」へ。');
}
async function endSecret(silent = false) {
  if (!secret) return; controller?.abort(); stopSpeech(); secret = false; history = normalHistory || []; normalHistory = null; partialReply = ''; $('prompt').value = ''; clearAttachment();
  document.body.classList.remove('secret'); $('secret-chip').hidden = true; $('secret-toggle').setAttribute('aria-pressed', 'false'); $('secret-toggle').textContent = 'シークレット'; studio?.secretChanged(false); manga?.secretChanged(false);
  paint(); render(); drawModelChoice(); engineNote();
  try { const r = await api('secretEnd'); if (!silent) notice(`アビスが沈みました。会話と生成物を消し、モデルをメモリから降ろしました${r.removed ? `（生成物 ${r.removed}件）` : ''}。`); } catch { if (!silent) notice('シークレットを終了し、この画面の会話を消しました。'); }
  if (secretResume && !silent) { secretResume = false; beginRealtime(true); }
}
$('secret-toggle').onclick = () => { if (secret) endSecret(); else $('secret-dialog').showModal(); };
$('secret-cancel').onclick = () => $('secret-dialog').close(); $('secret-start').onclick = startSecret;
// 画面を閉じるときも、サーバー側のシークレットの生成物とモデルを片付ける。
window.addEventListener('pagehide', () => { if (secret && token) fetch('/api/dashboard', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify({ kind: 'secretEnd' }) }).catch(() => {}); });

// ---- Dots（ChatGPT側のキャラクター）への橋渡し ----
function validDots(url) { try { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'chatgpt.com' || u.hostname === 'chat.openai.com') && !u.username && !u.password; } catch { return false; } }
function refreshDots() { $('dots-url').value = dotsUrls[mode] || ''; $('dots-status').textContent = dotsUrls[mode] ? `${modes[mode].jp}のDots会話を登録済みです。` : `${modes[mode].jp}のDots会話は未登録です（未登録のときはChatGPTのトップを開きます）。`; }
$('dots-url').onchange = () => { const value = $('dots-url').value.trim(); if (!value) { delete dotsUrls[mode]; persist(); refreshDots(); return; } if (!validDots(value)) { $('dots-status').textContent = 'https://chatgpt.com/ で始まる会話のURLを入れてください。'; return; } dotsUrls[mode] = value; persist(); refreshDots(); };
$('dots-button').onclick = async () => {
  if (offline) { notice('オフラインのためDotsは開けません。PC内のAIで続けられます。'); return; }
  const last = history.filter(m => m.role === 'user').at(-1)?.content || $('prompt').value.trim();
  if (last) try { await navigator.clipboard.writeText(last); } catch {}
  window.open(dotsUrls[mode] && validDots(dotsUrls[mode]) ? dotsUrls[mode] : 'https://chatgpt.com/', '_blank', 'noopener');
  notice(last ? 'Dotsの会話を開きました。直前の質問をコピーしてあるので、貼り付けて話せます（自動送信はしません）。' : 'Dotsの会話を開きました。');
};

// ---- 配線 ----
let musicPlayer;
const musicReady = import('./music-ui.mjs').then(({initMusic})=>musicPlayer=initMusic(api, notice)).catch(error=>{
  console.error('Music initialization failed',error);
  return {run:async()=>{throw Error('音楽機能を読み込めませんでした。会話は使えます。画面を再読み込みしてください。');}};
});
const music = {run:async command=>(await musicReady).run(command),cancel:()=>musicReady.then(m=>m.cancel?.()),isPlaying:()=>musicPlayer?.isPlaying()||false};
$('chat-form').addEventListener('submit', send); $('prompt').addEventListener('keydown', e => composerKeydown(e, $('prompt'), send)); $('prompt').addEventListener('input', () => { lastUserAt = performance.now(); });
$('engine').onchange = () => { engineNote(); notice(); };
// モデルを選ぶと、いま表示しているAI（エージェントやアビスを含む）の担当モデルとして保存する。
$('local-model').onchange = async () => {
  const key = viewId(), model = $('local-model').value;
  if (modelInfo) try { modelInfo = await api('modelAssign', { key, model }); notice(`${modes[key].jp}のモデルを ${model || '自動（' + (modelInfo.effective[key] || 'なし') + '）'} にしました。次の返事から使います。`); } catch (e) { notice(e.message); }
  drawModelChoice(); engineNote();
};
$('cloud-choice').onchange = () => { engineNote(); };
$('realtime-mode').onchange = () => { if (!$('realtime-mode').checked && realtimeActive) stopRealtime(); else { persist(); updateMicButton(); notice($('realtime-mode').checked ? '連続会話が標準です。「声で話す」を押してください。' : '音声入力後に内容を確認して送信できます。'); } }; $('auto-speak').onchange = () => { persist(); if (!$('auto-speak').checked) stopSpeech(); };
$('stop-button').onclick = () => {controller?.abort();music.cancel();}; $('stop-speech').onclick = () => { stopSpeech(); if (realtimeActive) recognitionTimer = setTimeout(startListening, 250); };
$('voice-preview').onclick = () => speak(modes[mode].greeting); $('test-voice').onclick = () => speak(modes[mode].greeting);
$('settings-button').onclick = () => { populateVoices(); voiceTuner?.refresh(); refreshDots(); modelsPanel?.refresh(); $('settings').showModal(); }; $('voice-select').onchange = () => { voicePrefs[mode] = $('voice-select').value; persist(); };
$('memory-profile').addEventListener('input', persist);
$('clear-chat').onclick = () => $('clear-dialog').showModal(); $('cancel-clear').onclick = () => $('clear-dialog').close(); $('confirm-clear').onclick = () => { stopSpeech(); history = []; persist(); render(); notice(); $('clear-dialog').close(); };
for (const id of ['noise-gate', 'speech-rate', 'require-name', 'idle-standby', 'wake-brief']) $(id).onchange = persist;
$('local-stt').onchange = () => { persist(); prepareLocalStt(); };
$('offline-mode').onchange = async () => { try { applyNetwork(await api('networkSet', { offline: $('offline-mode').checked })); notice($('offline-mode').checked ? 'オフラインモードにしました。PC内の機能だけで動きます。' : 'オンラインに戻しました。'); } catch (e) { notice(e.message); } };
window.speechSynthesis?.addEventListener('voiceschanged', populateVoices);
function clock() { const now = new Date(); $('clock').textContent = now.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric', weekday: 'short' }) + ' ' + now.toLocaleTimeString('ja-JP', { hour12: false }); $('clock').dateTime = now.toISOString(); } clock(); setInterval(clock, 1000);

// ---- 中央の表示（声に反応する） ----
const average = (data, start, end) => { let n = 0; for (let i = start; i < Math.min(end, data.length); i++) n += data[i]; return n / Math.max(1, end - start) / 255; };
function readBands() {
  if (activeAnalyser && frequencyData) { activeAnalyser.getByteFrequencyData(frequencyData); const next = { bass: average(frequencyData, 1, 12), mid: average(frequencyData, 12, 42), high: average(frequencyData, 42, 100) }; next.level = Math.min(1, next.bass * .42 + next.mid * .4 + next.high * .3); voiceBands = { level: voiceBands.level * .35 + next.level * .65, bass: next.bass, mid: next.mid, high: next.high }; }
  else if (micAnalyser && listening && !standby) { micAnalyser.getByteFrequencyData(micFrequency); voiceBands = { level: average(micFrequency, 1, 60), bass: average(micFrequency, 1, 12), mid: average(micFrequency, 12, 42), high: average(micFrequency, 42, 100) }; }
  else voiceBands = { level: voiceBands.level * .88, bass: 0, mid: 0, high: 0 };
  document.documentElement.style.setProperty('--voice-level', voiceBands.level.toFixed(3));
  const spectrum = activeAnalyser ? frequencyData : listening && micAnalyser && !standby ? micFrequency : null;
  document.querySelectorAll('.wave i').forEach((bar, i) => { const value = spectrum ? spectrum[Math.min(spectrum.length - 1, 2 + i * 3)] / 255 : voiceBands.level; bar.style.height = (2 + value * 30) + 'px'; bar.style.opacity = String(.25 + value * .75); });
  return spectrum;
}
let spectrumNow = null;
initCore({ canvas: $('voice-visualizer'), getMode: () => mode, getIds: () => allowed, getAgents: () => agents, getAgent: () => agent, getBands: () => { spectrumNow = readBands(); return voiceBands; }, getSpectrum: () => spectrumNow,
  getFlags: () => ({ secret, standby, working: busy, listening: document.body.classList.contains('listening'), speaking: document.body.classList.contains('speaking'), captioned: true }), onSelect: id => { if (standby) wakeUp(id, '', true); else if (!secret) pickPersona(id); } });

dashboard = initDashboard({ getMode: () => agent || mode, setMode: switchMode, api, onPrompt: text => { dashboard.show('dialogue'); $('prompt').value = text; $('prompt').focus(); }, onStudio: type => { dashboard.show('studio'); studio?.open(type); }, isSecret: () => secret });
// v2.2: 創作スタジオの「参考の絵」を渡す（メモリにだけ置かれる）。
async function uploadRef(blob, hidden) { if (!token) await status(); const r = await fetch('/api/studio/ref' + (hidden ? '?secret=1' : ''), { method: 'POST', headers: { 'Content-Type': blob.type, 'X-Session-Token': token }, body: blob }); const d = await r.json(); if (!r.ok) throw Error(d.error || '参考の絵を受け取れませんでした。'); return d.id; }
// v3.0: 漫画スタジオ（/api/manga。大きな絵を送るので、ダッシュボードの窓口とは別）。
async function mangaCall(kind, body = {}) { if (!token) await status(); const r = await fetch('/api/manga', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify({ ...body, kind }) }); const d = await r.json(); if (!r.ok) throw Error(d.error || '処理できませんでした。'); return d; }
manga = initManga({ call: mangaCall, api, isSecret: () => secret, notice });
studio = initStudio({ api, uploadRef, getMode: () => viewId(), isSecret: () => secret, notice, host: document.querySelector('.chat-panel'), openManga: () => manga.open() });
const modelsPanel = initModels({ api, host: $('settings'), names: Object.fromEntries(personaIds.map(id => [id, modes[id].jp + (modes[id].tier === 'agent' ? '（ラファエルの配下）' : modes[id].tier === 'secret' ? '（シークレットモード）' : '')])), onChange: () => status() });
// 声の調整（設定画面）。試聴は保存前の値で /api/tts に投げる。
voiceTuner = initVoiceTuner({ getMode: () => mode, api, tts: async (text, chosenMode, voice) => { if (!token) await status(); const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Session-Token': token }, body: JSON.stringify({ text, mode: chosenMode, voice }) }); if (!r.ok) throw Error(); return r.blob(); } });
$('messages').addEventListener('scroll', () => { const m = $('messages'); followLatest = m.scrollHeight - m.scrollTop - m.clientHeight < 60; }, { passive: true });
// ブラウザは最初の操作まで音を止めていることがある。クリックかキー入力で解除する。
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { lastUserAt = performance.now(); if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {}); }, { passive: true });
function armStartOnGesture() { const start = e => { if (e.target.closest?.('#mic-button,dialog')) return; document.removeEventListener('pointerdown', start); document.removeEventListener('keydown', start); if (!realtimeActive) beginRealtime(); }; document.addEventListener('pointerdown', start); document.addEventListener('keydown', start); }

companionPanel=initCompanionPanel({getMode:()=>mode,isSecret:()=>secret,onOpen:()=>{clearTimeout(recognitionTimer);recognitionFinal='';recognition?.abort();stopSpeech();},onClose:()=>{if(realtimeActive)startListening();}});
buildRail(); paint(); switchMode(mode, false, agent); engineNote(); setupMic(); refreshDots();
setTimeout(() => document.body.classList.remove('booting'), 2600);
status().then(() => { prepareLocalStt(); return api('devJob'); }).then(d => { if (d?.job?.status === 'running') watchDevJob(); }).catch(() => {});
setInterval(() => { if (!document.hidden && !busy) status(); }, 90000);
const detachedDashboard = params.get('view') === 'dashboard';
if (params.get('standby') === '1' && !detachedDashboard) setTimeout(() => enterStandby(), 500);
else if ($('realtime-mode').checked && recognition && !detachedDashboard) { notice('E.D.E.N.起動。会話を始めます…'); setTimeout(beginRealtime, 600); }
else notice('「声で話す」を押すか、文字で話しかけてください。');
