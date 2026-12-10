import { musicScenes,parseMusicCommand } from './music-command.mjs';
let ready;
function youtube(){if(window.YT?.Player)return Promise.resolve(window.YT);return ready||=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{ready=null;reject(Error('YouTubeの読み込みがタイムアウトしました。'));},15000);window.onYouTubeIframeAPIReady=()=>{clearTimeout(timer);resolve(window.YT);};const s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';s.onerror=()=>{clearTimeout(timer);ready=null;reject(Error('YouTubeに接続できません。'));};document.head.append(s);});}
const time=n=>`${Math.floor((n||0)/60)}:${String(Math.floor((n||0)%60)).padStart(2,'0')}`;
function movablePlayer(panel){
  const header=panel.querySelector('.music-head'),handle=header.querySelector('div');
  const key='eden-music-position';let position,drag;
  handle.tabIndex=0;handle.title='ドラッグで移動・矢印キーで調整';handle.setAttribute('aria-label','プレイヤーの位置。ドラッグまたは矢印キーで移動');
  const reset=document.createElement('button');reset.type='button';reset.className='music-position-reset';reset.textContent='↺';reset.title='位置を元に戻す';reset.setAttribute('aria-label','プレイヤーの位置を元に戻す');header.append(reset);
  try{const saved=JSON.parse(localStorage.getItem(key));if(Number.isFinite(saved?.x)&&Number.isFinite(saved?.y))position=saved;}catch{}
  const save=()=>{try{localStorage.setItem(key,JSON.stringify(position));}catch{}};
  function place(x,y){if(panel.hidden)return;const r=panel.getBoundingClientRect(),margin=8;
    position={x:Math.max(margin,Math.min(x,window.innerWidth-r.width-margin)),y:Math.max(margin,Math.min(y,window.innerHeight-r.height-margin))};
    panel.style.left=`${position.x}px`;panel.style.top=`${position.y}px`;
  }
  function fit(){if(panel.hidden)return;const r=panel.getBoundingClientRect();place(position?.x??r.left,position?.y??r.top);}
  handle.onpointerdown=e=>{if(e.button!==0)return;const r=panel.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top};handle.setPointerCapture(e.pointerId);panel.classList.add('is-dragging');e.preventDefault();};
  handle.onpointermove=e=>{if(drag?.id===e.pointerId)place(drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y);};
  const finish=()=>{if(!drag)return;drag=null;panel.classList.remove('is-dragging');save();};
  handle.onpointerup=finish;handle.onpointercancel=finish;handle.onlostpointercapture=finish;
  handle.onkeydown=e=>{const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!delta)return;e.preventDefault();const r=panel.getBoundingClientRect(),step=e.shiftKey?40:10;place(r.left+delta[0]*step,r.top+delta[1]*step);save();};
  reset.onclick=()=>{position=null;panel.style.removeProperty('left');panel.style.removeProperty('top');try{localStorage.removeItem(key);}catch{}fit();};
  window.addEventListener('resize',fit);
  new MutationObserver(fit).observe(panel,{attributes:true,attributeFilter:['hidden']});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(fit).observe(panel);
}
export function initMusic(api,notice){
  const panel=document.createElement('aside');panel.className='eden-music';panel.id='music-panel';panel.hidden=true;panel.setAttribute('aria-label','YouTube音楽プレイヤー');
  panel.innerHTML=`<header class="music-head"><div><small>E.D.E.N. / MUSIC</small><h2>今日に合う音を。</h2></div><button data-cmd="close" aria-label="停止して閉じる">×</button></header><div class="music-stage"><div id="eden-youtube-player"></div><div class="music-empty"><span>♫</span><p>「洋楽をかけて」で、いつもの音楽を。</p></div></div><div class="music-meta"><small data-source>保存済みを優先</small><h3 data-title>まだ再生していません</h3><p data-reason>好みに合うリストから。見つからなければ公開の人気曲へ。</p><p data-message role="status"></p></div><div class="music-timeline"><span data-current>0:00</span><input data-seek aria-label="再生位置" type="range" min="0" max="100" value="0"><span data-duration>0:00</span></div><div class="music-controls"><button data-cmd="previous" aria-label="前の曲">❮❮</button><button data-cmd="toggle" data-toggle class="music-play" aria-label="再生">▶</button><button data-cmd="next" aria-label="次の曲">❯❯</button><label>音量 <input data-volume aria-label="音楽の音量" type="range" min="0" max="100" value="45"></label></div><div class="music-scenes"><button data-request="集中できる音楽をかけて">集中</button><button data-request="洋楽をかけて">洋楽</button><button data-request="夜のジャズをかけて">夜のジャズ</button><button data-request="寝る前の音楽をかけて">寝る前</button></div><details class="music-library"><summary>ライブラリ・再生待ち <span data-count></span></summary><div class="music-library-body"><label>保存済み<select data-playlist></select></label><div class="music-inline"><button data-cmd="selected">選んだリストを再生</button><button data-cmd="library">Googleから同期</button></div><ol data-queue class="music-queue"></ol><label>この場面で優先<select data-scene></select></label><button data-cmd="assign">選んだリストを指定</button><details><summary>プレイリストURLを追加</summary><input data-url type="url" placeholder="YouTubeプレイリストURL" aria-label="プレイリストURL"><input data-name placeholder="名前（洋楽・作業用など）" aria-label="プレイリスト名"><button data-cmd="register">追加する</button></details></div></details>`;
  document.body.append(panel);const $=s=>panel.querySelector(s),list=$('[data-playlist]'),scene=$('[data-scene]');for(const [id,s] of Object.entries(musicScenes))scene.add(new Option(s.label,id));
  movablePlayer(panel);
  const button=document.createElement('button');button.id='music-button';button.type='button';button.className='ghost-button';button.textContent='♫ 音楽';document.querySelector('.topbar-actions').prepend(button);
  let player,initializing,selection,request={},busy=false,waiter,failures=0,fallback=false,volume=45,ducked=false,operation,playbackFailed=false;
  try{volume=Math.max(0,Math.min(100,Number(localStorage.getItem('eden-music-volume')||45)));}catch{}$('[data-volume]').value=volume;
  const message=t=>{$('[data-message]').textContent=t;notice(t);};
  function library(d){if(!d.playlists)return;const selected=list.value;list.replaceChildren();for(const p of d.playlists)list.add(new Option(p.title,p.id));if([...list.options].some(o=>o.value===selected))list.value=selected;$('[data-count]').textContent=`${d.playlists.length}件`;}
  function draw(s){selection=s;failures=0;$('[data-source]').textContent=s.source==='saved'?'MY LIBRARY':s.source==='fallback'?'WESTERN SELECTION':'PUBLIC SELECTION';$('[data-title]').textContent=s.title;$('[data-reason]').textContent=s.reason||'';const queue=$('[data-queue]');queue.replaceChildren();for(const [i,t] of (s.tracks||[]).entries()){const li=document.createElement('li'),b=document.createElement('button');b.textContent=t.title;b.onclick=()=>player?.playVideoAt(i);li.append(b);if(s.source==='public'){const meta=document.createElement('small');meta.textContent=`${Number(t.views||0).toLocaleString()} 回再生${t.likes===null?'':` · ${Number(t.likes||0).toLocaleString()} 高評価`}`;li.append(meta);}queue.append(li);}}
  function settle(error){if(!waiter)return;const w=waiter;waiter=null;clearTimeout(w.timer);error?w.reject(error):w.resolve();}
  function load(s){if(s.tracks?.length)player.loadPlaylist(s.tracks.map(t=>t.id));else if(s.id)player.loadPlaylist({list:s.id,listType:'playlist',index:0});else throw Error('再生できる曲がありません。');}
  async function recover(){
    if(fallback||!waiter){settle(Error('再生できる曲を確認できませんでした。'));return;}
    fallback=true;message('近い公開音楽に切り替えています…');
    try{const d=await api('music',{...request,action:'prepare',forcePublic:true},{signal:operation?.signal});if(!waiter)return;clearTimeout(waiter.timer);waiter.timer=setTimeout(()=>settle(Error('公開候補の再生を確認できませんでした。')),25000);draw(d.selection);load(d.selection);}catch(e){message(e.message);settle(e);}
  }
  async function ensure(initial){if(player)return player;if(initializing)return initializing;return initializing=(async()=>{const YT=await youtube();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('プレイヤーの準備ができませんでした。')),15000);new YT.Player('eden-youtube-player',{width:'100%',height:'100%',...(initial?.tracks?.[0]?{videoId:initial.tracks[0].id}:{}),playerVars:{playsinline:1,origin:location.origin,rel:0,...(!initial?.tracks?.length&&initial?.id?{listType:'playlist',list:initial.id}:{})},events:{
    onReady:e=>{clearTimeout(timer);player=e.target;player.setVolume(volume);$('.music-empty').hidden=true;resolve(player);},
    onStateChange:e=>{const playing=e.data===1;$('[data-toggle]').textContent=playing?'Ⅱ':'▶';$('[data-toggle]').setAttribute('aria-label',playing?'一時停止':'再生');panel.classList.toggle('is-playing',playing);button.classList.toggle('music-active',playing);if(e.data===2)$('[data-message]').textContent='一時停止中';if(e.data===0)$('[data-message]').textContent='再生が終了しました';if(playing){playbackFailed=false;const title=player.getVideoData()?.title;if(title)$('[data-title]').textContent=title;settle();$('[data-message]').textContent='再生中';if(selection?.id)api('music',{action:'played',id:selection.id}).catch(()=>{});}},
    onAutoplayBlocked:()=>{playbackFailed=true;const e=Error('ブラウザが自動再生を止めました。▶を一度押してください。');message(e.message);settle(e);},
    onError:async e=>{playbackFailed=true;if([100,101,150].includes(e.data)&&selection?.tracks?.length>failures+1){failures++;player.nextVideo();return;}if([100,101,150].includes(e.data)&&!fallback){await recover();return;}const error=Error(e.data===153?'YouTubeが埋め込み元を確認できません。再読み込みしてください。':`この曲は再生できません（YouTube ${e.data}）。`);message(error.message);settle(error);}
  }});});})().catch(e=>{initializing=null;throw e;});}
  async function run(command){panel.hidden=false;
    if(['pause','resume','next','previous','volume'].includes(command.action)){if(!player){if(command.action==='resume')return run({action:'play'});throw Error('まだ音楽を再生していません。');}if(command.action==='pause'){player.pauseVideo();if(command.closeOnPause){cancel();panel.hidden=true;}}if(command.action==='resume')player.playVideo();if(command.action==='next')player.nextVideo();if(command.action==='previous')player.previousVideo();if(command.action==='volume'){volume=Math.max(0,Math.min(100,Number(command.volume)));$('[data-volume]').value=volume;player.setVolume(volume);}return {message:command.action==='pause'?'音楽を一時停止しました。':'音楽プレイヤーを操作しました。'};}
    if(busy)throw Error('選曲中です。少し待ってください。');busy=true;operation=new AbortController();
    try{
      if(['library','assign','register'].includes(command.action)){const d=await api('music',command,{signal:operation.signal});library(d);message(d.message);return d;}
      message('好みに合う音楽を選んでいます…');request=command;
      const d=await api('music',{...command,action:'prepare'},{signal:operation.signal});operation.signal.throwIfAborted();draw(d.selection);fallback=d.selection.source==='fallback';await ensure(d.selection);operation.signal.throwIfAborted();
      const started=new Promise((resolve,reject)=>{waiter={resolve,reject,timer:setTimeout(recover,20000)};});load(selection);await started;
      return {message:`「${selection.title}」を再生しています。${selection.source==='saved'?'保存済みリストから選びました。':selection.source==='fallback'?'用意済みの洋楽から選びました。':'公開の人気曲から選びました。'}`};
    }catch(e){playbackFailed=true;player?.pauseVideo();message(e.name==='AbortError'?'選曲を中止しました。':e.message);throw e;}finally{busy=false;operation=null;}
  }
  function cancel(){playbackFailed=true;operation?.abort();settle(Error('選曲を中止しました。'));player?.pauseVideo();}
  button.onclick=()=>{panel.hidden=!panel.hidden;if(panel.hidden){cancel();}else api('music',{action:'status'}).then(library).catch(e=>message(e.message));};
  panel.addEventListener('click',async e=>{const b=e.target.closest('button'),cmd=b?.dataset.cmd,spoken=b?.dataset.request;if(!cmd&&!spoken)return;try{if(spoken){await run(parseMusicCommand(spoken));return;}if(cmd==='close'){cancel();panel.hidden=true;return;}if(cmd==='toggle'){if(!player){await run({action:'play'});return;}player.getPlayerState()===1?player.pauseVideo():player.playVideo();return;}await run({action:cmd==='selected'?'play':cmd,id:cmd==='register'?$('[data-url]').value:list.value,title:$('[data-name]').value,scene:scene.value});}catch(e){message(e.message);}});
  $('[data-volume]').oninput=e=>{volume=Number(e.target.value);player?.setVolume(ducked?Math.round(volume*.25):volume);try{localStorage.setItem('eden-music-volume',volume);}catch{}};
  $('[data-seek]').onchange=e=>player?.seekTo(player.getDuration()*Number(e.target.value)/100,true);
  setInterval(()=>{if(!player||panel.hidden)return;const current=player.getCurrentTime(),duration=player.getDuration();$('[data-current]').textContent=time(current);$('[data-duration]').textContent=time(duration);if(document.activeElement!==$('[data-seek]'))$('[data-seek]').value=duration?current/duration*100:0;},1000);
  new MutationObserver(()=>{const speaking=document.body.classList.contains('speaking');if(speaking!==ducked){ducked=speaking;player?.setVolume(speaking?Math.round(volume*.25):volume);}}).observe(document.body,{attributes:true,attributeFilter:['class']});
  // 起動時のAPI接続はアプリ本体の初期化を妨げない。
  return {run,cancel,isPlaying:()=>!!player&&!playbackFailed&&player.getPlayerState()===1};
}
