import {encodeProjectZip, decodeProjectZip} from '../public/project-zip.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanNovel, novelContext, mergeNovel, validateNovelArchive } from '../public/novel-project.mjs';
import { studioStart, studioJob, purgeSecret } from '../studio.mjs';
const original={kind:'novel',title:'星の港',characters:'black hair, coat',summary:'主人公は鍵を受け取った',chapters:[{heading:'港',text:'夜の港で鍵を受け取った。',image:{url:'/api/studio/file?id=old'}}]};
test('continuity keeps title/cast/order and omits image transport',()=>{
 const c=cleanNovel(original);assert.equal(c.title,'星の港');assert.equal(c.chapters[0].image,undefined);assert.match(novelContext(c),/既存1章/);assert.match(novelContext(c),/鍵を受け取った/);
 const n=mergeNovel(original,{kind:'novel',title:'別題',chapters:[{heading:'朝',text:'朝になった。'}]});assert.equal(n.title,'星の港');assert.equal(n.chapters.length,2);assert.equal(n.chapters[0].image.url,original.chapters[0].image.url);assert.equal(original.chapters.length,1);
});
test('long context explicitly trims beginning but preserves memo and ending',()=>{ const p={...original,chapters:[{text:'あ'.repeat(16000)},{text:'最後の場面'}]}; const c=novelContext(p); assert.match(c,/前半は省略/);assert.match(c,/最後の場面/);assert.match(c,/鍵を受け取った/);assert.ok(c.length<15000); });
test('archive rejects external images and incompatible schemas',()=>{const p={...original,app:'E.D.E.N.',version:1};assert.throws(()=>validateNovelArchive({...p,kind:'manga'}));assert.throws(()=>validateNovelArchive({...p,chapters:[{text:'本文',image:{data:'https://tracker.invalid/x'}}]}));assert.equal(validateNovelArchive({...p,chapters:[{text:'本文'}]}).chapters[0].text,'本文');assert.throws(()=>cleanNovel({chapters:Array(101).fill({text:'x'})}));});
test('real job runner passes separate instruction and prior text to writer, emits only new chapter, secret purges',async()=>{
 const fetchBefore=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,opt)=>{ assert.equal(String(url),'http://127.0.0.1:11434/api/chat');const b=JSON.parse(opt.body);calls.push(b);if(b.stream)return {ok:true,body:(async function*(){const bytes=new TextEncoder().encode(JSON.stringify({message:{content:'朝、鍵には星が刻まれていた。'}})+'\n'+JSON.stringify({done:true})+'\n');for(let i=0;i<bytes.length;i+=2)yield bytes.slice(i,i+2);})()};return {ok:true,json:async()=>({message:{content:b.format==='json'?JSON.stringify({title:'新題',characters:'coat',chapters:[{heading:'朝',outline:'鍵を調べる',scene:''}]}):'朝、鍵には星が刻まれていた。'}})};};
 try { const {job}=studioStart({type:'novel',idea:'続き',previous:original,instructions:'静かな会話にする',chapters:1,illustrate:false,secret:true,writer:'studio',model:'fixture'}, {environment:{},offline:true});
 for(let i=0;i<100&&['queued','running'].includes(studioJob(job.id).status);i++)await new Promise(r=>setTimeout(r,10));
 const done=studioJob(job.id);assert.equal(done.status,'done',done.error);assert.equal(done.result.chapterOffset,1);assert.equal(done.result.title,'星の港');assert.equal(done.result.chapters.length,1);assert.equal(done.result.saved,undefined);assert.equal(done.partial.chapters[0].text,done.result.chapters[0].text);assert.equal(calls[1].stream,true);assert.match(calls[0].messages[1].content,/静かな会話/);assert.match(calls[0].messages[1].content,/鍵を受け取った/);assert.match(calls[1].messages[0].content,/第2章/);await purgeSecret();assert.throws(()=>studioJob(job.id));
 }finally{globalThis.fetch=fetchBefore;}
});

test('novel ZIP roundtrip keeps exact text and embedded image, corrupt ZIP rejected',()=>{const p={app:'E.D.E.N.',version:1,kind:'novel',title:'灯台',chapters:[{heading:'朝',text:'改行\nを保つ。',image:{data:'data:image/png;base64,iVBORw0KGgo='}}]};const zip=encodeProjectZip(p);const restored=validateNovelArchive(decodeProjectZip(zip));assert.equal(restored.chapters[0].text,p.chapters[0].text);assert.equal(restored.chapters[0].image.url,p.chapters[0].image.data);zip[50]^=1;assert.throws(()=>decodeProjectZip(zip));});
