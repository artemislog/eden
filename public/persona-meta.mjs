// E.D.E.N. v2.1 — 人格（AI）の公開メタ情報。サーバー（personas.mjs）と画面（app.js）の両方が読む正本。
// 口調・役割の本文（システムプロンプト）は personas.mjs にあり、ここには画面と呼びかけに必要な情報だけを置く。
//
// scope: 記憶と参照資料の区画。personal=本人（利用者）/ workspaceProject=プロジェクト / artemis=Project Artemis / common=共通。
//        区画をまたいで記憶を混ぜない（Artemisは匿名運用。CARDINALだけが本人の秘書として全区画を読む）。
// wake : 呼びかけとして認識する名前（音声認識の表記ゆれを含む正規表現の断片）。
// widgets: その人格で最初に並べるダッシュボードの項目。
// tier : main=表に立って話す3人（ジャービス・ラファエル・シエル）/ agent=ラファエルの配下で働き、声を出さない / secret=シークレットモード専用（アビス）。
//        （2026-11-15 本人指定: 表はラファエル、その下にエージェント。シークレットモードはアビス。）
export const personaMeta = {
  jarvis: {
    name: 'JARVIS', jp: 'ジャービス', glyph: '◈', color: [80, 214, 255], sigil: 'hex', tier: 'main', scope: 'personal', lang: 'ja', auto: 'local',
    role: '暮らしの補佐', description: '家と一日を整え、次の一手を先回りする。', personality: '冷静・簡潔・乾いたユーモア',
    voice: '落ち着いた低めの声', pitch: 0.65, rate: 1.0,
    greeting: 'お帰りなさい、マスター。\n準備は整っています。今日は何から始めましょう。',
    placeholder: '何から始めましょう、マスター。',
    wake: 'ジャービス|ジャーヴィス|jarvis', widgets: ['brief', 'weather', 'tasks', 'home', 'calendar', 'watchlist', 'news'],
  },
  raphael: {
    name: 'RAPHAEL', jp: 'ラファエル', glyph: '✧', color: [248, 209, 126], sigil: 'tri', tier: 'main', scope: 'personal', lang: 'ja', auto: 'smart', multi: true,
    role: '解析と助言・エージェントの指揮', description: '情報を紐解き、配下のエージェントを従えて、結論から答える。', personality: '端正・客観的・分析志向',
    voice: '端正な中高音', pitch: 1.12, rate: 1.2,
    greeting: '告。ラファエル、起動しました。\nマスター、解析したいことをお聞かせください。',
    placeholder: '解析したいことをお聞かせください。「みんなに聞いて」で配下の全員に諮ります。',
    wake: 'ラファエル(?:先生)?|ラファエロ(?:先生)?|raphael', widgets: ['brief', 'watchlist', 'markets', 'news', 'workspace', 'tasks'],
  },
  ciel: {
    name: 'CIEL', jp: 'シエル', glyph: '✦', color: [194, 151, 255], sigil: 'petal', tier: 'main', scope: 'personal', lang: 'ja', auto: 'smart',
    role: '対話と相棒', description: '想いを理解し、可能性を広げる。', personality: '知的・親しみ・少し得意げ',
    voice: '中性的でなめらかな声', pitch: 1.12, rate: 1.15,
    greeting: 'マスター、シエルです。\n考えがまとまっていなくても大丈夫。一緒に形にしていきましょう。',
    placeholder: 'マスター、今どんなことを考えていますか。',
    wake: 'シエル|シエラ|ciel', widgets: ['brief', 'strategy', 'tasks', 'studio', 'workspace', 'weather'],
  },
  cardinal: {
    name: "PLANNER", jp: "プランナー", glyph: '◉', color: [255, 96, 112], sigil: 'ring', tier: 'agent', under: 'raphael', scope: 'personal', lang: 'ja', auto: 'smart', 
    role: "段取りと整理", description: "目標を小さな手順へ分け、優先順位を一緒に考える。", personality: "落ち着き・整理・具体的",
    voice: '低く静かな声', pitch: 0.8, rate: 1.05,
    greeting: "プランナーです。\n取り組みたいことを整理しましょう。",
    placeholder: "目標と、いま困っていることをどうぞ。",
    wake: "プランナー|planner", widgets: ['brief', 'omni', 'tasks', 'calendar', 'workspace', 'watchlist'],
  },
  shion: {
    name: "PARTNER", jp: "パートナー", glyph: '❖', color: [72, 220, 200], sigil: 'crystal', tier: 'agent', under: 'raphael', scope: 'personal', lang: 'ja', auto: 'smart',
    role: "日常とアイデア", description: "日々の工夫やアイデアを、身近な言葉で一緒に考える。", personality: "親しみ・好奇心・柔らかい",
    voice: 'やわらかく明るい声', pitch: 1.2, rate: 1.05,
    greeting: "パートナーです。\n今日はどんなことを話しましょう。",
    placeholder: "身近なことから、自由に話してください。",
    wake: "パートナー|partner", widgets: ['brief', 'tasks', 'calendar', 'workspaceProject', 'news', 'weather'],
  },
  artemis: {
    name: "WRITER", jp: "ライター", glyph: '☾', color: [150, 170, 255], sigil: 'moon', tier: 'agent', under: 'raphael', scope: 'personal', lang: 'ja', auto: 'smart',
    role: "文章と表現", description: "伝えたいことを整理し、自分らしい文章にする。", personality: "率直・丁寧・読者目線",
    voice: '澄んだ落ち着いた声', pitch: 1.05, rate: 1.1,
    greeting: "ライターです。\n何を、誰に伝えたいですか。",
    placeholder: "文章の題材や、直したい表現をどうぞ。",
    wake: "ライター|writer", widgets: ['brief', 'artemis', 'studio', 'news', 'tasks'],
  },
  // アビス: シークレットモードそのもの。表の一覧には出ず、シークレットを始めると現れる。声は出さず、記憶も残さない（scope: none）。
  abyss: {
    name: 'ABYSS', jp: 'アビス', glyph: '◐', color: [255, 82, 168], sigil: 'depth', tier: 'secret', scope: 'none', lang: 'ja', auto: 'local',
    role: '創作研究・記録なし', description: 'PC内でいちばん創作に向くモデルだけで書く。終了すると、何も残らない。', personality: '履歴なし・記憶なし・ログなし',
    voice: '声は出しません', pitch: 0.75, rate: 1.0,
    greeting: 'アビスです。ここはシークレットモード。会話と生成物は、終了すると消えます。\n書きたいものを、そのまま伝えてください。',
    placeholder: '書きたい物語、場面、人物を伝えてください。',
    wake: 'アビス|abyss', widgets: ['studio'],
  },
  caretta: {
    name: "TUTOR", jp: "チューター", glyph: '✺', color: [255, 176, 84], sigil: 'shell', tier: 'agent', under: 'raphael', scope: 'common', lang: 'en', auto: 'smart',
    role: "English conversation", description: "A patient companion for learning and conversation.", personality: "Patient, curious, clear",
    voice: 'Calm English voice', pitch: 0.95, rate: 1.0,
    greeting: "Hello. I am your tutor.\nWhat would you like to explore?",
    placeholder: "Ask me anything — in English.",
    wake: "チューター|tutor", widgets: ['brief', 'weather', 'news', 'watchlist', 'tasks'],
  },
};
export const personaIds = Object.keys(personaMeta);
// 表に立つ3人／ラファエルの配下／シークレット専用。
export const mainIds = personaIds.filter(id => personaMeta[id].tier === 'main');
export const agentIds = personaIds.filter(id => personaMeta[id].tier === 'agent');
export const secretId = 'abyss';
export const isAgent = id => agentIds.includes(id);
// ダミーモード（記事・動画の撮影用）で見せる人格。個人・事業の区画は出さない。
export const demoPersonaIds = ['jarvis', 'raphael', 'ciel'];
export const isPersona = id => typeof id === 'string' && Object.hasOwn(personaMeta, id);
export const scopeLabels = { personal: '本人（利用者）', workspaceProject: 'プロジェクト', artemis: 'Project Artemis', common: '共通', none: '記録しない' };

// 呼びかけ → 人格ID。文頭の「ねえ」「おい」「Hey」は許す。
const wakeSource = personaIds.map(id => `(?<${id}>${personaMeta[id].wake})`).join('|');
const wakeHead = new RegExp(`^(?:ねえ[、,\\s]*|おい[、,\\s]*|hey[,\\s]*|ok[,\\s]*)?(?:${wakeSource})(?:さん|モード)?`, 'i');
const wakeAnywhere = new RegExp(`(?:${wakeSource})`, 'i');
export function matchWake(text, anywhere = false) {
  const m = String(text || '').normalize('NFKC').trim().match(anywhere ? wakeAnywhere : wakeHead);
  if (!m) return null;
  const id = personaIds.find(k => m.groups[k] !== undefined);
  return id ? { id, length: m[0].length, index: m.index } : null;
}
// E.D.E.N. 自体への呼びかけ（人格は変えずに起こす）
export const edenName = /^(?:ねえ|おい|hey|ok)?[、,\s]*(?:エデン|イーデン|eden)(?:さん)?/i;
