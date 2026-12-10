import { test } from 'node:test';
import assert from 'node:assert/strict';
import {studioStart,studioJob,studioCancel,purgeSecret} from '../studio.mjs';
const prior={kind:'novel',title:'Existing',chapters:[{heading:'Original',text:'DO NOT CHANGE'}]};
for(const mode of ['disconnect','cancel']) test(`stream ${mode} keeps partial and original`,async()=>{
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,opt)=>{const b=JSON.parse(opt.body);if(!b.stream)return {ok:true,json:async()=>({message:{content:JSON.stringify({title:'Draft',chapters:[{heading:'Next',outline:'Continuation',scene:''}]})}})};
 return {ok:true,body:(async function*(){yield new TextEncoder().encode(JSON.stringify({message:{content:'Partial text'}})+'\n');if(mode==='cancel')await new Promise((resolve,reject)=>{opt.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});});})()};};
 try{const {job}=studioStart({type:'novel',idea:'Continue',previous:prior,model:'fixture',writer:'studio',illustrate:false,chapters:1,secret:true},{environment:{},offline:true});
 for(let i=0;i<100&&!studioJob(job.id).partial;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(studioJob(job.id).partial.chapters[0].text,'Partial text');if(mode==='cancel')studioCancel(job.id);
 for(let i=0;i<100&&['queued','running'].includes(studioJob(job.id).status);i++)await new Promise(r=>setTimeout(r,5));
 const result=studioJob(job.id);assert.ok(['cancelled','failed'].includes(result.status));assert.equal(result.partial.chapters[0].text,'Partial text');assert.equal(prior.chapters[0].text,'DO NOT CHANGE');assert.equal(prior.chapters.length,1);await purgeSecret();
 }finally{globalThis.fetch=originalFetch;}
});
