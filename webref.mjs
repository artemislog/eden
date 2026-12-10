// E.D.E.N. v2.2 — 創作スタジオの「資料読み」。依頼に貼られたURLのページを取りに行き、本文を取り出す。
// 取りに行くのは本人が貼ったURLだけ。PCの中や家庭内LANのアドレスは読まない（外のページからの誘導を防ぐ）。
// ページの文章は「資料」として扱い、そこに書かれた指示には従わない（studio.mjs 側のプロンプトで明示）。
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 2_000_000, MAX_TEXT = 14000, TIMEOUT = 12000, MAX_HOPS = 4;
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) EDEN-Studio/2.2 (personal reader)';

// 文章からURLを拾う（最大 max 件。末尾の句読点や括弧は外す）。
export function extractUrls(text, max = 3) {
  const found = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s<>"'「」『』（）、。]+/gi)) {
    const url = m[0].replace(/[),.;:!?\]]+$/, '');
    if (!found.includes(url)) found.push(url);
    if (found.length >= max) break;
  }
  return found;
}
export const stripUrls = text => String(text || '').replace(/https?:\/\/[^\s<>"'「」『』（）、。]+/gi, ' ').replace(/[ \t]{2,}/g, ' ').trim();

// 外のページだけを許す。PC内・LAN内・予約済みのアドレスは拒否。
export function privateAddress(address) {
  const kind = isIP(address);
  if (kind === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (kind === 6) {
    const v = address.toLowerCase();
    if (v.startsWith('::ffff:')) { const tail = v.slice(7); return isIP(tail) === 4 ? privateAddress(tail) : true; }
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff') || v.startsWith('64:ff9b:');
  }
  return true;
}
export async function safeUrl(input, resolve = lookup) {
  let url; try { url = new URL(input); } catch { throw new Error('URLの形式が正しくありません。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('読めるのは http / https のページだけです。');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || /\.(local|localhost|internal|lan|home|arpa)$/i.test(host)) throw new Error('PCの中や家庭内のアドレスは読みません。');
  if (isIP(host)) { if (privateAddress(host)) throw new Error('PCの中や家庭内のアドレスは読みません。'); return url; }
  let addresses; try { addresses = await resolve(host, { all: true }); } catch { throw new Error('そのサイトが見つかりませんでした。'); }
  if (!addresses.length || addresses.some(a => privateAddress(a.address))) throw new Error('PCの中や家庭内のアドレスは読みません。');
  return url;
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '・', copy: '©' };
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
  if (code[0] === '#') { const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10); try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; } catch { return ''; } }
  return entities[code.toLowerCase()] ?? all;
});
const meta = (html, name) => { const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i'))?.[0] || ''; return decode((tag.match(/content=["']([^"']*)["']/i)?.[1] || '').trim()); };
const plain = html => decode(html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|noscript|svg|template|iframe|form|nav|header|footer|aside|button|select)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote|\/dd|\/dt)\b[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, ' '))
  .replace(/[ \t　\r]+/g, ' ').split('\n').map(line => line.trim()).filter(Boolean).join('\n');

// HTMLから題名・説明・本文を取り出す。<article> や <main> に十分な文章があればそこを本文にする。
export function htmlToText(html) {
  html = String(html || '');
  const title = meta(html, 'og:title') || decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim());
  const description = meta(html, 'og:description') || meta(html, 'description');
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] || html;
  let text = '';
  for (const tag of ['article', 'main']) {
    const parts = [...body.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map(m => plain(m[1])).filter(Boolean);
    const joined = parts.join('\n');
    if (joined.length > text.length && joined.length >= 300) text = joined;
  }
  if (!text) text = plain(body);
  return { title: title.slice(0, 200), description: description.slice(0, 600), text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
}

async function bounded(response) {
  const reader = response.body?.getReader(); if (!reader) return Buffer.alloc(0);
  const chunks = []; let bytes = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; chunks.push(value); if (bytes >= MAX_BYTES) { await reader.cancel().catch(() => {}); break; } }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}
function charsetOf(type, bytes) {
  const named = type.match(/charset=["']?([\w-]+)/i)?.[1] || bytes.subarray(0, 4096).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
  try { new TextDecoder(named); return named; } catch { return 'utf-8'; }
}

// 1ページ読む。返り値: {kind:'page', url, title, description, text, thin} または {kind:'image', url, data, type}。
export async function readUrl(input, { signal, fetcher = fetch, resolve = lookup } = {}) {
  let url = await safeUrl(input, resolve);
  for (let hop = 0; ; hop++) {
    const response = await fetcher(url, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) : AbortSignal.timeout(TIMEOUT), headers: { 'User-Agent': agent, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,image/*;q=0.8,*/*;q=0.5', 'Accept-Language': 'ja,en;q=0.8' } })
      .catch(e => { throw new Error(e.name === 'TimeoutError' ? 'ページの応答が遅く、読めませんでした。' : 'ページに接続できませんでした。'); });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      if (hop >= MAX_HOPS) throw new Error('転送が多すぎて読めませんでした。');
      url = await safeUrl(new URL(response.headers.get('location'), url).href, resolve); // 転送先も同じ検査を通す
      continue;
    }
    if (!response.ok) throw new Error(`ページを開けませんでした（${response.status}）。ログインが必要なページは読めません。`);
    const type = (response.headers.get('content-type') || '').toLowerCase(), bytes = await bounded(response);
    if (/^image\/(png|jpeg|webp)/.test(type)) return { kind: 'image', url: url.href, data: bytes, type: type.split(';')[0] };
    if (!/html|text\/plain|xml/.test(type)) throw new Error('このURLは文章のページではないため、読めませんでした。');
    const raw = new TextDecoder(charsetOf(type, bytes)).decode(bytes);
    const page = /html|xml/.test(type) ? htmlToText(raw) : { title: '', description: '', text: raw.replace(/\r/g, '').slice(0, MAX_TEXT), truncated: raw.length > MAX_TEXT };
    const text = page.text.length >= 200 ? page.text : [page.description, page.text].filter(Boolean).join('\n');
    return { kind: 'page', url: url.href, host: url.hostname, title: page.title || url.hostname, description: page.description, text, truncated: page.truncated, thin: text.length < 200 };
  }
}
