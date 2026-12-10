import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { matchWake, edenName } from '../public/persona-meta.mjs';
import { isMusicStopRequest } from '../public/music-command.mjs';

const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const accept = source.slice(source.indexOf('function acceptUtterance('), source.indexOf('function bargeIn('));
function harness(overrides = {}) {
  const wakes = [];
  const context = vm.createContext({
    matchWake, edenName, stripEcho: text => text, normalizeSpeech: text => text.replace(/[。！!\s]/g, ''), nearVoice: () => false,
    sessionStartedAt: 0, standby: false, mode: 'jarvis',
    $: () => ({ checked: false }), performance: { now: () => 60000 }, lastUserAt: 0, lastExchangeAt: 0,
    notice() {}, markUserSpeech() {}, stopSpeech() {}, enterStandby() {},
    stopOnly: /^ストップ$/, sleepWords: /^おやすみ$/,
    wakeUp: (...args) => wakes.push(args), ...overrides,
  });
  vm.runInContext(accept, context);
  return { accept: context.acceptUtterance, wakes };
}
test('short explicit names survive the volume gate and wake the requested AI', () => {
  for (const [name, id] of [['ジャービス', 'jarvis'], ['ラファエル', 'raphael']]) {
    assert.equal(harness().accept(name), name);
    const h = harness({ standby: true });
    assert.equal(h.accept(name), '');
    assert.equal(h.wakes[0][0], id);
  }
});
test('unnamed background speech and the removed playback echo stay rejected', () => {
  assert.equal(harness().accept('今日もよい一日を'), '');
  assert.equal(harness({ stripEcho: () => '' }).accept('ラファエル'), '');
  assert.equal(harness({ nearVoice: () => true }).accept('こんにちは'), 'こんにちは');
});
test('accepted overlapping speech is not discarded by a second volume or name gate', () => {
  const h = harness({ $: () => ({ checked: true }) });
  assert.equal(h.accept('その話はあとにして', true), 'その話はあとにして');
  assert.equal(h.accept('その話はあとにして'), '');
  assert.equal(h.accept('ストップ。', true), '');
  assert.equal(harness({ stripEcho: () => '' }).accept('反響', true), '');
});
test('name-free follow-up lasts three minutes and renews on the latest exchange', () => {
  let now = 179999;
  const opts = { $: () => ({ checked: true }), nearVoice: () => true, performance: { now: () => now } };
  assert.equal(harness(opts).accept('もう少し詳しく'), 'もう少し詳しく');
  now = 180000;
  assert.equal(harness(opts).accept('もう少し詳しく'), '');
  assert.equal(harness({ ...opts, lastUserAt: 100000 }).accept('もう少し詳しく'), 'もう少し詳しく');
  assert.equal(harness({ ...opts, lastExchangeAt: 100000 }).accept('もう少し詳しく'), 'もう少し詳しく');
});
test('three-minute idle sleep waits for in-progress speech and wakes only by name', () => {
  let tick, slept = 0, now = 179999;
  const c = vm.createContext({
    setInterval: fn => { tick = fn; }, standby: false, secret: false, realtimeActive: true,
    aiActive: () => false, recognitionFinal: '', lastUserAt: 0, lastExchangeAt: 0,
    performance: { now: () => now }, $: () => ({ value: '3' }),
    document: { querySelector: () => null }, enterStandby: () => { slept++; }, tickStandbyClock() {},
  });
  const normalized = source.replace(/\r\n/g, '\n');
  const offset = normalized.indexOf('setInterval(() => {\n  if (standby) tickStandbyClock()');
  assert.ok(offset >= 0);
  vm.runInContext(normalized.slice(offset, normalized.indexOf('}, 5000);', offset) + 9), c);
  tick(); assert.equal(slept, 0);
  now = 180000; c.recognitionFinal = 'まだ話しています'; tick(); assert.equal(slept, 0);
  c.recognitionFinal = ''; tick(); assert.equal(slept, 1);
  const h = harness({ standby: true, nearVoice: () => true });
  h.accept('普通の話'); assert.equal(h.wakes.length, 0);
  h.accept('ラファエル'); assert.equal(h.wakes[0][0], 'raphael');
});

