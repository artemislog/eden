// E.D.E.N.専用のYouTube Musicブラウザ。通常プロファイルや認証Cookieは読まない。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { automaticPlaylist, musicScenes } from './public/music-command.mjs';
const root=join(process.env.LOCALAPPDATA||homedir(),'EDEN-Public');
const profile=join(root,'music-browser-profile'), configFile=join(root,'music.json');
const base='https://music.youtube.com';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket, sequence=0, target, launching, state={playlists:[],sceneMap:{},syncedAt:null}, loaded=false;
const pending=new Map();
async function load(){if(loaded)return;try{const data=JSON.parse(await readFile(configFile,'utf8'));state={...state,...data};}catch{}loaded=true;}
async function save(){await mkdir(root,{recursive:true});await writeFile(configFile,JSON.stringify(state,null,2),'utf8');}
function rpc(method,params={}) {
  return new Promise((resolve,reject)=>{
    if(socket?.readyState!==1)return reject(Error('YouTube Musicに接続してください。'));
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('YouTube Musicの応答がありません。画面を確認してください。'));},15000);
    pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
  });
}
async function attach() {
  const [port]=String(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n');
  if(!/^\d+$/.test(port))throw Error('接続準備中');
  const pages=await (await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(1500)})).json();
  const page=pages.find(p=>p.type==='page'&&(p.url.startsWith(base+'/')||p.url.startsWith('https://accounts.google.com/')));
  if(!page)throw Error('YouTube Musicの画面がありません。専用ウィンドウを閉じて接続し直してください。');
  target=page.id;
  const ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{ws.close();reject(Error('接続できませんでした。'));},5000);ws.onopen=()=>{clearTimeout(timer);resolve();};ws.onerror=()=>{clearTimeout(timer);reject(Error('接続できませんでした。'));};});
  socket=ws;
  ws.onmessage=event=>{const d=JSON.parse(event.data),p=pending.get(d.id);if(!p)return;pending.delete(d.id);clearTimeout(p.timer);d.error?p.reject(Error(d.error.message)):p.resolve(d.result);};
  ws.onclose=()=>{if(socket===ws)socket=null;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('YouTube Musicの画面が閉じられました。'));}pending.clear();};
}
async function connect() {
  if(socket?.readyState===1)return;
  if(launching)return launching;
  launching=(async()=>{
    try{await attach();return;}catch{}
    const chrome=[join(process.env.PROGRAMFILES||'C:/Program Files','Google/Chrome/Application/chrome.exe'),join(process.env['PROGRAMFILES(X86)']||'C:/Program Files (x86)','Google/Chrome/Application/chrome.exe'),join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')].find(existsSync);
    if(!chrome)throw Error('Google Chromeが見つかりません。');
    await mkdir(profile,{recursive:true});
    const child=spawn(chrome,[`--user-data-dir=${profile}`,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check','--new-window',base+'/library/playlists'],{stdio:'ignore',detached:true,windowsHide:true});child.on('error',()=>{});child.unref();
    for(let i=0;i<30;i++){await pause(400);try{await attach();return;}catch{}}
    throw Error('YouTube Musicの起動を確認できません。専用画面を確認してください。');
  })().finally(()=>{launching=null;});return launching;
}
async function evaluate(fn,arg=null) {
  // OAuth画面にはコードを実行しない。値・任意コードをAPIから受け取らない。
  const expression=`location.origin === ${JSON.stringify(base)} ? (${fn.toString()})(${JSON.stringify(arg)}) : ({loginRequired:true})`;
  const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if(r.exceptionDetails)throw Error('YouTube Musicの画面操作に失敗しました。');return r.result?.value;
}
async function navigate(path){if(!path.startsWith('/'))throw Error('不正な音楽URL');await rpc('Page.navigate',{url:base+path});}
async function snapshot(){
  return evaluate(()=>{const media=document.querySelector('video,audio');return {url:location.href,title:document.title,playing:!!media&&!media.paused&&!media.ended&&media.readyState>=2,hasMedia:!!media,loginRequired:!!Array.from(document.querySelectorAll('a')).find(a=>a.href.includes('accounts.google.com/ServiceLogin')&&/ログイン|sign in/i.test(a.textContent))};});
}
async function library() {
  await connect();await navigate('/library/playlists');
  const found=new Map();let stable=0,previous=-1;
  for(let i=0;i<30;i++){
    await pause(500);
    const result=await evaluate(()=>{
      const rows=Array.from(document.querySelectorAll('a[href]')).filter(a=>{try{const u=new URL(a.href);return u.origin===location.origin&&u.pathname==='/playlist'&&u.searchParams.has('list');}catch{return false;}}).map(a=>({id:new URL(a.href).searchParams.get('list'),title:(a.getAttribute('title')||a.textContent||'').trim()})).filter(p=>p.title&&/^[\w-]+$/.test(p.id));
      const signedOut=Array.from(document.querySelectorAll('a')).some(a=>a.href.includes('accounts.google.com')&&/ログイン|sign in/i.test(a.textContent));
      const scroll=document.scrollingElement;scroll?.scrollTo(0,scroll.scrollHeight);return {rows,loginRequired:signedOut};
    });
    if(result?.loginRequired)return {message:'YouTube Musicの専用画面でログイン後、「保存済みリストを更新」を押してください。',loginRequired:true,...state};
    for(const p of result?.rows||[])found.set(p.id,p);
    if(found.size&&found.size===previous)stable++;else stable=0;
    previous=found.size;if(stable>=5)break;
  }
  if(!found.size)return {message:'保存済みプレイリストを取得できませんでした。専用画面のログインとライブラリを確認してください。',...state};
  state.playlists=[...found.values()];state.syncedAt=new Date().toISOString();await save();
  return {...state,message:`保存済みプレイリストを${state.playlists.length}件読み込みました。`};
}
async function play(body){
  await connect();
  if(!state.playlists.length){const synced=await library();if(!state.playlists.length)return synced;}
  const chosen=body.id?{playlist:state.playlists.find(p=>p.id===body.id),reason:'指定した保存済みプレイリスト'}:automaticPlaylist(state.playlists,body,state.sceneMap,state.lastPlaylist);
  if(!chosen.playlist)return {...state,choices:chosen.choices||state.playlists.slice(0,8),message:state.playlists.length?'候補から選ぶか、場面ごとのプレイリストを指定してください。':'先にYouTube Musicにログインし、保存済みリストを更新してください。'};
  const p=chosen.playlist;
  await navigate('/playlist?list='+encodeURIComponent(p.id));
  let started=false;
  for(let i=0;i<24;i++){
    await pause(500);
    const result=await evaluate(title=>{
      // YouTube Musicの曲名リンクはlistを持たないことがある。
      // プレイリスト本体の「○○ を再生」ボタンを優先する。
      const label=`${title} を再生`;
      const button=Array.from(document.querySelectorAll('button,[role="button"]')).find(b=>!b.disabled&&(b.getAttribute('aria-label')===label||b.getAttribute('title')===label));
      if(button){button.click();return true;}
      const links=Array.from(document.querySelectorAll('a[href]'));
      const song=links.find(a=>{try{const u=new URL(a.href);return u.origin===location.origin&&u.pathname==='/watch'&&u.searchParams.has('v')&&u.searchParams.has('list');}catch{return false;}});
      if(song){song.click();return true;}return false;
    },p.title);
    if(result===true){started=true;break;}if(result?.loginRequired)break;
  }
  if(started){for(let i=0;i<30;i++){
    await pause(500);
    // ボタンでキュー作成後、ブラウザが止めた再生をユーザーの再生指示として再試行。
    if(i===2||i===8)await evaluate(async()=>{const media=document.querySelector('video,audio');if(media?.paused&&media.readyState>=1){try{await Promise.race([media.play(),new Promise(r=>setTimeout(r,1000))]);}catch{}}return true;});
    const s=await snapshot();if(s?.playing){state.lastPlaylist=p.id;await save();return {...state,...s,message:`「${p.title}」を再生しています。${chosen.reason}。`};}
  }}
  return {...state,...await snapshot(),message:`「${p.title}」を開きました。自動再生を確認できないため、YouTube Music画面で再生ボタンを押してください。`};
}
async function control(action) {
  await connect();
  const result=await evaluate(async action=>{
    const media=document.querySelector('video,audio');if(!media)return {ok:false};
    if(action==='pause')media.pause();
    else if(action==='resume'){try{await media.play();}catch{return {ok:false};}}
    else {const next=Array.from(document.querySelectorAll('button,[role="button"]')).find(b=>/^(次へ|次の曲|Next|Next song)(?:\s|$)/i.test(b.getAttribute('aria-label')||''));if(!next)return {ok:false};next.click();}
    return {ok:true};
  },action);
  if(!result?.ok)throw Error('再生操作を確認できませんでした。YouTube Music画面を確認してください。');
  return {...state,...await snapshot(),message:action==='pause'?'音楽を一時停止しました。':action==='resume'?'音楽の再生を再開しました。':'次の曲へ進む操作を送りました。'};
}
let queue=Promise.resolve();
export function musicData(body) {
  const run=queue.then(async()=>{
    await load();const action=body.action||'status';
    if(action==='status')return {...state,connected:socket?.readyState===1,...(socket?.readyState===1?await snapshot():{})};
    if(action==='connect'){await connect();await rpc('Page.bringToFront');return {...state,...await snapshot(),connected:true,message:'YouTube Musicを開きました。ログイン後、保存済みリストを更新してください。'};}
    if(action==='library')return library();
    if(action==='play')return play({query:String(body.query||'').slice(0,300),scene:musicScenes[body.scene]?body.scene:'',id:body.id});
    if(['pause','resume','next'].includes(action))return control(action);
    if(action==='assign'){
      if(!musicScenes[body.scene]||!state.playlists.some(p=>p.id===body.id))throw Error('場面と保存済みプレイリストを選んでください。');
      state.sceneMap[body.scene]=body.id;await save();return {...state,message:'この場面では指定したプレイリストを優先します。'};
    }
    throw Error('音楽操作が正しくありません。');
  });queue=run.catch(()=>{});return run;
}
