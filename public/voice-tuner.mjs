// 声の調整（2026-09-29新設）。設定画面の「音声設定」の下に、モードごとの声を変える欄を足す。
// 保存先はサーバーの voice-settings.json（voice.mjs）。試聴は保存前の値で /api/tts に投げる。
// v2.1: 声を出すのは表の3人だけ（エージェントとアビスは声を出さない）。
const NAMES = { jarvis: 'ジャービス', raphael: 'ラファエル', ciel: 'シエル' };
const SAMPLE = {
  jarvis: 'お帰りなさいませ。本日の予定を確認しておきました。',
  raphael: '告。解析が完了しました。結論から申し上げます。',
  ciel: 'お疲れさまです、マスター。今日はどんな一日でした？',
  cardinal: 'カーディナル、稼働中。判断待ちが二件あります。',
  shion: 'しおんです。今日もいっしょに進めましょう。',
  artemis: 'アルテミスです。今日は何を記録しましょうか。',
  abyss: 'アビス、監視を継続中。異常はありません。',
};

export function initVoiceTuner({ getMode, api, tts }) {
  const anchor = document.getElementById('test-voice');
  if (!anchor) return;
  const box = document.createElement('section');
  box.className = 'voice-tuner';
  box.innerHTML = `<h3>声の調整</h3>
    <p class="muted">モードごとに、ベースの声・混ぜる声・速さ・高さを変えられます。「試す」は保存前の設定で読み上げます。</p>
    <label for="vt-mode">モード</label><select id="vt-mode"></select>
    <label for="vt-base">ベースの声</label><select id="vt-base"></select>
    <label for="vt-blend">混ぜる声</label><select id="vt-blend"></select>
    <label for="vt-mix">混ぜる割合 <output id="vt-mix-out"></output></label><input type="range" id="vt-mix" min="0" max="0.6" step="0.02">
    <label for="vt-speed">速さ <output id="vt-speed-out"></output></label><input type="range" id="vt-speed" min="0.6" max="1.6" step="0.01">
    <label for="vt-pitch">声の高さ <output id="vt-pitch-out"></output></label><input type="range" id="vt-pitch" min="0.8" max="1.2" step="0.01">
    <div class="vt-buttons"><button type="button" id="vt-try">試す ▷</button><button type="button" id="vt-save" class="primary-button">保存</button><button type="button" id="vt-reset">初期値に戻す</button></div>
    <p id="vt-status" class="muted" role="status"></p>`;
  anchor.after(box);
  const $ = (id) => box.querySelector('#' + id);
  let state = null, audio = null;

  const fill = (sel, items, withNone) => sel.replaceChildren(...(withNone ? [['', 'なし']] : []).concat(items).map(([v, t]) => Object.assign(document.createElement('option'), { value: v, textContent: t })));
  const pct = (n) => `${Math.round(n * 100)}%`;
  const showOutputs = () => {
    $('vt-mix-out').textContent = $('vt-blend').value ? pct(+$('vt-mix').value) : '—';
    $('vt-speed-out').textContent = `×${(+$('vt-speed').value).toFixed(2)}`;
    const p = +$('vt-pitch').value;
    $('vt-pitch-out').textContent = p === 1 ? '標準' : p < 1 ? `低め（${p.toFixed(2)}）` : `高め（${p.toFixed(2)}）`;
    $('vt-mix').disabled = !$('vt-blend').value;
  };
  const current = () => ({ base: $('vt-base').value, blend: $('vt-blend').value, mix: +$('vt-mix').value, speed: +$('vt-speed').value, pitch: +$('vt-pitch').value });
  const showMode = () => {
    const v = state.settings[$('vt-mode').value];
    $('vt-base').value = v.base; $('vt-blend').value = v.blend || ''; $('vt-mix').value = v.mix; $('vt-speed').value = v.speed; $('vt-pitch').value = v.pitch;
    $('vt-status').textContent = v.custom ? '保存済みの設定です。' : '初期値のままです。';
    showOutputs();
  };
  const load = async () => {
    state = await api('voiceSettings');
    const voices = state.voices.map((v) => [v.id, v.label]);
    fill($('vt-mode'), Object.entries(NAMES)); fill($('vt-base'), voices); fill($('vt-blend'), voices, true);
    $('vt-mode').value = Object.hasOwn(NAMES, getMode()) ? getMode() : 'jarvis';
    showMode();
  };

  $('vt-mode').onchange = showMode;
  for (const id of ['vt-base', 'vt-blend', 'vt-mix', 'vt-speed', 'vt-pitch']) $(id).oninput = () => { showOutputs(); $('vt-status').textContent = '未保存の変更があります。'; };
  $('vt-try').onclick = async () => {
    $('vt-status').textContent = '生成中…';
    try {
      audio?.pause();
      const blob = await tts(SAMPLE[$('vt-mode').value], $('vt-mode').value, current());
      audio = new Audio(URL.createObjectURL(blob));
      await audio.play();
      $('vt-status').textContent = '試聴中（まだ保存していません）';
    } catch { $('vt-status').textContent = '音声を生成できませんでした（音声エンジンの準備中かもしれません）。'; }
  };
  $('vt-save').onclick = async () => {
    try { state = await api('voiceSettingsSave', { mode: $('vt-mode').value, voice: current() }); showMode(); $('vt-status').textContent = `${NAMES[$('vt-mode').value]}の声を保存しました。次の読み上げから使います。`; }
    catch (e) { $('vt-status').textContent = e.message || '保存できませんでした。'; }
  };
  $('vt-reset').onclick = async () => {
    try { state = await api('voiceSettingsSave', { mode: $('vt-mode').value, voice: null }); showMode(); $('vt-status').textContent = '初期値に戻しました。'; }
    catch (e) { $('vt-status').textContent = e.message || '戻せませんでした。'; }
  };
  // 声での依頼（commands.mjs の parseVoiceChange の結果）を保存して、確認の文を返す
  async function change(c) {
    const name = NAMES[c.mode];
    if (!name) return 'カレッタ・デウスの声は英語音声で固定のため、調整できません。';
    if (c.reset) { state = await api('voiceSettingsSave', { mode: c.mode, voice: null }); return `${name}の声を元に戻しました。`; }
    const now = (await api('voiceSettings')).settings[c.mode];
    const next = { base: now.base, blend: now.blend || '', mix: now.mix, speed: now.speed, pitch: now.pitch };
    if (c.base) { next.base = c.base; next.blend = ''; next.mix = 0; }
    if (c.pitch) next.pitch = Math.min(1.2, Math.max(0.8, next.pitch + c.pitch));
    if (c.speed) next.speed = Math.min(1.6, Math.max(0.6, next.speed + c.speed));
    state = await api('voiceSettingsSave', { mode: c.mode, voice: next });
    const saved = state.settings[c.mode];
    const parts = [];
    if (c.base) parts.push(c.base === 'jm_kumo' ? '男性の声に' : '女性の声に');
    if (c.pitch) parts.push(saved.pitch === now.pitch ? `高さはもう${c.pitch < 0 ? '一番低い' : '一番高い'}設定です` : `高さを${saved.pitch.toFixed(2)}に`);
    if (c.speed) parts.push(saved.speed === now.speed ? `速さはもう${c.speed < 0 ? '一番遅い' : '一番速い'}設定です` : `速さを×${saved.speed.toFixed(2)}に`);
    return `${name}の声を変えました（${parts.join('、')}）。元に戻すときは「${name}の声を元に戻して」と言ってください。`;
  }
  return { change, refresh: () => load().catch(() => { $('vt-status').textContent = '声の設定を読み込めませんでした。'; }) };
}
