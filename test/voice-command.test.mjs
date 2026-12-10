import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVoiceChange } from '../public/commands.mjs';

test('voice change requests are parsed with target and amount',()=>{
  assert.deepEqual(parseVoiceChange('シエルの声を少し低くして','jarvis'),{mode:'ciel',pitch:-0.02});
  assert.deepEqual(parseVoiceChange('もっとゆっくり話して','raphael'),{mode:'raphael',speed:-0.16});
  assert.deepEqual(parseVoiceChange('ジャービスの声を高くして速くして','ciel'),{mode:'jarvis',pitch:0.04,speed:0.1});
  assert.deepEqual(parseVoiceChange('声を男性の声にして','ciel'),{mode:'ciel',base:'jm_kumo'});
  assert.deepEqual(parseVoiceChange('ラファエルの声を元に戻して','ciel'),{mode:'raphael',reset:true});
});
test('questions and unrelated requests stay with the AI',()=>{
  for(const t of['声を低くできる？','シエルの声って変えられるの？','エアコンを低くして','ゆっくりでいいよ','テレビの音を小さくして'])assert.equal(parseVoiceChange(t,'ciel'),undefined,t);
});
