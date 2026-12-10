import test from 'node:test';
import assert from 'node:assert/strict';
import { composerKeydown } from '../public/composer.mjs';
import { parseMusicCommand,choosePlaylist,automaticPlaylist,matchSavedPlaylist,discoveryQuery } from '../public/music-command.mjs';
import { removePlaybackEcho } from '../public/echo-filter.mjs';
test('Enter submits; Ctrl+Enter replaces selected text with newline; IME Enter never submits',()=>{
  let sent=0,prevented=0,inputEvents=0;
  const input={value:'abc',selectionStart:1,selectionEnd:2,maxLength:6000,setRangeText(s,start,end){this.value=this.value.slice(0,start)+s+this.value.slice(end);},dispatchEvent(){inputEvents++;}};
  const key={key:'Enter',preventDefault(){prevented++;}};
  composerKeydown(key,input,()=>sent++);assert.equal(sent,1);
  composerKeydown({...key,ctrlKey:true},input,()=>sent++);assert.equal(input.value,'a\nc');assert.equal(sent,1);assert.equal(inputEvents,1);
  composerKeydown({...key,isComposing:true},input,()=>sent++);composerKeydown({...key,keyCode:229},input,()=>sent++);assert.equal(sent,1);assert.equal(prevented,2);
});
test('music intents and saved playlist priority',()=>{
  const lists=[{id:'a',title:'朝のピアノ'},{id:'b',title:'集中 lo-fi'},{id:'c',title:'お気に入り'}];
  assert.equal(parseMusicCommand('集中できる音楽をかけて').scene,'focus');
  assert.equal(parseMusicCommand('プレイリスト「お気に入り」を流して').query,'お気に入り');
  assert.equal(parseMusicCommand('音楽止めて').action,'pause');
  assert.equal(parseMusicCommand('音楽の歴史を教えて'),null);
  assert.equal(choosePlaylist(lists,{scene:'focus'}).playlist.id,'b');
  assert.equal(choosePlaylist(lists,{scene:'focus'},{focus:'c'}).playlist.id,'c');
  assert.equal(choosePlaylist(lists,{query:'朝のピアノ',scene:'focus'},{focus:'c'}).playlist.id,'a');
  assert.equal(choosePlaylist(lists,{query:'知らないリスト'}).playlist,undefined);
  assert.equal(automaticPlaylist(lists,parseMusicCommand('音楽を流して'),{},'c').playlist.id,'c');
  assert.equal(automaticPlaylist(lists,parseMusicCommand('音楽かけて')).playlist.id,'a');
  assert.equal(automaticPlaylist(lists,{scene:'focus'},{focus:'b'},'c').playlist.id,'b');
  assert.equal(parseMusicCommand('音楽 止めて').action,'pause');
});
test('playback exact and mildly misrecognized echoes are rejected, distinct interruptions remain',()=>{
  const spoken='マスター、今日の予定を確認します。午後から会議があります。';
  assert.equal(removePlaybackEcho('今日の予定を確認します',spoken),'');
  assert.equal(removePlaybackEcho('今日の予定を確認しまし',spoken),'');
  assert.equal(removePlaybackEcho('ますたー',spoken),'');
  assert.equal(removePlaybackEcho('ラファエルに切り替えて',spoken),'ラファエルに切り替えて');
  assert.equal(removePlaybackEcho('ちょっと待って',spoken),'ちょっと待って');
  assert.equal(removePlaybackEcho('今日の予定を確認します次の曲にして',spoken),'次の曲にして');
});
test('genre requests select a related saved list, unmatched genres go to public discovery',()=>{
  const lists=[{id:'w',title:'洋楽_Jam'},{id:'f',title:'10_作業用'}];
  const western=parseMusicCommand('洋楽をかけて');assert.equal(western.genre,'western');assert.equal(matchSavedPlaylist(lists,western).id,'w');
  const jazz=parseMusicCommand('夜のジャズを流して');assert.equal(jazz.genre,'jazz');assert.equal(matchSavedPlaylist(lists,jazz),null);assert.match(discoveryQuery(jazz),/jazz/);
  assert.equal(matchSavedPlaylist(lists,parseMusicCommand('作業用の音楽かけて')).id,'f');
  assert.equal(matchSavedPlaylist(lists,parseMusicCommand('音楽を流して'),{},'w').id,'w');
  assert.equal(parseMusicCommand('音楽の音量を30にして').volume,30);
  assert.equal(parseMusicCommand('前の曲にして').action,'previous');
});
