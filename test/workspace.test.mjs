import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createPreview} from '../preview-server.mjs';
import {entry, dotUrl, executionPlan} from '../public/workspace-contract.mjs';

test('routing prefers Codex for heavy work, Claude only explicitly; all stub, no paid fallback',()=>{
  for(const [input,provider] of [[{kind:'conversation'},'ollama'],[{kind:'heavy'},'codex'],[{kind:'heavy',provider:'claude'},'claude']]){
    const plan=executionPlan(input);assert.equal(plan.provider,provider);assert.equal(plan.transport,'stub');assert.equal(plan.ready,false);assert.equal(plan.automaticFallback,false);assert.equal(plan.meteredApi,false);
  }
  for(const input of [{kind:'heavy',provider:'paid-api'},{kind:'heavy',provider:'ollama'},{kind:'bad'}])assert.throws(()=>executionPlan(input));
});
test('dot rejects noncanonical destinations and credentials; starts empty',()=>{
  assert.equal(dotUrl(''),'');assert.equal(dotUrl('https://chatgpt.com/c/abc-123'),'https://chatgpt.com/c/abc-123');
  for(const value of ['javascript:alert(1)','https://chatgpt.com.evil/c/a','https://evil.test/c/a','http://chatgpt.com/c/a',['https://user','chatgpt.com/c/a'].join('@'),'https://chatgpt.com/c/a?token=secret','https://chatgpt.com/c/a#x','https://chatgpt.com/','https://chatgpt.com:8080/c/a'])assert.throws(()=>dotUrl(value));
});
test('shared entry contract rejects unknown fields and limits input',()=>{
  assert.deepEqual(entry({kind:'task',text:' next ',secret:'discard'}),{kind:'task',text:'next'});
  for(const input of [{kind:'task',text:''},{kind:'fake',text:'x'},{kind:'task',text:'x'.repeat(2001)}])assert.throws(()=>entry(input));
});
test('HTTP preview integrates shared context, bounded history, conflict protection and clear',async()=>{
  const server=createPreview();server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`;
  try{
    const response=await fetch(base);assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy'),/frame-src 'none'/);
    const session=await(await fetch(base+'/api/workspace/session')).json();
    const call=(path,body,headers={})=>fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-session-token':session.token,...headers},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal((await fetch(base+'/api/workspace')).status,403);
    assert.equal((await fetch(base,{headers:{origin:'https://evil.test'}})).status,403);
    assert.equal((await fetch(base,{headers:{'sec-fetch-site':'cross-site','sec-fetch-dest':'document'}})).status,200);
    assert.equal((await fetch(base+'/api/workspace/session',{headers:{'sec-fetch-site':'cross-site','sec-fetch-dest':'document'}})).status,403);
    assert.equal((await call('/api/workspace',{action:'add',revision:0,entry:{kind:'purpose',text:'synthetic goal'}})).status,200);
    assert.equal((await call('/api/workspace',{action:'clear',revision:0})).status,409);
    const chat=await(await call('/api/workspace/chat',{kind:'heavy',text:'synthetic request'})).json();
    assert.equal(chat.plan.provider,'codex');assert.equal(chat.context.entries[0].text,'synthetic goal');assert.match(chat.state.messages[1].text,/STUB/);
    assert.equal((await call('/api/workspace/chat',{kind:'heavy',provider:'api',text:'x'})).status,400);
    assert.equal((await call('/api/workspace/chat',{kind:'conversation',text:'x'.repeat(6001)})).status,400);
    let state=await(await call('/api/workspace')).json();
    state=await(await call('/api/workspace',{action:'dot',url:'https://chatgpt.com/c/synthetic-not-opened',revision:state.revision})).json();
    assert.equal(state.dotUrl,'https://chatgpt.com/c/synthetic-not-opened');
    for(let i=state.entries.length;i<128;i++)state=await(await call('/api/workspace',{action:'add',revision:state.revision,entry:{kind:'task',text:`synthetic ${i}`}})).json();
    assert.equal((await call('/api/workspace',{action:'add',revision:state.revision,entry:{kind:'task',text:'overflow'}})).status,400);
    for(let i=0;i<66;i++)await call('/api/workspace/chat',{kind:'conversation',text:'synthetic'});
    state=await(await call('/api/workspace')).json();assert.equal(state.messages.length,128);
    state=await(await call('/api/workspace',{action:'clear',revision:state.revision})).json();assert.equal(state.entries.length,0);assert.equal(state.messages.length,0);assert.equal(state.dotUrl,'');
    for(const path of ['/server.mjs','/package.json','/app.js','/.env','/api/status'])assert.ok([403,404].includes((await fetch(base+path)).status));
    assert.equal((await call('/api/workspace/chat',{kind:'conversation',text:'x'.repeat(21000)})).status,413);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test('workspace UI uses text nodes, distinct API namespace and safe external link',async()=>{
  const html=await readFile(new URL('../public/workspace.html',import.meta.url),'utf8'),js=await readFile(new URL('../public/workspace.mjs',import.meta.url),'utf8');
  assert.match(html,/rel="noopener noreferrer"/);assert.match(html,/id="dot-open"[^>]*hidden/);assert.match(html,/name="viewport"/);assert.doesNotMatch(js,/innerHTML|iframe|localStorage|sessionStorage/);assert.match(js,/\/api\/workspace\/chat/);
});
