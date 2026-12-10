// E.D.E.N. v2.1 — 呼びかけで起きたときの「ひとこと報告」。人格ごとに、伝える情報が違う。
// エージェント（カーディナル・しおん・アルテミス・カレッタ）の報告は画面に出し、声で伝えるのはラファエル（app.js 側）。アビスは報告しない。
// AIに作文させず、取得済みのデータから決まった形で組み立てる（速い・作り話をしない）。取れなかった項目は黙って省く。
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { personaMeta } from './public/persona-meta.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(root, 'data', 'project');
const weatherJa = code => code === 0 ? '晴れ' : code <= 3 ? '曇り' : code < 50 ? '霧' : code < 70 ? '雨' : code < 80 ? '雪' : code < 95 ? 'にわか雨' : '雷雨';
const weatherEn = code => code === 0 ? 'clear' : code <= 3 ? 'cloudy' : code < 50 ? 'foggy' : code < 70 ? 'rainy' : code < 80 ? 'snowy' : code < 95 ? 'showery' : 'stormy';
const soon = (promise, ms = 4500) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(null), ms))]).catch(() => null);
const hm = iso => new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

function greeting(hour, lang = 'ja') {
  if (lang === 'en') return hour < 5 ? 'You are up late, Master.' : hour < 11 ? 'Good morning, Master.' : hour < 17 ? 'Good afternoon, Master.' : 'Welcome back, Master.';
  return hour < 5 ? '遅くまでお疲れさまです、マスター。' : hour < 11 ? 'おはようございます、マスター。' : hour < 17 ? 'こんにちは、マスター。' : 'お帰りなさい、マスター。';
}
async function nowSummary() {
  try {
    const file = join(projectRoot, '_sync', 'NOW.md'), [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const next = lines.find(l => /次の一手|次にやる|NEXT|最優先/i.test(l)) || '';
    const waiting = lines.filter(l => /needs_master|判断待ち|マスター判断|PENDING/i.test(l)).length;
    return { updated: info.mtime, next: next.replace(/^[#>*\-\s]+/, '').slice(0, 90), waiting };
  } catch { return null; }
}

// data: {location, google(まとめ済みスナップショット), tasks(端末のタスク)}、get(kind, body) はサーバーのデータ取得。
export async function buildBrief(mode, data, get, { offline = false, demo = false } = {}) {
  const meta = personaMeta[mode] || personaMeta.jarvis, now = new Date(), hour = now.getHours(), en = meta.lang === 'en';
  const google = data.google, items = [], say = [];
  const today = now.toDateString();
  const events = (google?.calendar?.events || []).filter(e => new Date(e.start).toDateString() === today && new Date(e.end || e.start) >= now);
  const openTasks = (google?.tasks || []).filter(t => !t.completed).length + (data.tasks || []).filter(t => !t.done).length;
  const unread = google?.mail?.unreadCount || 0;
  const wantsWeather = ['jarvis', 'shion', 'caretta', 'ciel'].includes(mode), wantsMarket = ['raphael', 'cardinal'].includes(mode), wantsHome = mode === 'jarvis', wantsNow = !demo && ['artemis', 'cardinal'].includes(mode);
  const [weather, quotes, remo, artemis, news] = await Promise.all([
    wantsWeather && data.location ? soon(get('weather', data.location)) : null,
    wantsMarket ? soon(get('quotes', { query: '日経平均 ドル円' })) : null,
    wantsHome ? soon(get('remo', {})) : null,
    wantsNow ? nowSummary() : null,
    mode === 'raphael' ? soon(get('news', { query: '' })) : null,
  ]);
  const add = (label, value, spoken) => { items.push({ label, value }); if (spoken) say.push(spoken); };

  if (weather?.current) {
    const t = Math.round(weather.current.temperature_2m), code = weather.current.weather_code;
    if (en) add('Weather', `${weatherEn(code)}, ${t}°C`, `It is ${weatherEn(code)} and ${t} degrees outside.`);
    else if (mode === 'shion') add('天気', `${weatherJa(code)} ${t}° 湿度${weather.current.relative_humidity_2m}%`, `外は${weatherJa(code)}、${t}度、湿度${weather.current.relative_humidity_2m}パーセントです。${code <= 3 && weather.current.relative_humidity_2m < 65 ? '塩づくりには良さそうな空気ですね。' : ''}`);
    else add('天気', `${weatherJa(code)} ${t}°`, `外は${weatherJa(code)}、${t}度です。`);
  }
  if (remo?.connected) { const d = remo.devices?.find(x => x.events?.te); if (d) add('室内', `${d.events.te.val}°${d.events.hu ? ' / ' + d.events.hu.val + '%' : ''}`, `室内は${d.events.te.val}度${d.events.hu ? '、湿度' + d.events.hu.val + 'パーセント' : ''}です。`); }
  if (google) {
    if (events.length) { const first = events[0]; add(en ? 'Today' : '今日の予定', `${events.length}件 · ${first.allDay ? '終日' : hm(first.start)} ${first.title}`.slice(0, 60), en ? `You have ${events.length} more event${events.length > 1 ? 's' : ''} today.` : `このあとの予定は${events.length}件。次は${first.allDay ? '' : hm(first.start) + 'から'}「${first.title.slice(0, 30)}」です。`); }
    else add(en ? 'Today' : '今日の予定', en ? 'No more events' : 'このあとは無し', en ? 'Nothing else is scheduled today.' : mode === 'raphael' ? '' : '今日はこのあと予定がありません。');
  }
  if (openTasks) add(en ? 'Tasks' : 'タスク', `${openTasks}件`, en ? `${openTasks} tasks are open.` : ['raphael', 'cardinal', 'ciel', 'shion'].includes(mode) ? `未完了のタスクは${openTasks}件です。` : '');
  if (unread && ['jarvis', 'cardinal'].includes(mode)) add('未読メール', `${unread}件`, `未読メールが${unread}件あります。`);
  for (const q of quotes?.quotes || []) if (Number.isFinite(q.price)) add(q.name, `${q.price.toLocaleString('ja-JP')}${Number.isFinite(q.changePercent) ? `（${q.changePercent > 0 ? '+' : ''}${q.changePercent}%）` : ''}`, `${q.name}は${Math.round(q.price * 100) / 100}${Number.isFinite(q.changePercent) ? `、前日比${q.changePercent > 0 ? 'プラス' : 'マイナス'}${Math.abs(q.changePercent)}パーセント` : ''}。`);
  if (news?.items?.length) add('トップニュース', news.items[0].title.slice(0, 60), ''); // 見出しは画面にだけ出す（起きぬけに読み上げない）
  if (artemis) {
    const age = Math.round((Date.now() - artemis.updated) / 3600000), ago = age < 1 ? '1時間以内' : age < 48 ? age + '時間前' : Math.round(age / 24) + '日前';
    add('Artemis 現在地', `${ago}に更新${artemis.waiting ? ` · 判断待ち ${artemis.waiting}` : ''}`,
      mode === 'cardinal' ? `Artemisの現在地の記録は${ago}の更新です。${artemis.waiting ? `判断待ちの記載が${artemis.waiting}か所あります。` : '判断待ちの記載はありません。'}${age > 36 ? '更新が止まっている可能性があります。' : ''}`
        : mode === 'artemis' ? (artemis.next ? `現在地の記録では、次は「${artemis.next.slice(0, 50)}」です。` : `現在地の記録は${ago}に更新されています。`)
          : '');
    if (artemis.next && mode !== 'artemis') items.push({ label: '次の一手', value: artemis.next });
  }
  if (!google && !demo && ['jarvis', 'cardinal', 'ciel', 'shion'].includes(mode)) items.push({ label: 'Google', value: '未接続（設定から追加）' });
  if (offline) add(en ? 'Network' : '回線', en ? 'Offline' : 'オフライン', en ? 'We are offline, so I am working with what is stored on this PC.' : 'いまはオフラインなので、PCの中にある情報だけでお手伝いします。');

  const opener = { jarvis: greeting(hour), raphael: '告。ラファエル、起動しました。', ciel: hour >= 17 ? 'お帰りなさい、マスター。今日もお疲れさまでした。' : greeting(hour), cardinal: 'カーディナル、稼働中。', shion: greeting(hour).replace('、マスター。', '、マスター。しおんです。'), artemis: 'アルテミスです。', caretta: greeting(hour, 'en') }[mode] || greeting(hour);
  const closer = { jarvis: '何から始めましょう。', raphael: '解析したいことをお聞かせください。', ciel: '今日はどんな一日でした？', cardinal: '何を進めますか。', shion: '何から見ましょうか。', artemis: '今日は何を記録しましょうか。', caretta: 'What shall we look into?' }[mode] || '';
  const spoken = say.filter(Boolean).slice(0, 4);
  return { mode, spoken, text: [opener, ...spoken, closer].filter(Boolean).join(en ? ' ' : ''), items: items.slice(0, 7), at: now.toISOString() };
}
