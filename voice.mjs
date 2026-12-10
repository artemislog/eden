// 声の調整（2026-09-29新設）。モードごとの Kokoro 音声設定を voice-settings.json に保存し、読み上げのたびに TTS ワーカーへ渡す。
// 既定値は tts/worker.py の profiles と同じ（保存が無いモードは worker 側の既定を使う）。
import { readFile, writeFile } from 'node:fs/promises';

// Kokoro v1.0 の日本語音声（名前は配布元のまま。声質の説明は聞いた印象ではなく区別用）
export const JA_VOICES = [
  { id: 'jf_alpha', label: '女性 A（alpha）' },
  { id: 'jf_gongitsune', label: '女性 B（gongitsune）' },
  { id: 'jf_nezumi', label: '女性 C（nezumi）' },
  { id: 'jf_tebukuro', label: '女性 D（tebukuro）' },
  { id: 'jm_kumo', label: '男性（kumo）' },
];
const ids = new Set(JA_VOICES.map((v) => v.id));

export const VOICE_DEFAULTS = {
  jarvis: { base: 'jm_kumo', blend: '', mix: 0, speed: 1.0, pitch: 0.93 },
  raphael: { base: 'jf_tebukuro', blend: 'jf_alpha', mix: 0.28, speed: 1.18, pitch: 1.0 },
  ciel: { base: 'jf_alpha', blend: 'jm_kumo', mix: 0.28, speed: 1.05, pitch: 1.0 },
  // v2.0（2026-11-13）追加人格。カレッタ・デウスは英語音声（worker.py の ENGLISH）で固定のため、ここには無い。
  cardinal: { base: 'jm_kumo', blend: '', mix: 0, speed: 1.0, pitch: 0.88 },
  shion: { base: 'jf_nezumi', blend: 'jf_alpha', mix: 0.3, speed: 1.05, pitch: 1.04 },
  artemis: { base: 'jf_gongitsune', blend: '', mix: 0, speed: 1.1, pitch: 1.0 },
  abyss: { base: 'jm_kumo', blend: 'jf_tebukuro', mix: 0.2, speed: 0.95, pitch: 0.85 },
};

const clamp = (n, lo, hi, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : d; };

export function validateVoice(v) {
  if (!v || typeof v !== 'object' || !ids.has(v.base)) throw new Error('声の指定が正しくありません。');
  const blend = ids.has(v.blend) && v.blend !== v.base ? v.blend : '';
  return { base: v.base, blend, mix: blend ? clamp(v.mix, 0, 0.6, 0) : 0, speed: clamp(v.speed, 0.6, 1.6, 1), pitch: clamp(v.pitch, 0.8, 1.2, 1) };
}

export function createVoiceStore(file) {
  let cache = null;
  const load = async () => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')); } catch { cache = {}; }
    return cache;
  };
  return {
    async get(mode) { return (await load())[mode] || null; },
    async all() { const saved = await load(); return Object.fromEntries(Object.keys(VOICE_DEFAULTS).map((m) => [m, { ...(saved[m] || VOICE_DEFAULTS[m]), custom: !!saved[m] }])); },
    async save(mode, voice) {
      if (!Object.hasOwn(VOICE_DEFAULTS, mode)) throw new Error('モードが正しくありません。');
      const saved = await load();
      if (voice === null) delete saved[mode]; else saved[mode] = validateVoice(voice);
      await writeFile(file, JSON.stringify(saved, null, 2));
      return this.all();
    },
  };
}
