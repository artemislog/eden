// Independent loopback preview. Never import the production server or CLI adapters.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {emptyWorkspace, entry, dotUrl, LIMIT, executionPlan, contextOf} from './public/workspace-contract.mjs';
const publicRoot = new URL('./public/', import.meta.url);
export function createPreview({getPort} = {}) {
  const token = randomBytes(32).toString('hex');
  let state = emptyWorkspace();
  const json = (res, code, data) => {res.writeHead(code, {'content-type':'application/json; charset=utf-8'}); res.end(JSON.stringify(data));};
  const server = http.createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const host = `127.0.0.1:${getPort ? getPort() : server.address().port}`;
    const path = new URL(req.url, `http://${host}`).pathname;
    const documentNavigation = req.method === 'GET' && ['/', '/workspace.html'].includes(path) && req.headers['sec-fetch-dest'] === 'document';
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`) || (req.headers['sec-fetch-site'] === 'cross-site' && !documentNavigation)) return json(res,403,{error:'接続元が許可されていません。'});
    try {
      if (req.method === 'GET' && path === '/api/workspace/session') return json(res,200,{token, transport:'stub', mobile:'未公開', persistence:'この試作プロセス内のみ'});
      if (path.startsWith('/api/')) {
        if (req.headers['x-session-token'] !== token) return json(res,403,{error:'セッションを再取得してください。'});
        if (req.method === 'GET' && path === '/api/workspace') return json(res,200,state);
        if (req.method !== 'POST') return json(res,404,{error:'Not found'});
        const chunks=[]; let bytes=0; for await (const chunk of req) { bytes+=chunk.length; if (bytes > 20000) return json(res,413,{error:'入力が大きすぎます。'}); chunks.push(chunk); }
        const raw=Buffer.concat(chunks).toString('utf8');
        let body; try {body=JSON.parse(raw);} catch {return json(res,400,{error:'JSONを確認してください。'});}
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res,400,{error:'入力が不正です。'});
        if (path === '/api/workspace') {
          if (body.revision !== state.revision) return json(res,409,{error:'別の画面で更新されています。再読み込みしてください。'});
          if (body.action === 'add') {
            if (state.entries.length >= LIMIT) return json(res,400,{error:'共有項目は128件までです。'});
            state.entries.push({...entry(body.entry), id:randomUUID()});
          } else if (body.action === 'dot') state.dotUrl=dotUrl(body.url);
          else if (body.action === 'delete') {
            if (!state.entries.some(e=>e.id===body.id)) return json(res,404,{error:'項目が見つかりません。'});
            state.entries=state.entries.filter(e=>e.id!==body.id);
          } else if (body.action === 'clear') state={...emptyWorkspace(), revision:state.revision};
          else return json(res,400,{error:'操作が不正です。'});
          state.revision++; return json(res,200,state);
        }
        if (path === '/api/workspace/chat') {
          if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 6000) return json(res,400,{error:'メッセージは1〜6000字です。'});
          const plan=executionPlan(body);
          const context=contextOf(state);
          const user={id:randomUUID(), role:'user', text:body.text.trim()};
          const assistant={id:randomUUID(), role:'assistant', text:`[STUB / ${plan.provider}] 入力を受け付けました。共有項目${context.entries.length}件を参照する境界を確認しました。推論・CLIジョブは実行していません。`, provider:plan.provider};
          state.messages=[...state.messages,user,assistant].slice(-LIMIT); state.revision++;
          return json(res,200,{state, plan, context});
        }
        return json(res,404,{error:'この試作では未接続です。'});
      }
      if (req.method !== 'GET') return json(res,405,{error:'Method not allowed'});
      const file = path === '/' ? 'workspace.html' : path.slice(1);
      // No arbitrary file or legacy live-application routes.
      const assets = {'workspace.html':'text/html', 'workspace.mjs':'text/javascript', 'workspace-contract.mjs':'text/javascript', 'workspace.css':'text/css', 'favicon.svg':'image/svg+xml'};
      if (!Object.hasOwn(assets,file)) return json(res,404,{error:'Not found'});
      const bytes = await readFile(new URL(file,publicRoot));
      res.writeHead(200, {'content-type':assets[file]+'; charset=utf-8'}); res.end(bytes);
    } catch (error) {json(res,400,{error:error.message});}
  });
  return server;
}
export function workspaceHandler(getPort) {
  return createPreview({getPort}).listeners('request')[0];
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server=createPreview(); server.listen(0,'127.0.0.1',()=>console.log(`E.D.E.N. isolated preview: http://127.0.0.1:${server.address().port}`));
}
