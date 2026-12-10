import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCommand,parseAircon} from '../public/commands.mjs';
import {airconRequest} from '../services.mjs';

test('aircon phrases become explicit commands, questions stay with the AI',()=>{
  assert.deepEqual(parseCommand('エアコンをつけて').aircon,{target:'エアコン',power:'on'});
  assert.deepEqual(parseCommand('エアコン消して').aircon,{target:'エアコン',power:'off'});
  assert.deepEqual(parseCommand('寝室のエアコンを冷房26度にして').aircon,{target:'寝室エアコン',power:'on',mode:'cool',temp:'26'});
  assert.deepEqual(parseCommand('暖房をつけて').aircon,{target:'エアコン',power:'on',mode:'warm'});
  assert.deepEqual(parseCommand('ジャービス、除湿にして').aircon,{target:'エアコン',power:'on',mode:'dry'});
  assert.deepEqual(parseAircon('エアコンの温度を2度下げて'),{target:'エアコン',power:'on',tempDelta:-2});
  assert.deepEqual(parseAircon('温度を上げて'),{target:'エアコン',power:'on',tempDelta:1});
  assert.deepEqual(parseAircon('エアコンを２５度にして'),{target:'エアコン',power:'on',temp:'25'});
  assert.deepEqual(parseAircon('エアコンを26度に上げて'),{target:'エアコン',power:'on',temp:'26'});
  assert.deepEqual(parseAircon('和室のクーラーを止めて'),{target:'和室エアコン',power:'off'});
  for(const text of ['エアコンの電気代を教えて','エアコンの掃除をして','今日の温度は？','テレビを消して'])assert.equal(parseCommand(text).aircon,undefined,text);
  assert.deepEqual(parseCommand('テレビを消して').appliance,{target:'テレビ',action:'off'});
});

const model={modes:{cool:{temps:['18','25','26','30'],volumes:[]},warm:{temps:['16','30'],volumes:[]},auto:{temps:['-2','-1','0','1','2'],volumes:[]}},settings:{power:'off',mode:'cool',temp:'25'}};
test('aircon requests clamp to the registered range',()=>{
  assert.equal(airconRequest(model,{power:'off'}).form.toString(),'button=power-off');
  assert.equal(airconRequest(model,{power:'on'}).form.toString(),'button=');
  const cool=airconRequest(model,{power:'on',mode:'cool',temp:'26'});
  assert.equal(cool.form.toString(),'button=&operation_mode=cool&temperature=26');assert.match(cool.summary,/冷房 26度/);
  assert.equal(airconRequest(model,{power:'on',tempDelta:1}).form.get('temperature'),'26');
  assert.equal(airconRequest(model,{power:'on',mode:'cool',temp:'35'}).form.get('temperature'),'30');
  assert.throws(()=>airconRequest(model,{power:'on',mode:'dry'}),/除湿/);
  assert.throws(()=>airconRequest(model,{power:'on',mode:'auto',temp:'25'}),/温度を指定できません/);
  assert.throws(()=>airconRequest(model,{power:'toggle'}));
});
