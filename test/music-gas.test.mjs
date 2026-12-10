import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../integrations/eden-music/Code.js',import.meta.url),'utf8');
function harness(){
  let calls=0;const props=new Map(),cache=new Map();
  const c=vm.createContext({MUSIC_BRIDGE_SECRET:'test-only',console,Date,
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({text,setMimeType(){return this;}})},
    CacheService:{getScriptCache:()=>({get:key=>cache.get(key),put:(key,value)=>cache.set(key,value)})},
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key),setProperty:(key,value)=>props.set(key,value)})},
    Utilities:{formatDate:()=> '2026-12-10',DigestAlgorithm:{SHA_256:'sha'},computeDigest:(_,s)=>s,base64EncodeWebSafe:s=>Buffer.from(s).toString('base64url')},
    YouTube:{Search:{list:()=>{calls++;return {items:[{id:{playlistId:'PLpopular'},snippet:{title:'Jazz popular'}},{id:{playlistId:'PLsmall'},snippet:{title:'Jazz small'}}]};}},
      PlaylistItems:{list:(_,opts)=>({items:[{contentDetails:{videoId:opts.playlistId==='PLpopular'?'popular':'small'}}]})},
      Videos:{list:(_,opts)=>({items:opts.id.split(',').map(id=>({id,snippet:{title:id,channelTitle:'music',thumbnails:{}},statistics:{viewCount:id==='popular'?'1000000':'100',likeCount:id==='popular'?'10000':'1'},status:{embeddable:true,privacyStatus:'public'},contentDetails:{duration:'PT4M'}}))})},
      Playlists:{list:()=>{calls++;return {items:[]};}}
    }});vm.runInContext(source,c);return {c,calls:()=>calls};
}
test('GAS data needs secret; repeated discovery uses cache and ranks actual public statistics',()=>{
  const h=harness();assert.match(h.c.doPost({postData:{contents:'{"action":"library"}'}}).text,/認証/);assert.equal(h.calls(),0);
  const query={token:'test-only',action:'discover',query:'jazz'};
  const first=JSON.parse(h.c.doPost({postData:{contents:JSON.stringify(query)}}).text);assert.equal(first.selection.id,'PLpopular');assert.equal(first.selection.tracks[0].views,1000000);
  h.c.doPost({postData:{contents:JSON.stringify(query)}});assert.equal(h.calls(),1);
  assert.throws(()=>h.c.musicRequest_({action:'playlist',id:'../../outside'}));
});
test('unembeddable and JP-blocked videos never enter playback queue',()=>{
  const h=harness();h.c.YouTube.Videos.list=()=>({items:[{id:'a',status:{embeddable:false},contentDetails:{}},{id:'b',status:{embeddable:true},contentDetails:{regionRestriction:{blocked:['JP']}}}]});assert.equal(h.c.videos_(['a','b']).length,0);
});
