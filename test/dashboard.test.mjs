import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCommand} from '../public/commands.mjs';
import {speechSafeText} from '../public/speech.mjs';
import {readFile} from 'node:fs/promises';
import {coordinates,serviceData,validNatureToken} from '../services.mjs';

test('wake names and display commands keep remaining question',()=>{
  assert.deepEqual(parseCommand('ラファエル、タスクを見せて'),{mode:'raphael',text:'タスクを見せて',tab:'tasks',handled:true});
  assert.equal(parseCommand('シエラ、今日の予定は？').mode,'ciel');
  assert.equal(parseCommand('ジャービス').handled,true);
  assert.equal(parseCommand('ジャービスについて教えて').mode,undefined);
  assert.equal(parseCommand('ラファエルの機能を変えたい').mode,undefined);
  assert.equal(parseCommand('シエル、起動して').handled,true);
  assert.equal(parseCommand('ラファエロ先生、今日の予定は？').mode,'raphael');
});
test('speech omits URLs and local paths while keeping link labels',()=>{
  assert.equal(speechSafeText('資料は [予定表](https://example.com/a) と http://example.com/x を確認。'),'資料は 予定表 と を確認。');
  assert.equal(speechSafeText('場所 C:\\Users\\someone\\private.txt です。'),'場所 です。');
});
test('screen requests are bounded and do not swallow ordinary questions',()=>{
  for(const [text,tab] of [['天気を見せて','weather'],['対話ログを表示して','dialogue'],['OmniHubを開いて','workspace'],['AquaHubを開いて','workspace'],['為替を表示','markets']])assert.equal(parseCommand(text).tab,tab);
  assert.equal(parseCommand('明日の天気を見せて、そのあと相談したい').handled,false);
  assert.equal(parseCommand('電気を消して').handled,false);
  assert.deepEqual(parseCommand('テレビを消して').appliance,{target:'テレビ',action:'off'});
  assert.deepEqual(parseCommand('寝室テレビの電源を切って').appliance,{target:'寝室テレビ',action:'off'});
});
test('weather refuses missing, string, infinite or out of bounds coordinates',()=>{
  for(const d of [{},{lat:'35',lon:139},{lat:Infinity,lon:0},{lat:91,lon:0},{lat:0,lon:-181}])assert.throws(()=>coordinates(d));
  assert.deepEqual(coordinates({lat:35.123456,lon:139.234567}),{lat:35.123,lon:139.235});
});
test('Nature Remo token validation accepts opaque printable tokens only',()=>{
  assert.equal(validNatureToken('a'.repeat(40)),true);
  for(const token of ['', 'short', 'a'.repeat(19), 'a'.repeat(1001), 'a'.repeat(30)+'\n'])assert.equal(validNatureToken(token),false);
});
test('no credentials yields honest connection state and cannot operate a signal',async()=>{
  const previous=process.env.EDEN_PUBLIC_REMO_TOKEN;delete process.env.EDEN_PUBLIC_REMO_TOKEN;
  try{assert.deepEqual(await serviceData('remo'),{connected:false});await assert.rejects(serviceData('signal',{id:'fake'}));assert.equal((await serviceData('connections')).google,false);}finally{if(previous)process.env.EDEN_PUBLIC_REMO_TOKEN=previous;}
});
test('service API does not accept arbitrary upstream URLs',async()=>{
  await assert.rejects(serviceData('http://localhost/private',{}));
  await assert.rejects(serviceData('places',{query:'a'.repeat(81)}));
});
test('markets preserve partial outage and chronological prices, with cache',async()=>{
  const original=globalThis.fetch;let requests=0;
  globalThis.fetch=async url=>{requests++;if(url.includes('frankfurter'))return new Response('',{status:503});return Response.json([[2,0,0,0,20],[1,0,0,0,10]]);};
  try{const d=await serviceData('markets');assert.deepEqual(d.eth.map(x=>x.close),[10,20]);assert.equal(d.fx.length,0);assert.match(d.errors[0],/503/);await serviceData('markets');assert.equal(requests,2);}finally{globalThis.fetch=original;}
});

test('public integrations have no bundled deployment URLs',async()=>{const {connections}=await import('../public/integrations.mjs');assert.ok(Object.values(connections).every(value=>value===''));});
