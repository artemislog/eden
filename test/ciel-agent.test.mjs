import test from 'node:test';
import assert from 'node:assert/strict';
import {isDevRequest, devJobStatus} from '../devjob.mjs';
import {recall} from '../memory.mjs';

test('only maintenance requests start Ciel\'s agent',()=>{
  for(const text of ['音声が遅いバグを直して','E.D.E.N.をアップデートして','デバッグして','エアコンが効かない不具合を修正して','シエルに天気の機能を追加して','Claude Codeで自分を直して'])assert.equal(isDevRequest(text),true,text);
  for(const text of ['今日の予定は？','少し相談したい','バグについて教えて','アップデートとは何？','ニュースを見せて'])assert.equal(isDevRequest(text),false,text);
});
test('no job is running at start and recall is bounded',async()=>{
  assert.deepEqual(devJobStatus(),{job:null});
  assert.ok((await recall('バグを直して',300)).length<=301);
});
