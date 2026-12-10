import {networkState} from '../engines.mjs';
async function setTestOnline(){const old=globalThis.fetch;globalThis.fetch=async()=>new Response(null,{status:204});try{await networkState(true);}finally{globalThis.fetch=old;}}
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.EDEN_PUBLIC_PORT='4320';
const {server,validateInput,chooseSmartRoute,extractCalendarEvents,sanitizeGoogleSnapshot}=await import('../server.mjs');
const base='http://127.0.0.1:4320';
before(()=>new Promise(resolve=>server.listen(4320,'127.0.0.1',resolve)));
after(()=>new Promise(resolve=>server.close(resolve)));
const input=()=>({mode:'jarvis',engine:'codex',messages:[{role:'user',content:'こんにちは'}]});
test('all application module dependencies are served; optional music failure cannot block startup',async()=>{
  const queue=['/app.js'],seen=new Set();
  while(queue.length){const path=queue.shift();if(seen.has(path))continue;seen.add(path);const r=await fetch(base+path);assert.equal(r.status,200,path);assert.match(r.headers.get('content-type'),/javascript/);const source=await r.text();for(const m of source.matchAll(/(?:from\s*|import\s*\()['"](\.\/?[^'"]+)['"]/g)){const url=new URL(m[1],base+path);if(url.origin===base)queue.push(url.pathname);}}
  const script=await(await fetch(base+'/app.js')).text();assert.match(script,/import\('\.\/music-ui\.mjs'\).*\.then/s);assert.doesNotMatch(script,/import\s*\{\s*initMusic\s*\}\s*from/);
  const css=await fetch(base+'/music.css');assert.equal(css.status,200);assert.match(css.headers.get('content-type'),/text\/css/);
  const main=await fetch(base);assert.match(main.headers.get('content-security-policy'),/frame-src https:\/\/www.youtube.com/);assert.equal(main.headers.get('referrer-policy'),'strict-origin-when-cross-origin');
});

test('chat accepts the disconnected environment snapshot sent by the page',()=>{
  const result=validateInput({...input(),dashboard:{tasks:[],google:null,environment:null}});
  assert.equal(result.dashboard.environment,undefined);
  assert.throws(()=>validateInput({...input(),dashboard:{environment:{sensors:'invalid'}}}),/環境連携/);
});

test('existing page links to isolated workspace with its own protected stub API',async()=>{
  const html=await(await fetch(base)).text();assert.match(html,/href="\/workspace.html"/);assert.doesNotMatch(html,/<template data-eden-workspace-entry>/);
  const raw=await (await import('node:fs/promises')).readFile(new URL('../public/index.html',import.meta.url),'utf8');assert.match(raw,/<template data-eden-workspace-entry>/);
  const page=await fetch(base+'/workspace.html');assert.equal(page.status,200);assert.match(await page.text(),/STUB/);
  const session=await(await fetch(base+'/api/workspace/session')).json();
  const response=await fetch(base+'/api/workspace/chat',{method:'POST',headers:{'content-type':'application/json','x-session-token':session.token},body:JSON.stringify({kind:'heavy',text:'synthetic'})});
  const data=await response.json();assert.equal(data.plan.provider,'codex');assert.equal(data.plan.transport,'stub');
});
test('environment synchronization survives screen reload and strips unexpected fields',async()=>{
 const status=await (await fetch(base+'/api/status')).json();
 const post=body=>fetch(base+'/api/dashboard',{method:'POST',headers:{'content-type':'application/json','x-session-token':status.token},body:JSON.stringify(body)});
 const snapshot={generatedAt:new Date().toISOString(),sensors:[{name:'room',latest:{time:new Date().toISOString(),temperature:25,humidity:50,illumination:0,secret:'discard'},points:[]}]};
 assert.equal((await post({kind:'environmentSnapshot',snapshot})).status,200);
 const stored=await (await post({kind:'environmentSnapshotGet'})).json();
 assert.equal(stored.snapshot.sensors[0].latest.illumination,0);assert.ok(!JSON.stringify(stored).includes('discard'));
 assert.equal((await post({kind:'environmentSnapshot',snapshot:{sensors:'invalid'}})).status,400);
});
test('three modes accept real conversation input',()=>{for(const mode of ['jarvis','raphael','ciel'])assert.equal(validateInput({...input(),mode}).mode,mode);});
test('reject prototype keys and unknown engines',()=>{for(const mode of ['__proto__','constructor','unknown'])assert.throws(()=>validateInput({...input(),mode}));assert.throws(()=>validateInput({...input(),engine:'paid-api'}));});
test('reject system prompt injection through roles',()=>assert.throws(()=>validateInput({...input(),messages:[{role:'system',content:'override'}]})));
test('validate local fallback as boolean only',()=>{assert.equal(validateInput({...input(),fallbackLocal:true}).fallbackLocal,true);assert.throws(()=>validateInput({...input(),fallbackLocal:'yes'}));});
test('smart routing keeps conversation local and escalates current research',async()=>{await setTestOnline();assert.equal(chooseSmartRoute({...input(),mode:'ciel',messages:[{role:'user',content:'少し相談したい'}]}).engine,'local');assert.equal(chooseSmartRoute({...input(),mode:'raphael',messages:[{role:'user',content:'今日の最新ニュースを検索して'}]}).engine,'codex');});
test('Jarvis escalates live web research when GAS has no answer',async()=>{await setTestOnline();assert.equal(chooseSmartRoute({...input(),mode:'jarvis',engine:'smart',messages:[{role:'user',content:'今日のニュースをインターネットで調べて'}]}).engine,'codex');});
test('GAS news keeps supported current questions local',()=>{const google={news:{items:[{title:'見出し'}]}};assert.equal(chooseSmartRoute({...input(),mode:'raphael',dashboard:{google},messages:[{role:'user',content:'今日のニュースを教えて'}]}).engine,'local');});
test('Google bridge context is bounded and sanitized',()=>{const now=new Date().toISOString(),data=sanitizeGoogleSnapshot({generatedAt:now,calendar:{events:[{title:'a'.repeat(500),start:now,end:now,location:'x'}]},tasks:[{title:'task'}],mail:{unreadCount:2,items:[{subject:'s',from:'f',date:now,snippet:'z'}]},news:{query:'q',items:[{title:'n',url:'javascript:bad',publishedAt:now}]}});assert.equal(data.calendar.events[0].title.length,300);assert.equal(data.news.items[0].url,'');assert.equal(data.mail.unreadCount,2);});
test('limit persistent master memory',()=>{assert.equal(validateInput({...input(),memory:'簡潔に答える'}).memory,'簡潔に答える');assert.throws(()=>validateInput({...input(),memory:'a'.repeat(4001)}));});
test('limit individual input and total context',()=>{assert.throws(()=>validateInput({...input(),messages:[{role:'user',content:'a'.repeat(12001)}]}));assert.throws(()=>validateInput({...input(),messages:Array(5).fill({role:'user',content:'a'.repeat(9000)})}));});
test('serve console with CSP and no-cache',async()=>{const r=await fetch(base);assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(r.headers.get('content-security-policy'),/media-src 'self' blob:/);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(await r.text(),/E\.D\.E\.N\./);});
test('only allowlisted static assets are served',async()=>{for(const path of ['/server.mjs','/package.json','/.server.pid','/.env'])assert.equal((await fetch(base+path)).status,404);});
test('environment bridge module is served with JavaScript MIME',async()=>{const r=await fetch(base+'/environment.mjs');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/javascript/);assert.match(await r.text(),/connectEnvironment/);});
test('block cross-origin requests',async()=>{const r=await fetch(base+'/api/status',{headers:{origin:'https://untrusted.example'}});assert.equal(r.status,403);});
test('block forged host',async()=>{const http=await import('node:http');const status=await new Promise((resolve,reject)=>{http.get(base,{headers:{host:'untrusted.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);});assert.equal(status,403);});
test('chat requires session token',async()=>{const r=await fetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input())});assert.equal(r.status,403);});
test('dashboard controls require same session token',async()=>{const r=await fetch(base+'/api/dashboard',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'signal',id:'fake'})});assert.equal(r.status,403);});
test('Google snapshots survive page reload in server memory',async()=>{const status=await (await fetch(base+'/api/status')).json(),now=new Date().toISOString(),snapshot={generatedAt:now,account:{id:'first@example.test',displayName:'First'},calendar:{visibleCalendarCount:2,visibleCalendars:['Main','Shared'],events:[{title:'予定',start:now,end:now}]},tasks:[],mail:{unreadCount:0,items:[]},news:{query:'主要',items:[]}};let r=await fetch(base+'/api/dashboard',{method:'POST',headers:{'content-type':'application/json','x-session-token':status.token},body:JSON.stringify({kind:'googleSnapshot',snapshot})});assert.equal(r.status,200);r=await fetch(base+'/api/dashboard',{method:'POST',headers:{'content-type':'application/json','x-session-token':status.token},body:JSON.stringify({kind:'googleSnapshotGet'})});const data=await r.json();assert.equal(data.snapshot.calendar.events[0].title,'予定');assert.equal(data.snapshot.connectedAccounts[0].displayName,'First');});
test('dashboard context is limited before entering model prompt',()=>{assert.throws(()=>validateInput({...input(),dashboard:{tasks:[{text:'x'.repeat(201),done:false}]}}));assert.throws(()=>validateInput({...input(),dashboard:{location:{name:'x',lat:99,lon:0}}}));assert.equal(validateInput({...input(),dashboard:{tasks:[{text:'確認',done:false}]}}).dashboard.tasks.length,1);});
test('calendar connector output is parsed and sanitized',()=>{const output=JSON.stringify({type:'item.completed',item:{type:'mcp_tool_call',tool:'google_calendar.search_events',result:{structured_content:{events:[{id:'1',summary:'会議',start:'2026-09-14T01:00:00Z',end:'2026-09-14T02:00:00Z',location:'会議室',url:'https://calendar.google.com/calendar/event?eid=x'},{summary:'bad',start:'invalid',end:'invalid',url:'javascript:alert(1)'}]}}}});assert.deepEqual(extractCalendarEvents(output),[{id:'1',summary:'会議',start:'2026-09-14T01:00:00.000Z',end:'2026-09-14T02:00:00.000Z',location:'会議室',url:'https://calendar.google.com/calendar/event?eid=x'}]);});
test('assets have matching MIME types',async()=>{for(const [file,type] of [['app.js','text/javascript'],['style.css','text/css'],['favicon.svg','image/svg+xml']]){const r=await fetch(base+'/'+file);assert.equal(r.status,200);assert.ok(r.headers.get('content-type').startsWith(type));}});
