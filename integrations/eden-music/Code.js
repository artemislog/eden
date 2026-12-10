// Read-only music catalogue. All data operations require the local app's secret.
function doGet() { return json_({app:'eden-music',version:1,ready:true}); }
function doPost(e) {
  try {
    const input=JSON.parse(e.postData.contents||'{}');
    if(typeof MUSIC_BRIDGE_SECRET==='undefined'||input.token!==MUSIC_BRIDGE_SECRET)return json_({error:'接続認証が一致しません。'});
    const result=musicRequest_(input);return json_({ok:true,...result});
  } catch(e) {return json_({error:String(e.message||e).slice(0,350)});}
}
function json_(value){return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);}
// 初回はこの関数をエディタで実行してYouTube読取権限を許可する。
function authorizeMusic(){const data=YouTube.Playlists.list('snippet',{mine:true,maxResults:1});console.log('YouTube Music catalogue authorized: '+(data.items||[]).length);}
function cached_(key,fn){const cache=CacheService.getScriptCache(),old=cache.get(key);if(old)return JSON.parse(old);const value=fn();const raw=JSON.stringify(value);if(raw.length<85000)cache.put(key,raw,21600);return value;}
function musicRequest_(input){
  if(input.action==='library')return cached_('library-v1',()=>{
    let pageToken,playlists=[];
    do {const d=YouTube.Playlists.list('snippet,contentDetails',{mine:true,maxResults:50,...(pageToken?{pageToken}:{})});for(const p of d.items||[])playlists.push({id:p.id,title:p.snippet.title,count:p.contentDetails.itemCount});pageToken=d.nextPageToken;}while(pageToken&&playlists.length<500);
    return {playlists,at:new Date().toISOString()};
  });
  if(input.action==='playlist'){
    if(!/^[\w-]{10,100}$/.test(input.id||''))throw Error('プレイリストIDが正しくありません。');
    return cached_('playlist-v1-'+input.id,()=>({tracks:playlistTracks_(input.id,50),at:new Date().toISOString()}));
  }
  if(input.action==='discover'){
    const query=String(input.query||'').trim().slice(0,120);if(!query)throw Error('選曲条件がありません。');
    const key='search-v2-'+Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,query)).slice(0,40);
    return cached_(key,()=>discover_(query));
  }
  throw Error('音楽APIの操作が正しくありません。');
}
function playlistTracks_(id,max){
  const d=YouTube.PlaylistItems.list('contentDetails',{playlistId:id,maxResults:max});
  return videos_((d.items||[]).map(v=>v.contentDetails.videoId));
}
function videos_(ids){
  if(!ids.length)return [];
  const data=YouTube.Videos.list('snippet,statistics,status,contentDetails',{id:[...new Set(ids)].join(',')});
  const byId={};for(const v of data.items||[]){
    const region=v.contentDetails?.regionRestriction;
    if(!v.status?.embeddable||v.status.privacyStatus==='private'||region?.blocked?.includes('JP')||(region?.allowed&&!region.allowed.includes('JP')))continue;
    byId[v.id]={id:v.id,title:v.snippet.title,channel:v.snippet.channelTitle,views:Number(v.statistics?.viewCount||0),likes:v.statistics?.likeCount===undefined?null:Number(v.statistics.likeCount),thumbnail:v.snippet.thumbnails?.medium?.url||'',duration:v.contentDetails.duration};
  }
  return ids.map(id=>byId[id]).filter(Boolean);
}
function searchBudget_(){
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  try {const props=PropertiesService.getScriptProperties(),day=Utilities.formatDate(new Date(),'America/Los_Angeles','yyyy-MM-dd'),key='search-'+day,n=Number(props.getProperty(key)||0);if(n>=60)throw Error('本日の新規選曲枠を使い切りました。保存済みリストは引き続き使えます。');props.setProperty(key,String(n+1));}finally{lock.releaseLock();}
}
function discover_(query){
  searchBudget_();
  const found=YouTube.Search.list('snippet',{q:query+' playlist',type:'playlist',maxResults:4,order:'relevance',safeSearch:'moderate',regionCode:'JP'});
  const candidates=[];
  for(const p of found.items||[]){
    let tracks;try{tracks=playlistTracks_(p.id.playlistId,8);}catch{continue;}if(!tracks.length)continue;
    // リスト自体の再生数ではなく、収録曲サンプルの公開統計を比較する。
    const views=tracks.reduce((n,t)=>n+t.views,0),likes=tracks.reduce((n,t)=>n+(t.likes||0),0);
    const score=tracks.reduce((n,t)=>n+Math.log10(t.views+1)+.35*Math.log10((t.likes||0)+1),0)/tracks.length;
    candidates.push({id:p.id.playlistId,title:p.snippet.title,channel:p.snippet.channelTitle,tracks,views,likes,score,source:'public',reason:'関連する公開リストの収録曲を、再生回数・高評価数で比較'});
  }
  candidates.sort((a,b)=>b.score-a.score);
  if(candidates.length){const picked=candidates[0];picked.tracks=playlistTracks_(picked.id,50);return {selection:picked,at:new Date().toISOString()};}
  searchBudget_();
  const foundVideos=YouTube.Search.list('snippet',{q:query,type:'video',videoCategoryId:'10',videoEmbeddable:'true',maxResults:15,order:'viewCount',safeSearch:'moderate',regionCode:'JP'});
  const tracks=videos_((foundVideos.items||[]).map(v=>v.id.videoId)).sort((a,b)=>(Math.log10(b.views+1)+.35*Math.log10((b.likes||0)+1))-(Math.log10(a.views+1)+.35*Math.log10((a.likes||0)+1)));
  if(!tracks.length)throw Error('再生可能な公開音楽が見つかりませんでした。');
  return {selection:{title:query+' — 人気曲',tracks,source:'public',reason:'関連する公開曲を再生回数・高評価数で選曲'},at:new Date().toISOString()};
}
