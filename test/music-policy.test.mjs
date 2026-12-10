import test from 'node:test';
import assert from 'node:assert/strict';
import {timeScene,selectPreferredMusic,fallbackMusic} from '../music-policy.mjs';
test('Japan time selects morning/day/night/sleep at boundaries',()=>{
  for(const [hour,wanted] of [[4,'sleep'],[5,'morning'],[10,'morning'],[11,'day'],[17,'night'],[21,'night'],[22,'sleep']])assert.equal(timeScene(new Date(`2026-12-11T${String(hour).padStart(2,'0')}:00:00+09:00`)),wanted);
});
test('default account home series wins by scene; no match falls to western, never other account',()=>{
  const state={defaultAccount:'owner',sceneMap:{},playlists:[{id:'other',title:'ホーム朝',account:'other'},{id:'morning',title:'21_ホーム朝',account:'owner'},{id:'night',title:'ホーム夜',account:'owner'},{id:'west',title:'洋楽',account:'owner'}]};
  assert.equal(selectPreferredMusic(state,{},new Date('2026-12-11T06:00:00+09:00')).chosen.id,'morning');
  assert.equal(selectPreferredMusic(state,{},new Date('2026-12-11T20:00:00+09:00')).chosen.id,'night');
  assert.equal(selectPreferredMusic(state,{scene:'focus'}).chosen.id,'west');
  assert.equal(selectPreferredMusic(state,{genre:'jazz',query:'ジャズ'}).chosen,null);
  assert.notEqual(fallbackMusic('morning').tracks[0].id,fallbackMusic('night').tracks[0].id);
  assert.ok(fallbackMusic('morning').tracks.length>=3);
});
