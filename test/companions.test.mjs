import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCompanions, retrieve } from '../ciel-companions.mjs';
test('persona retrieval and history never cross rooms; only fixed localhost model receives data',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'eden-companions-'));const sent=[];
 const app=createCompanions({directory:dir,fetcher:async(url,opts)=>{sent.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>({message:{content:'確認しました'}})};}});
 try{
  for(const id of ['muse','leaf'])await app.operation({action:'save',id,name:id,role:'会話',traits:id,model:'test-model'});
  await app.operation({action:'document',id:'muse',name:'創作資料',content:'青い森には空飛ぶ猫が住む。'});
  await app.operation({action:'document',id:'leaf',name:'別室',content:'青い森の別室専用機密マーカー。'});
  await app.operation({action:'chat',id:'leaf',message:'別室の履歴マーカー'});
  const out=await app.operation({action:'chat',id:'muse',message:'青い森の猫を教えて'});
  const call=sent.at(-1);assert.equal(call.url,'http://127.0.0.1:11434/api/chat');assert.match(call.body.messages[0].content,/空飛ぶ猫/);assert.doesNotMatch(JSON.stringify(call.body),/別室専用機密|別室の履歴/);assert.equal(out.sources[0].document,'創作資料');
  const saved=await app.operation({action:'state'});assert.equal(saved.histories.muse.length,2);assert.equal(saved.histories.leaf.length,2);
  await app.operation({action:'clearHistory',id:'muse'});assert.equal((await app.operation({action:'state'})).histories.leaf.length,2);
  await assert.rejects(app.operation({action:'document',id:'../../private',name:'x',content:'x'}));
  await app.operation({action:'delete',id:'muse'});const end=await app.operation({action:'state'});assert.equal(end.documents.muse,undefined);assert.equal(end.histories.muse,undefined);assert.equal(end.documents.leaf.length,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('unrelated documents are omitted, results are bounded',()=>{
 assert.deepEqual(retrieve([{name:'x',content:'海と空'}],'quantum'),[]);
 assert.ok(retrieve([{name:'x',content:'猫の暮らし'.repeat(1000)}],'猫の暮らし').length<=4);
});
test('failure does not store fake replies and two simultaneous conversations in same room are rejected',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'eden-companions-'));let release,entered;const ready=new Promise(r=>entered=r);
 const app=createCompanions({directory:dir,fetcher:async()=>{entered();await new Promise(r=>release=r);return {ok:false};}});
 try{await app.operation({action:'save',id:'leaf',name:'Leaf',role:'',traits:'',model:'test'});const first=app.operation({action:'chat',id:'leaf',message:'こんにちは'});await ready;await assert.rejects(app.operation({action:'chat',id:'leaf',message:'同時送信'}));release();await assert.rejects(first);assert.equal((await app.operation({action:'state'})).histories.leaf,undefined);}finally{await rm(dir,{recursive:true,force:true});}
});
