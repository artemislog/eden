// demo.mjs — 記事・動画撮影用のダミーモード（2026-09-26）。
// 起動: Start-EdenDemo.cmd（EDEN_PUBLIC_DEMO=1、ポート4329）。通常のE.D.E.N.（4328）とは別プロセス・別ポートで動くので、
// ブラウザの保存領域（会話履歴・マスター情報・表示設定）も自動的に別になる（localStorageはポートごとに分かれる）。
//
// ダミーに差し替えるもの: Google予定・ToDo・メール・アカウント名、Nature Remo（家電・センサー）、業務側アプリの名前とURL。
// 使わないもの: シエルの記憶（読まない・書かない）、Project Artemisの NOW.md、自己保守エージェント、Codex（常にローカルAI）。
// 家電操作は送信せず「送信したことにする」だけ。天気・市場・ニュースは公開情報なので実データのまま（地点は東京に固定）。

export const demoMode = process.env.EDEN_PUBLIC_DEMO === '1';

const DAY = 86400000;
function at(dayOffset, hh, mm = 0) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return new Date(d.getTime() + dayOffset * DAY + (hh * 60 + mm) * 60000).toISOString();
}

export function demoGoogleSnapshot() {
  const acct = { id: 'demo-account', displayName: 'Demo' };
  return {
    generatedAt: new Date().toISOString(), source: 'Demo data', account: acct,
    registeredAccounts: [{ ...acct, isCurrent: true }], connectedAccounts: [acct],
    calendar: {
      visibleCalendarCount: 2, visibleCalendars: ['予定', '作業'],
      events: [
        { title: '開発ログの下書きレビュー', start: at(0, 10), end: at(0, 11), location: '', calendar: '作業', account: 'Demo', allDay: false },
        { title: 'ローカルLLMのベンチマーク', start: at(0, 14), end: at(0, 15, 30), location: '', calendar: '作業', account: 'Demo', allDay: false },
        { title: '週次の振り返り', start: at(1, 9, 30), end: at(1, 10), location: 'オンライン', calendar: '予定', account: 'Demo', allDay: false },
        { title: '音声エンジンの更新', start: at(2, 13), end: at(2, 14), location: '', calendar: '作業', account: 'Demo', allDay: false },
        { title: '記事公開日', start: at(4, 0), end: at(5, 0), location: '', calendar: '予定', account: 'Demo', allDay: true },
      ],
    },
    tasks: [
      { title: 'ダッシュボードのスクリーンショットを撮る', list: '作業', account: 'Demo', due: at(0, 18), completed: false },
      { title: '開発ログ #7 の構成を決める', list: '作業', account: 'Demo', due: at(1, 18), completed: false },
      { title: 'テストを全件通す', list: '作業', account: 'Demo', due: '', completed: true },
      { title: '参考書を1章読む', list: '個人', account: 'Demo', due: at(3, 21), completed: false },
    ],
    mail: {
      unreadCount: 3,
      items: [
        { subject: '【お知らせ】サービスの定期メンテナンスについて', from: 'Demo Service', account: 'Demo', date: at(0, 8, 12), snippet: 'いつもご利用ありがとうございます。メンテナンスの予定をお知らせします。', starred: false },
        { subject: 'ビルドが完了しました', from: 'CI', account: 'Demo', date: at(-1, 22, 40), snippet: 'すべてのテストが成功しました。', starred: true },
      ],
    },
    news: null,
  };
}

const demoRemo = () => ({
  connected: true, at: new Date().toISOString(),
  devices: [{ name: 'Remo（デモ）', events: { te: { val: 24.6 }, hu: { val: 48 }, il: { val: 120 } } }],
  appliances: [
    { id: 'demo-tv', name: 'テレビ', type: 'TV', settings: null, signals: [],
      controls: [{ action: 'power', label: '電源' }, { action: 'vol-up', label: '音量＋' }, { action: 'vol-down', label: '音量−' }] },
    { id: 'demo-light', name: '照明', type: 'LIGHT', settings: null, signals: [],
      controls: [{ action: 'on', label: '全灯' }, { action: 'off', label: '消灯' }, { action: 'night', label: '常夜灯' }] },
    { id: 'demo-ac', name: 'エアコン', type: 'AC', settings: null, signals: [],
      aircon: { modes: { cool: { temps: ['24', '25', '26', '27', '28'], volumes: ['auto', '1', '2'] }, warm: { temps: ['20', '21', '22', '23'], volumes: ['auto'] }, dry: { temps: [], volumes: ['auto'] } },
        settings: { power: 'on', mode: 'cool', temp: '26', volume: 'auto' } } },
  ],
});

const TOKYO = { lat: 35.6812, lon: 139.7671 };

// 戻り値 null は「実データの処理へ進む」（公開情報のみ）。
export function demoService(kind, body = {}) {
  if (kind === 'connections') return { remo: true, google: true, freee: false, agent: false, googleCalendar: true };
  if (kind === 'remo') return demoRemo();
  if (kind === 'remoConnect') return { connected: true, deviceCount: 1, applianceCount: 3 };
  if (kind === 'signal' || kind === 'applianceAction' || kind === 'airconAction') {
    const name = { 'demo-tv': 'テレビ', 'demo-light': '照明', 'demo-ac': 'エアコン' }[body.applianceId] || '家電';
    return { sent: true, appliance: name, action: body.action || '', message: `${name}へ操作信号を送りました。（デモ: 実際には送信していません）` };
  }
  if (kind === 'calendar') {
    const s = demoGoogleSnapshot();
    return { connected: true, events: s.calendar.events.map((e, i) => ({ id: 'demo-' + i, summary: e.title, start: e.start, end: e.end, location: e.location, url: '' })), range: { from: at(0, 0), to: at(7, 0) }, source: 'Demo data', at: new Date().toISOString() };
  }
  if (kind === 'devJob') return { job: null, available: false };
  return null;
}

// 天気の地点は東京に固定（利用者の地点を写さない）
export function demoBody(kind, body = {}) {
  return kind === 'weather' ? { ...body, ...TOKYO } : body;
}

// 画面ファイルの差し替え: 業務側アプリの固有名・URL、Self ConnectのURLを出さない（D39③）
export function demoTransform(file, text) {
  if (file === 'dashboard.mjs') {
    return text
      .replace(/https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(\?[^'"]*)?/g, 'https://example.com/')
      .replace(/https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+\/edit/g, 'https://example.com/')
      .replace(/OmniHub/g, '自作GASアプリ')
      .replace(/Self Connect/g, 'Google連携');
  }
  if (file === 'index.html') return text.replace(/<title>([^<]*)<\/title>/, '<title>$1</title>');
  return text;
}
