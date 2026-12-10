import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { matchSavedPlaylist,discoveryQuery,musicScenes,musicGenres } from './public/music-command.mjs';
import {selectPreferredMusic,fallbackMusic} from './music-policy.mjs';
const root=join(process.env.LOCALAPPDATA||homedir(),'EDEN-Public'),stateFile=join(root,'music.json'),bridgeFile=join(root,'music-bridge.json');
async function state(){try{return {playlists:[],sceneMap:{},...JSON.parse(await readFile(stateFile,'utf8'))};}catch{return {playlists:[],sceneMap:{}};}}
async function save(s){await mkdir(root,{recursive:true});await writeFile(stateFile,JSON.stringify(s,null,2),'utf8');}
async function config(){try{return JSON.parse(await readFile(bridgeFile,'utf8'));}catch{return {};}}
async function bridge(action,body={}){
  const c=await config();if(!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(c.url||'')||!c.token)throw Error('公開選曲のGoogle接続を準備中です。保存済みプレイリストは再生できます。');
  const r=await fetch(c.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,action,token:c.token}),signal:AbortSignal.timeout(45000)});
  if(r.status===401||r.status===403)throw Error('Googleが音楽APIへの接続を拒否しています。GASのYouTube読取認可と公開設定を確認してください。');
  if(!r.ok)throw Error(`音楽カタログに接続できませんでした（HTTP ${r.status}）。`);
  let d;try{d=await r.json();}catch{throw Error('GASのYouTube読み取り認証を完了してください。');}
  if(d.error)throw Error(String(d.error).slice(0,350));return d;
}
export async function musicCatalog(body){
  const s=await state(),action=body.action||'status';
  if(action==='status')return {...s,bridgeConfigured:!!(await config()).url};
  if(action==='library'){
    const c=await config();if(s.defaultAccount&&c.account!==s.defaultAccount)throw Error('指定の音楽アカウントとのAPI接続が未確認です。別アカウントの一覧は取り込みません。');
    const d=await bridge('library');const merged=new Map(s.playlists.map(p=>[p.id,p]));for(const p of d.playlists||[])merged.set(p.id,{...p,account:c.account});
    s.playlists=[...merged.values()];s.syncedAt=d.at;await save(s);return {...s,message:`保存済みリスト ${s.playlists.length}件を同期しました。`};
  }
  if(action==='assign'){
    if(!musicScenes[body.scene]||!s.playlists.some(p=>p.id===body.id))throw Error('場面とプレイリストを選んでください。');s.sceneMap[body.scene]=body.id;await save(s);return {...s,message:'この場面の優先リストを保存しました。'};
  }
  if(action==='register'){
    let id=String(body.id||'');try{const u=new URL(id);if(!['www.youtube.com','youtube.com','music.youtube.com'].includes(u.hostname))throw Error();id=u.searchParams.get('list')||'';}catch{}
    if(!/^[\w-]{10,100}$/.test(id))throw Error('YouTubeプレイリストのURLを入力してください。');
    const title=String(body.title||'登録したプレイリスト').slice(0,150);s.playlists=s.playlists.filter(p=>p.id!==id);s.playlists.push({id,title});await save(s);return {...s,message:'保存済みリストに追加しました。'};
  }
  if(action==='played'){
    if(s.playlists.some(p=>p.id===body.id)){s.lastPlaylist=body.id;await save(s);}return {ok:true};
  }
  if(action==='prepare'){
    let request={query:String(body.query||'').slice(0,300),scene:Object.hasOwn(musicScenes,body.scene)?body.scene:'',genre:Object.hasOwn(musicGenres,body.genre)?body.genre:''};
    const preference=selectPreferredMusic(s,request);request=preference.request;
    const excluded=new Set((body.excludeIds||[]).filter(id=>typeof id==='string').slice(0,20));
    const chosen=body.forcePublic?null:body.id?s.playlists.find(p=>p.id===body.id):preference.chosen;
    if(body.fallbackOnly)return {selection:fallbackMusic(request.scene),request};
    if(chosen&&!excluded.has(chosen.id)){
      let tracks=chosen.tracks||[];if(!tracks.length&&(await config()).url){try{tracks=(await bridge('playlist',{id:chosen.id})).tracks||[];}catch{}}
      return {selection:{id:chosen.id,title:chosen.title,source:'saved',reason:preference.reason||'保存済みの好みに合うプレイリスト',tracks},request};
    }
    try{const data=await bridge('discover',{query:discoveryQuery(request)});return {selection:data.selection,request};}
    catch{return {selection:fallbackMusic(request.scene),request};}
  }
  throw Error('未対応の音楽操作です。');
}
