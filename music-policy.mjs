import {matchSavedPlaylist} from './public/music-command.mjs';
const normalize=s=>String(s||'').normalize('NFKC').toLowerCase();
export function timeScene(date=new Date()) {
  const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Tokyo',hour:'numeric',hourCycle:'h23'}).format(date));
  return hour>=5&&hour<11?'morning':hour>=11&&hour<17?'day':hour>=17&&hour<22?'night':'sleep';
}
const words={morning:['朝','morning','目覚め','起床'],day:['昼','day','午後','作業'],night:['夜','night','evening','夕','晩'],sleep:['睡眠','寝','sleep','bedtime','深夜'],focus:['集中','作業','study','focus'],relax:['夜','relax','chill','くつろぎ','リラックス']};
export function selectPreferredMusic(state,request,date=new Date()) {
  const scene=request.scene||timeScene(date);
  const lists=state.playlists.filter(p=>!state.defaultAccount||p.account===state.defaultAccount||state.libraryAccount===state.defaultAccount);
  const explicitGenre=request.genre&&request.genre!=='western';
  const specific=request.query&&!/^(?:朝|昼|夜|寝る前|ホーム|home|おまかせ|適当に|いい感じ|洋楽|作業用|集中|リラックス)$/i.test(request.query);
  if(explicitGenre||specific){const chosen=matchSavedPlaylist(lists,request,state.sceneMap,state.lastPlaylist);return {chosen,request:{...request,scene}};}
  const home=lists.filter(p=>/ホーム|home/i.test(p.title));
  const assigned=home.find(p=>p.id===state.sceneMap?.[scene]);
  const matches=home.map(p=>({p,score:(words[scene]||[]).filter(w=>normalize(p.title).includes(w)).length})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  const chosen=assigned||matches[0]?.p;
  if(chosen)return {chosen,request:{...request,scene},reason:`${scene==='morning'?'朝':scene==='day'?'昼':scene==='sleep'?'寝る前':'今の場面'}に合うホームシリーズ`};
  const western=matchSavedPlaylist(lists,{genre:'western',query:'洋楽'},state.sceneMap);
  return {chosen:western,request:{...request,scene,genre:'western'},reason:'ホームに合う候補がないため洋楽を選択'};
}
// API障害時にも公式YouTubeプレイヤーへ渡せる公開候補。音源は取得・保存しない。
// 2026-12-11に公開ページを確認。実際の再生可否はプレイヤーのイベントで確認する。
export function fallbackMusic(scene) {
  const morning=[{id:'W8nQBhkw86Y',title:'起きた瞬間流して欲しい爽やか洋楽プレイリスト — THE. music'},{id:'x8Zl7PH6bDM',title:'朝に聴き流したい、心地いい洋楽プレイリスト — 3AM CHILL MUSIC'}];
  const night=[{id:'yIcTbBRGEjM',title:'夜に聴きたいエモい洋楽プレイリスト'},{id:'ldSAfaWdms4',title:'気持ちが疲れた夜に流したいゆったり心地いい洋楽'}];
  return {source:'fallback',title:scene==='morning'||scene==='day'?'朝・昼に合う洋楽':'夜に合う洋楽',reason:'公開選曲APIに接続できないため、用意済みの洋楽候補から再生',tracks:(['morning','day','energy'].includes(scene)?[...morning,...night]:[...night,...morning]).map(t=>({...t,likes:null,views:null}))};
}
