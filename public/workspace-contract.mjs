export const LIMIT = 128;
export const kinds = Object.freeze(['purpose', 'decision', 'task', 'artifact']);
export const emptyWorkspace = () => ({version:1, revision:0, dotUrl:'', entries:[], messages:[]});
export function dotUrl(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 500) throw Error('正規ChatGPTの会話URLを指定してください。');
  let url; try { url = new URL(value); } catch { throw Error('URLの形式を確認してください。'); }
  if (url.protocol !== 'https:' || url.hostname !== 'chatgpt.com' || url.port || url.username || url.password || url.search || url.hash || !/^\/c\/[a-zA-Z0-9-]+\/?$/.test(url.pathname)) throw Error('https://chatgpt.com/c/… の会話URLのみ設定できます。');
  return url.href;
}
export function entry(input) {
  if (!input || !kinds.includes(input.kind) || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 2000) throw Error('項目と本文（1〜2000字）を確認してください。');
  return {kind:input.kind, text:input.text.trim()};
}
export function executionPlan(input) {
  if (!input || !['conversation', 'heavy'].includes(input.kind)) throw Error('実行種別が不正です。');
  const provider = input.kind === 'conversation' ? 'ollama' : input.provider ?? 'codex';
  if (!['ollama', 'codex', 'claude'].includes(provider) || (input.kind === 'heavy' && provider === 'ollama')) throw Error('実行先が不正です。');
  return Object.freeze({kind:input.kind, provider, transport:'stub', ready:false, automaticFallback:false, meteredApi:false,
    reason:'認証経路・契約枠・追加課金の確認待ち。外部呼出しは未接続。'});
}
export function contextOf(workspace) {
  return {version:1, entries:workspace.entries.map(({id, kind, text}) => ({id, kind, text}))};
}
