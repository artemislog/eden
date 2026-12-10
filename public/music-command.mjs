export const musicScenes = {
  focus: { label: '作業・集中', words: ['作業','集中','勉強','仕事','focus','study','coding','lofi','lo-fi','ambient'] },
  relax: { label: '休憩・リラックス', words: ['休憩','リラックス','くつろ','落ち着','夜','バー','ラウンジ','穏やか','relax','chill','cafe','カフェ','jazz','ジャズ','lounge'] },
  sleep: { label: '寝る前', words: ['寝る','睡眠','就寝','おやすみ','sleep','bedtime','piano','ピアノ'] },
  energy: { label: '気分を上げる', words: ['元気','気分を上げ','運動','筋トレ','テンション','workout','energy','upbeat'] },
  morning: { label: '朝', words: ['朝','起床','morning','wake'] },
};
const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s「」『』。、!！?？・]/g,'');
export function isMusicStopRequest(text) {
  return /^(?:(?:エデン|ジャービス|ラファエル|シエル)[、,\s]*)?(?:(?:音楽|曲|再生)(?:を)?)?(?:ストップ|stop|止めて|とめて|止まって|停止(?:して)?|一時停止(?:して)?)(?:ください|下さい|くれる|くれるかな|ほしい|ね|よ)?$/i.test(norm(text));
}
export const musicGenres = {
  western:{words:['洋楽','英語の曲','洋ポップ','western','english','pop hits'],query:'western pop hits music'},
  jazz:{words:['ジャズ','jazz','夜のバー','ラウンジ'],query:'relaxing jazz lounge music'},
  classical:{words:['クラシック','classical'],query:'classical music'},
  japanese:{words:['邦楽','j-pop','jpop','日本の曲'],query:'J-pop hits music'},
  lofi:{words:['lofi','lo-fi','ローファイ'],query:'lofi hip hop study music'},
  rock:{words:['ロック','rock'],query:'rock hits music'},
  piano:{words:['ピアノ','piano'],query:'relaxing piano music'},
  anime:{words:['アニソン','アニメソング'],query:'anime songs music'},
};
export function parseMusicCommand(text) {
  const t = String(text).trim().replace(/\s+/g,'');
  if(isMusicStopRequest(t))return {action:'pause'};
  if (/^(?:音楽|曲|再生)(?:を)?(?:止めて|停止|一時停止)(?:ください)?[。！!]?$/u.test(t)) return { action:'pause' };
  if (/^(?:音楽|曲|再生)(?:を)?(?:再開|続けて|再開して)(?:ください)?[。！!]?$/u.test(t)) return { action:'resume' };
  if (/^(?:次の曲(?:にして|をかけて|へ)?|曲をスキップ)[。！!]?$/u.test(t)) return { action:'next' };
  if (/^(?:前の曲|一つ前の曲)(?:にして|へ|をかけて)?[。！!]?$/u.test(t)) return {action:'previous'};
  const volume=t.match(/^(?:音楽|曲)(?:の)?音量(?:を)?(\d{1,3})(?:%|％|パーセント)?(?:にして|に|で)?[。！!]?$/u);if(volume)return {action:'volume',volume:Math.min(100,Number(volume[1]))};
  if (/(?:プレイリスト|ライブラリ).*(?:一覧|見せて|更新|同期)/u.test(t)) return { action:'library' };
  if (!/(?:音楽|ミュージック|music|プレイリスト|BGM|曲|洋楽|邦楽|ジャズ|クラシック|ロック|アニソン|ピアノ|lo-?fi)/iu.test(t) || !/(?:流して|かけて|再生|聴きたい|聞きたい|選んで|お願い)/u.test(t)) return null;
  const scene = Object.entries(musicScenes).find(([,s])=>s.words.some(w=>norm(t).includes(norm(w))))?.[0];
  const quoted = t.match(/[「『](.+?)[」』]/u)?.[1];
  const query = quoted || t.replace(/YouTube\s*Music|ユーチューブミュージック/ig,'').replace(/(?:保存済み|自分|私)(?:の)?/g,'').replace(/(?:プレイリスト|ミュージック|音楽|BGM|曲)/ig,'').replace(/(?:を)?(?:流して|かけて|再生して|再生|聴きたい|聞きたい|選んで|お願い)(?:ください)?[。！!]?$/u,'').replace(/^[\sの]+|[\sのを]+$/g,'');
  const genre=Object.entries(musicGenres).find(([,g])=>g.words.some(w=>norm(t).includes(norm(w))))?.[0]||'';
  return { action:'play', query, scene:scene||'',genre };
}
export function matchSavedPlaylist(playlists,request={},sceneMap={},lastPlaylist='') {
  const q=norm(request.query),genre=musicGenres[request.genre];
  if(!q&&!request.scene&&!request.genre)return playlists.find(p=>p.id===lastPlaylist)||playlists[0]||null;
  const exact=playlists.find(p=>norm(p.title)===q);if(exact)return exact;
  const partial=playlists.find(p=>q&&norm(p.title).includes(q));if(partial)return partial;
  const genreMatch=genre&&playlists.find(p=>genre.words.some(w=>norm(p.title).includes(norm(w))));if(genreMatch)return genreMatch;
  // 明示されたジャンルに合わない「作業用」などへは勝手に置き換えない。
  if(genre)return null;
  if(request.scene){const picked=choosePlaylist(playlists,request,sceneMap);if(picked.playlist)return picked.playlist;}
  return null;
}
export function discoveryQuery(request={}){
  if(musicGenres[request.genre])return musicGenres[request.genre].query+({focus:' focus',sleep:' relaxing bedtime',morning:' acoustic morning',day:' feel good daytime',night:' relaxing night',relax:' relaxing chill'}[request.scene]||'');
  const scenes={focus:'instrumental focus study music',relax:'relaxing jazz chill music',sleep:'sleep ambient music',energy:'upbeat workout music',morning:'morning acoustic music'};
  return (scenes[request.scene]||request.query||'popular music hits').slice(0,120);
}
export function choosePlaylist(playlists, {query='',scene=''} = {}, sceneMap = {}) {
  const q=norm(query), exact=playlists.filter(p=>q&&norm(p.title)===q);
  if(exact.length===1)return {playlist:exact[0],reason:'プレイリスト名が一致'};
  const partial=playlists.filter(p=>q&&norm(p.title).includes(q));
  if(partial.length===1)return {playlist:partial[0],reason:'プレイリスト名に一致'};
  if(partial.length>1)return {choices:partial.slice(0,8)};
  const assigned=playlists.find(p=>scene&&p.id===sceneMap[scene]);
  if(assigned)return {playlist:assigned,reason:`「${musicScenes[scene].label}」に指定した保存済みリスト`};
  if(scene&&musicScenes[scene]) {
    const scored=playlists.map(p=>({p,score:musicScenes[scene].words.filter(w=>norm(p.title).includes(norm(w))).length})).filter(x=>x.score).sort((a,b)=>b.score-a.score);
    if(scored.length)return {playlist:scored[0].p,reason:`名前から「${musicScenes[scene].label}」に合う保存済みリストを選択`};
  }
  if(!q&&!scene&&playlists.length===1)return {playlist:playlists[0],reason:'保存済みプレイリスト'};
  return {choices:playlists.slice(0,8)};
}
export function automaticPlaylist(playlists,request={},sceneMap={},lastPlaylist='') {
  const result=choosePlaylist(playlists,request,sceneMap);
  if(result.playlist||!playlists.length)return result;
  return {playlist:(!request.query&&!request.scene?playlists.find(p=>p.id===lastPlaylist):null)||result.choices?.[0]||playlists[0],reason:'保存済みリストから自動選択'};
}
