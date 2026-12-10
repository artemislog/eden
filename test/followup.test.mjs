import test from 'node:test';
import assert from 'node:assert/strict';
import {followUpCommand} from '../public/commands.mjs';

test('a short yes runs the appliance action the AI just offered',()=>{
  assert.deepEqual(followUpCommand('お願い','「エアコンを冷房25度にして」のように言っていただければ、操作できます。まずは寝室のエアコンをつけましょうか？').aircon,{target:'エアコン',power:'on',mode:'cool',temp:'25'});
  assert.deepEqual(followUpCommand('はい','エアコンを冷房運転に切り替えて温度を下げておきましょうか？').aircon,{target:'エアコン',power:'on',mode:'cool'});
  assert.deepEqual(followUpCommand('うん、お願い','寝室のエアコンをつけましょうか？').aircon,{target:'寝室エアコン',power:'on'});
  // No appliance named in the offer → do nothing rather than guess.
  assert.equal(followUpCommand('お願いします','申し訳ありません、直ちに消しておきましょうか。'),undefined);
  assert.deepEqual(followUpCommand('はい','テレビを消しましょうか？').appliance,{target:'テレビ',action:'off'});
});
test('no offer or a non-yes answer does nothing',()=>{
  assert.equal(followUpCommand('はい','今日は晴れです。'),undefined);
  assert.equal(followUpCommand('いや、いいよ','エアコンをつけましょうか？'),undefined);
  assert.equal(followUpCommand('お願い','エアコンの電気代は設定温度で変わります。'),undefined);
});
