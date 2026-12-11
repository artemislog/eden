import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCompanions} from '../ciel-companions.mjs';
import {mainIds,personaMeta,agentIds} from '../public/persona-meta.mjs';

test('the three front AIs remain intact; subordinate defaults are generic',()=>{
 assert.deepEqual(mainIds,['jarvis','raphael','ciel']);
 assert.deepEqual(mainIds.map(id=>personaMeta[id].jp),['ジャービス','ラファエル','シエル']);
 assert.deepEqual(agentIds.map(id=>personaMeta[id].jp),['プランナー','パートナー','ライター','チューター']);
});

test('legacy room data preserves IDs, documents and history and migrates to Ciel without loss',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'eden-public-subagents-'));
 try{
  const old={personas:[{id:'custom',name:'自分の相棒',role:'相談',traits:'穏やか',model:'test'}],documents:{custom:[{id:'doc',name:'予定',content:'青い森へ行く'}]},histories:{custom:[{role:'user',content:'前の会話'}]}};
  await writeFile(join(dir,'companions.json'),JSON.stringify(old));
  let sent;const api=createCompanions({directory:dir,fetcher:async(url,opts)=>{sent=JSON.parse(opts.body);return {ok:true,json:async()=>({message:{content:'資料を読みました'}})};}});
  const migrated=await api.operation({action:'state'});assert.equal(migrated.personas[0].supervisor,'ciel');assert.deepEqual(migrated.documents,old.documents);assert.deepEqual(migrated.histories,old.histories);
  await api.operation({action:'save',id:'custom',name:'自分の相棒',role:'相談',traits:'穏やか',model:'test',supervisor:'jarvis'});
  await api.operation({action:'chat',id:'custom',message:'青い森の予定は？'});
  assert.match(sent.messages[0].content,/ジャービス配下/);assert.match(sent.messages[0].content,/青い森/);assert.equal(sent.messages[1].content,'前の会話');
  await assert.rejects(api.operation({action:'save',id:'custom',name:'x',role:'',traits:'',model:'test',supervisor:'business'}));
  const end=await api.operation({action:'state'});assert.equal(end.schemaVersion,2);assert.equal(end.personas.find(p=>p.id==='custom').supervisor,'jarvis');assert.equal(end.histories.custom.length,3);
  await api.operation({action:'delete',id:'shion'});assert.ok(!(await api.operation({action:'state'})).personas.some(p=>p.id==='shion'),'deleted default is not resurrected');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('main page hosts subordinate editor without a replacement-page navigation or global stylesheet overrides',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/id="voice-visualizer"/);assert.match(html,/id="companions-dialog"/);assert.match(html,/id="companions-button"/);assert.doesNotMatch(html,/<body[^>]*><nav/);
 for(const bad of ['secre利用者p','ne利用者p'])assert.ok(!html.includes(bad));
 const css=await readFile(new URL('../public/style.css',import.meta.url),'utf8');assert.match(css,/:first-child/);assert.match(css,/:nth-last-child/);assert.doesNotMatch(css,/利用者/);
 const companionCss=await readFile(new URL('../public/companions.css',import.meta.url),'utf8');assert.doesNotMatch(companionCss,/(?:^|\})\s*(?:body|html|:root|header|main|button|input|textarea|h1)\s*[{,]/);
});