test('overlap aborts playback immediately and sends the completed utterance once', async () => {
  const elements = new Map();
  const timers = new Map(); let serial = 0, active = true, aborted = 0, sent = 0;
  const c = vm.createContext({
    window: { SpeechRecognition: class {} }, recognition: null,
    realtimeActive: true, listening: false, standby: false, bargedIn: false,
    music: {isPlaying:()=>false}, isMusicStopRequest,
    overlappedResult: false, interruptCandidate: null,
    recognitionFinal: '', recognitionTimer: null, sessionStartedAt: 0, busy: true,
    performance: { now: () => 50000 }, matchWake, edenName,
    normalizeSpeech: text => text.replace(/[。！!\s]/g, ''), stopOnly: /^ストップ$/,
    stripEcho: text => text === 'AI自身の声' ? '' : text,
    nearInterruptVoice: () => true,
    aiActive: () => active,
    interrupted: false,
    controller: { abort: () => { c.busy = false; aborted++; } },
    stopSpeech: () => { active = false; },
    acceptUtterance: (text, accepted) => accepted ? text : '',
    $: id => { if (!elements.has(id)) elements.set(id, { value: '', checked: true }); return elements.get(id); },
    updateMicButton() {}, applyRecognitionLanguage() {}, setState() {}, notice() {},
    waitIdle: async () => {}, send: () => { sent++; }, startListening() {},
    setTimeout: fn => { timers.set(++serial, fn); return serial; },
    clearTimeout: id => timers.delete(id),
  });
  vm.runInContext(source.slice(source.indexOf('function bargeIn()'), source.indexOf('async function waitIdle()')), c);
  vm.runInContext(source.slice(source.indexOf('function shouldInterrupt('), source.indexOf('function markUserSpeech(')), c);
  vm.runInContext(source.slice(source.indexOf('function setupMic()'), source.indexOf('// ---- 待機と呼びかけ起動')), c);
  c.setupMic(); c.recognition.onstart();
  const result = text => c.recognition.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
  result('AI自身の声'); assert.equal(aborted, 0);
  result('その話は'); assert.equal(aborted, 1);
  assert.equal(active, false); assert.equal(c.interrupted, true);
  result('その話はあとにして'); assert.equal(aborted, 1);
  c.recognition.onend();
  assert.equal(elements.get('prompt').value, 'その話はあとにして');
  for (const fn of timers.values()) await fn();
  assert.equal(sent, 1);
  timers.clear(); active = true; c.busy = true; c.nearInterruptVoice = () => false;
  c.recognition.onstart(); result('雑音からの誤認識');
  active = false; c.busy = false; // 認識終了の直前にAIの読み上げが終わっても、捨てた音を送らない。
  c.recognition.onend(); for (const fn of timers.values()) await fn();
  assert.equal(sent, 1); assert.equal(aborted, 1);
  let playing=true,pauses=0;
  c.music={isPlaying:()=>playing,run:async command=>{assert.equal(command.action,'pause');pauses++;playing=false;}};
  c.nearVoice=()=>true;c.lastUserAt=0;c.lastExchangeAt=0;
  timers.clear();c.recognition.onstart();result('ラファエル、今日の予定は');
  c.recognition.onend();for(const fn of timers.values())await fn();
  assert.equal(sent,1);assert.equal(pauses,0);
  timers.clear();c.recognition.onstart();result('止めてください');c.recognition.onend();
  await Promise.resolve();assert.equal(pauses,1);assert.equal(c.lastUserAt,50000);
  playing=true;timers.clear();c.recognition.onstart();result('歌詞を拾った');playing=false;c.recognition.onend();
  for(const fn of timers.values())await fn();assert.equal(sent,1);
});

test('music listening accepts only explicit stop requests, not ordinary conversation or quoted stop words',()=>{
  for(const text of ['ストップ','止めて','音楽を止めてください','ジャービス、音楽ストップ','一時停止して','stop'])assert.equal(isMusicStopRequest(text),true,text);
  for(const text of ['こんにちは','ラファエル','次の曲','止めてと言っていた','止めないで','大丈夫','今日の予定は'])assert.equal(isMusicStopRequest(text),false,text);
});

test('overlap requires sustained recent sound, not a click or stale loudness', () => {
  const c = vm.createContext({ gateAnalyser: {}, audioContext: { state: 'running' }, sessionStartedAt: 0, interruptTicks: [] });
  vm.runInContext(source.slice(source.indexOf('function nearInterruptVoice('), source.indexOf('function shouldInterrupt(')), c);
  c.interruptTicks = [920, 960]; assert.equal(c.nearInterruptVoice(1000), false);
  c.interruptTicks = Array.from({ length: 10 }, (_, i) => 600 + 40 * i);
  assert.equal(c.nearInterruptVoice(1000), true);
  assert.equal(c.nearInterruptVoice(1600), false);
  c.interruptTicks = [100, 140, 180, 220, 600, 640, 680, 900, 940, 980];
  assert.equal(c.nearInterruptVoice(1000), false);
  c.audioContext.state = 'suspended'; assert.equal(c.nearInterruptVoice(1000), false);
});
test('even names and stop commands need voice evidence; unstable interim words do not interrupt', () => {
  let now = 1000, voice = false;
  const c = vm.createContext({ performance: { now: () => now }, nearInterruptVoice: () => voice,
    normalizeSpeech: text => text.replace(/[。！!\s]/g, ''), matchWake, edenName, stopOnly: /^待って$/,
    interruptCandidate: null });
  vm.runInContext(source.slice(source.indexOf('function shouldInterrupt('), source.indexOf('function markUserSpeech(')), c);
  assert.equal(c.shouldInterrupt('ラファエル', true), false);
  assert.equal(c.shouldInterrupt('待って', true), false);
  voice = true;
  assert.equal(c.shouldInterrupt('その話は', false), false);
  now += 100; assert.equal(c.shouldInterrupt('その話はあとにして', false), false);
  now += 150; assert.equal(c.shouldInterrupt('その話はあとにして', false), true);
  assert.equal(c.shouldInterrupt('待って。', true), true);
  assert.equal(c.shouldInterrupt('', true), false);
});
