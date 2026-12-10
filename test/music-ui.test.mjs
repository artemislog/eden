import test from 'node:test';
import assert from 'node:assert/strict';
import {initMusic} from '../public/music-ui.mjs';
test('embedded player starts saved queue only after selection, reports actual PLAYING, and cancels pending selection',async()=>{
  const elements=new Map();
  class Element {
    constructor(){this.children=[];this.classList={toggle(){},contains(){return false;}};}
    append(...nodes){this.children.push(...nodes);} prepend(...nodes){this.children.unshift(...nodes);} add(node){this.append(node);}
    setAttribute(){} addEventListener(){} replaceChildren(){this.children=[];} querySelector(s){return find(s);}
  }
  function find(s){if(!elements.has(s))elements.set(s,new Element());return elements.get(s);}
  const document={createElement:()=>new Element(),body:new Element(),head:new Element(),querySelector:find};
  const window={MutationObserver:class{observe(){}},addEventListener(){}};
  let events,loaded,paused=0;
  const player={setVolume(){},loadPlaylist(ids){loaded=ids;queueMicrotask(()=>events.onStateChange({data:1}));},pauseVideo(){paused++;},getVideoData(){return {title:'Actual title'};},getPlayerState(){return 1;}};
  window.YT={Player:class{constructor(id,options){events=options.events;queueMicrotask(()=>events.onReady({target:player}));}}};
  const original={};for(const key of ['window','document','Option','location','localStorage','MutationObserver','setInterval'])original[key]=globalThis[key];
  Object.assign(globalThis,{window,document,Option:class{constructor(title,value){const o=document.createElement('option');o.textContent=title;o.value=value;return o;}},location:{origin:'http://127.0.0.1:4328'},localStorage:{getItem:()=>null,setItem(){}},MutationObserver:window.MutationObserver,setInterval:()=>0});
  try{
    let pending=false;
    const api=async(kind,body,options)=>{if(body.action==='played')return {};if(pending)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('cancel','AbortError'))));return {selection:{id:'PLtest',title:'Saved Western',source:'saved',tracks:[{id:'video1',title:'One'}]}};};
    const music=initMusic(api,()=>{});const result=await music.run({action:'play',genre:'western'});assert.deepEqual(loaded,['video1']);assert.match(result.message,/再生しています/);assert.equal(document.querySelector('[data-title]').textContent,'Actual title');
    assert.equal(music.isPlaying(),true);
    const panel=document.body.children[0];
    await music.run({action:'pause'});assert.equal(panel.hidden,false,'manual pause keeps the player open');
    await music.run({action:'pause',closeOnPause:true});assert.equal(panel.hidden,true,'conversation stop closes the player');
    events.onStateChange({data:1});
    player.getPlayerState=()=>3;assert.equal(music.isPlaying(),false);
    player.getPlayerState=()=>1;events.onAutoplayBlocked();assert.equal(music.isPlaying(),false);
    events.onStateChange({data:1});assert.equal(music.isPlaying(),true);
    await events.onError({data:153});assert.equal(music.isPlaying(),false);
    pending=true;const waiting=music.run({action:'play',genre:'jazz'});music.cancel();await assert.rejects(waiting,{name:'AbortError'});assert.ok(paused>=1);assert.equal(music.isPlaying(),false);
  }finally{for(const [key,value] of Object.entries(original)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
});
