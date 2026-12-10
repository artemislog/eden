import test from 'node:test';
import assert from 'node:assert/strict';
import {readJsonLines} from '../public/ndjson.mjs';
import {selectLocalModel,validateInput} from '../server.mjs';
import {resolveRoute} from '../public/routing.mjs';
test('decode Japanese across byte boundaries and final line without newline',async()=>{
  const bytes=new TextEncoder().encode('{"text":"こんにちは"}\n{"done":true}');
  const stream=new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}});
  const rows=[];for await(const r of readJsonLines(stream))rows.push(r);
  assert.deepEqual(rows,[{text:'こんにちは'},{done:true}]);
});
test('reject malformed stream rather than treating partial output as complete',async()=>{
  const stream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{broken}\n'));c.close();}});
  await assert.rejects(async()=>{for await(const r of readJsonLines(stream)){}},SyntaxError);
});
test('model selection only accepts installed names',()=>{
  assert.equal(selectLocalModel(['qwen3.5:9b','gemma3:12b','gemma3:4b']),'qwen3.5:9b');
  assert.equal(selectLocalModel(['gemma3:12b','gemma3:4b']),'gemma3:4b');
  assert.equal(selectLocalModel(['gemma4:12b','gemma3:12b'],undefined,'raphael'),'gemma4:12b');
  assert.equal(selectLocalModel(['gemma4:31b','gemma4:26b','qwen3.5:27b'],undefined,'ciel'),'gemma4:26b');
  assert.equal(selectLocalModel(['gemma4:31b','qwen3.5:27b'],undefined,'ciel'),'gemma4:31b');
  assert.equal(selectLocalModel(['gemma3:27b','gemma3:12b','gemma3:4b'],undefined,'raphael'),'gemma3:12b');
  assert.equal(selectLocalModel(['gemma3:12b','gemma3:4b'],undefined,'ciel'),'gemma3:12b');
  assert.equal(selectLocalModel(['gemma3:12b','gemma3:4b'],undefined,'raphael'),'gemma3:12b');
  assert.equal(selectLocalModel(['gemma3:4b'],undefined,'ciel'),'gemma3:4b');
  assert.equal(selectLocalModel(['gemma3:12b'],'gemma3:12b','jarvis'),'gemma3:12b');
  assert.throws(()=>selectLocalModel(['gemma3:4b'],'paid-cloud'));
  assert.throws(()=>validateInput({mode:'jarvis',engine:'local',model:{name:'bad'},messages:[{role:'user',content:'hello'}]}));
});
test('default routing keeps Jarvis free and smart-routes advanced modes',()=>{
  assert.deepEqual(resolveRoute('jarvis'),{engine:'local',model:'',fallbackLocal:false});
  assert.deepEqual(resolveRoute('raphael'),{engine:'smart',model:'',fallbackLocal:true});
  assert.deepEqual(resolveRoute('ciel'),{engine:'smart',model:'',fallbackLocal:true});
  assert.deepEqual(resolveRoute('ciel','local','gemma3:12b'),{engine:'local',model:'gemma3:12b',fallbackLocal:false});
});
