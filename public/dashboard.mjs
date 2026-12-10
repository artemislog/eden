import {connections} from './integrations.mjs';
import {environmentUrl,connectEnvironment} from './environment.mjs';
const $=id=>document.getElementById(id);
import {personaMeta,isPersona} from './persona-meta.mjs';
// v2.0: 報告・ウォッチリスト・Omni・プロジェクト・Artemis・創作を追加。最初に並べる項目は persona-meta.mjs の widgets。
const labels={overview:'概要',brief:'報告',weather:'天気',tasks:'タスク',calendar:'予定',home:'家電',watchlist:'株価・為替',markets:'暗号資産・参考為替',news:'ニュース',omni:'Omni',workspace:'開発・経営',strategy:'作戦室',workspaceProject:'プロジェクト',artemis:'Artemis',studio:'創作'};
const defaults=Object.fromEntries(Object.entries(personaMeta).map(([id,meta])=>[id,meta.widgets]));
const privateWidgets=['omni','workspaceProject','artemis','workspace']; // ダミーモードでは出さない（業務側の名前を写さない）
const defaultWatch='日経平均 ドル円 S&P500 NVIDIA ビットコイン';
// Omniシリーズへの入口。追加分は設定に保存する（この端末のみ）。
const omniLinks=[['OmniHub（統合ワークスペース）',connections.connection1],['Self Connect（Google連携）',connections.connection2],['OmniEnvironment（環境監視）',connections.connection3],['E.D.E.N. Brain（日記・メモ・共有脳）',connections.connection4]];
const links={calendar:connections.connection2,omnihub:connections.connection5,environmentMonitor:connections.connection6};
const storage='personal-ai-dashboard-v1';
function createSelfConnectBridge(onState=()=>{}){
  let popup=null,channel='',snapshot=null,connected=false,waiting=null;
  const state=message=>onState({connected,message,snapshot});
  function receive(event){const data=event.data;if(!data||data.source!=='self-connect-personal-ai'||data.channel!==channel)return;if(event.origin!=='https://script.google.com'&&!event.origin.endsWith('.googleusercontent.com'))return;if(data.type==='ready')state('Googleデータを同期しています…');if(data.type==='snapshot'&&data.result){snapshot=data.result;connected=true;waiting?.resolve(snapshot);waiting=null;state('Googleデータを同期しました。接続画面は閉じられます。');}if(data.type==='error'){waiting?.reject(new Error(data.error||'Self Connectの処理に失敗しました。'));waiting=null;}}
  window.addEventListener('message',receive);
  async function connect(){channel=crypto.randomUUID();connected=false;const url=new URL(links.calendar);url.searchParams.set('view','personal-ai-bridge');url.searchParams.set('origin',location.origin);url.searchParams.set('channel',channel);popup=window.open(url.href,'personal-ai-self-connect','popup,width=500,height=620');if(!popup)throw new Error('ポップアップを許可して、もう一度Google接続を押してください。');state('Googleアカウントの接続を待っています…');return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{if(waiting){waiting=null;reject(new Error('Self Connectの応答がタイムアウトしました。'));}},45000);waiting={resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}};});}
  function request(method){if(!connected||!snapshot)return Promise.reject(new Error('表示設定からSelf Connectへ接続してください。'));if(method==='news')return Promise.resolve(snapshot.news);if(method==='snapshot')return Promise.resolve(snapshot);return Promise.reject(new Error('未対応のSelf Connect処理です。'));}
  function destroy(){window.removeEventListener('message',receive);waiting?.reject(new Error('画面を閉じました。'));waiting=null;}
  return {connect,request,destroy,isConnected:()=>connected,getSnapshot:()=>snapshot,url:links.calendar};
}
function read(){try{return JSON.parse(localStorage.getItem(storage)||'{}')||{};}catch{return {};}}
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function link(label,url){const a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
function weatherLabel(code){return code===0?'晴れ':code<=3?'曇り':code<50?'霧':code<70?'雨':code<80?'雪':code<95?'にわか雨':'雷雨';}
export function initDashboard({getMode,setMode,api,onPrompt,onStudio=()=>{},isSecret=()=>false}){
  let state=read(),selected='overview',revision=0,currentData={},renderTimer,googleSnapshot=null,remoState=null,environmentSnapshot=null,demo=false;
  const visible=key=>Object.hasOwn(labels,key)&&!(demo&&privateWidgets.includes(key));
  const selfConnect=createSelfConnectBridge(({connected,message,snapshot})=>{googleSnapshot=snapshot||googleSnapshot;const status=$('self-connect-status');if(status)status.textContent=message;const button=$('self-connect-button');if(button)button.textContent=connected?'Google再同期':'Google接続';if(!document.getElementById('dashboard')?.hidden)render();});
  const detached=new URLSearchParams(location.search).get('view')==='dashboard';
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('personal-ai-dashboard'):null;
  document.body.classList.toggle('dashboard-window',detached);
  const tabs=el('nav',undefined,'panel-tabs');tabs.setAttribute('aria-label','表示切替');
  const chatButton=el('button','対話');chatButton.type='button';chatButton.onclick=()=>show('dialogue');
  const dashButton=el('button','情報');dashButton.type='button';dashButton.onclick=()=>show(selected);
  const studioButton=el('button','創作');studioButton.type='button';studioButton.onclick=()=>show('studio');studioButton.hidden=detached;
  const detach=el('button','別画面 ↗');detach.type='button';detach.title='別ウィンドウを開き、縦モニターへ移動できます';detach.onclick=()=>{
    const url=new URL(location.href);url.searchParams.set('view','dashboard');url.searchParams.set('mode',getMode());
    const child=window.open(url.href,'personal-ai-dashboard','popup,width=720,height=1000');if(!child)$('notice').textContent='ポップアップを許可して「別画面」を押してください。';
  };
  const voice=el('button','音声');voice.type='button';voice.title='リアルタイム会話の開始／終了';voice.onclick=()=>$('mic-button').click();voice.hidden=detached;
  tabs.append(chatButton,dashButton,studioButton,voice,detach);document.querySelector('.chat-panel').prepend(tabs);
  const panel=el('section',undefined,'dashboard');panel.id='dashboard';panel.hidden=!detached;panel.setAttribute('aria-label','ダッシュボード');
  panel.innerHTML='<div class="dashboard-heading"><div><span class="section-label">LIVE / YOUR WORLD</span><h2 id="dashboard-title">JARVIS</h2></div><button id="dashboard-customize">表示設定</button></div><div class="dashboard-nav" id="dashboard-nav"></div><p id="dashboard-status" role="status"></p><div id="dashboard-cards" class="dashboard-cards"></div>';
  document.querySelector('.chat-panel').append(panel);
  const settings=el('section');settings.innerHTML='<hr><h3>ダッシュボード</h3><label for="weather-place">天気の地域</label><div class="inline-controls"><input id="weather-place" maxlength="80" placeholder="市区町村名（例：東京）"><button type="button" id="find-place">検索</button></div><div id="place-results"></div><p id="place-status"></p><h3>このモードの表示項目</h3><div id="widget-choices"></div><h3>呼びかけ</h3><label><input type="checkbox" id="wake-name" checked> 名前を呼んでAIを切り替える</label><p>会話中に「ジャービス」「ラファエル」「シエル」「カーディナル」「しおん」「アルテミス」「アビス」「カレッタ」と呼ぶと切り替わります。名前だけを呼ぶと、そのAIが担当の情報をひとこと報告します。</p><h3>サービス接続</h3><button type="button" id="self-connect-button" class="primary-button">Googleアカウントを追加</button><p id="self-connect-status">Self Connect経由でカレンダー、Tasks、Gmail概要、Googleニュースを利用できます。</p><p>アカウントごとにこのボタンを押してSelf Connectへログインすると統合されます。各アカウントで共有・表示できる全カレンダーを取得します。同期結果はE.D.E.N.のサーバーメモリに最大12時間保持され、再読み込みしても利用できます。</p><h3>Nature Remo</h3><p>初回だけ、Nature公式ページで発行したアクセストークンを入力します。接続確認後はこのPCに保存され、次回から自動接続します。</p><div class="inline-controls"><input id="nature-token" type="password" maxlength="1000" autocomplete="off" spellcheck="false" placeholder="アクセストークン"><button type="button" id="nature-connect" class="primary-button">接続する</button></div><p id="nature-status" role="status">接続状態を確認中…</p><p id="nature-official-link"></p><p class="muted">トークンはAIへの質問、画面、ログには含めません。freee・GAS自動編集は未接続です。</p>';
  $('settings').append(settings);
  $('nature-official-link').append(link('Nature公式トークン発行ページを開く ↗','https://home.nature.global/'));
  const engineSettings=el('section');engineSettings.innerHTML='<hr><h3>思考エンジン</h3><label for="settings-engine">接続先</label><select id="settings-engine"></select><label for="settings-model">ローカルモデル</label><select id="settings-model"></select>';$('settings').append(engineSettings);
  function mirrorEngines(){for(const [target,source] of [['settings-engine','engine'],['settings-model','local-model']]){const original=$(source),copy=$(target);copy.replaceChildren(...[...original.options].map(o=>o.cloneNode(true)));copy.value=original.value;copy.disabled=original.disabled;copy.onchange=()=>{original.value=copy.value;original.dispatchEvent(new Event('change'));};}}
  $('settings').addEventListener('toggle',mirrorEngines);mirrorEngines();
  $('wake-name').checked=state.wake!==false;$('wake-name').onchange=()=>save(s=>{s.wake=$('wake-name').checked;});
  $('self-connect-button').onclick=async()=>{const b=$('self-connect-button');b.disabled=true;try{const received=await selfConnect.connect(),stored=await api('googleSnapshot',{snapshot:received});googleSnapshot=stored.snapshot;$('self-connect-status').textContent=`Googleデータを同期しました。接続中: ${googleSnapshot?.connectedAccounts?.map(a=>a.displayName).join('、')||received.account?.displayName||'1アカウント'}`;render();}catch(e){$('self-connect-status').textContent=e.message;}finally{b.disabled=false;}};
  function openNatureSettings(){$('settings').showModal();requestAnimationFrame(()=>$('nature-token').focus());}
  $('nature-connect').onclick=async()=>{const button=$('nature-connect'),input=$('nature-token'),status=$('nature-status'),token=input.value.trim();if(!token){status.textContent='アクセストークンを入力してください。';input.focus();return;}button.disabled=true;status.textContent='Nature Remoへ接続確認中…';try{const result=await api('remoConnect',{token});input.value='';status.textContent=`接続済み · Remo ${result.deviceCount}台 · 家電 ${result.applianceCount}件`;render();}catch(e){status.textContent=e.message;}finally{input.value='';button.disabled=false;}};
  function save(change){state=read();change(state);try{localStorage.setItem(storage,JSON.stringify(state));}catch{$('dashboard-status').textContent='端末に保存できません。';}channel?.postMessage({type:'data'});}
  function widgets(){return (Array.isArray(state.widgets?.[getMode()])?state.widgets[getMode()]:defaults[getMode()]||defaults.jarvis).filter(k=>visible(k)&&k!=='overview');}
  function settingsChoices(){
    $('widget-choices').replaceChildren();for(const [key,name] of Object.entries(labels)){if(key==='overview'||!visible(key))continue;const l=el('label'),c=el('input');c.type='checkbox';c.checked=widgets().includes(key);c.onchange=()=>{save(s=>{s.widgets||={};s.widgets[getMode()]=[...$('widget-choices').querySelectorAll('input:checked')].map(i=>i.value);});render();};c.value=key;l.append(c,document.createTextNode(name));$('widget-choices').append(l);}
    $('place-status').textContent=state.location?.name||'地域は未設定です。';
  }
  $('dashboard-customize').onclick=()=>{settingsChoices();$('settings').showModal();};
  $('find-place').onclick=async()=>{
    $('find-place').disabled=true;$('place-status').textContent='地域を検索中…';$('place-results').replaceChildren();
    try{const d=await api('places',{query:$('weather-place').value.trim()});$('place-status').textContent=d.places.length?'表示する地域を選択してください。':'候補がありません。英字の地域名も試せます。';
      for(const place of d.places){const b=el('button',place.name);b.type='button';b.onclick=()=>{save(s=>{s.location=place;});$('place-results').replaceChildren();settingsChoices();render();};$('place-results').append(b);}
    }catch(e){$('place-status').textContent=e.message;}finally{$('find-place').disabled=false;}
  };
  function show(tab,broadcast=true){
    // v2.0: 「創作」はダッシュボードの項目ではなく、対話・情報と並ぶ3つ目の画面（studio-ui.mjs）。
    const dialogue=tab==='dialogue',studio=tab==='studio'&&!detached;if(!dialogue&&!studio&&(!Object.hasOwn(labels,tab)||tab==='studio'))return;
    if(isSecret()&&!dialogue&&!studio)return; // シークレット中は予定や家電などの個人情報の画面を開かない
    if(!dialogue&&!studio)selected=tab;document.body.classList.toggle('dashboard-open',!dialogue&&!studio);document.body.classList.toggle('studio-open',studio);panel.hidden=dialogue||studio;
    chatButton.setAttribute('aria-pressed',String(dialogue));dashButton.setAttribute('aria-pressed',String(!dialogue&&!studio));studioButton.setAttribute('aria-pressed',String(studio));
    if(!dialogue&&!studio)render();if(broadcast&&!studio)channel?.postMessage({type:'tab',tab});
  }
  const row=(parent,cls,...children)=>{const r=el('div',undefined,cls);r.append(...children);parent.append(r);return r;};
  function card(title){const section=el('article',undefined,'dashboard-card');section.append(el('h3',title));$('dashboard-cards').append(section);return section;}
  function note(parent,text){parent.append(el('p',text,'muted'));}
  function promptButton(parent,label,prompt){const b=el('button',label,'dashboard-action');b.onclick=()=>{if(detached){channel?.postMessage({type:'prompt',text:prompt});$('dashboard-status').textContent='メイン画面へ入力依頼を送信しました。メイン画面を開いて送信してください。';}else onPrompt(prompt);};parent.append(b);}
  function stamp(parent,text){parent.append(el('small',text,'data-stamp'));}
  async function load(parent,kind,args,draw,rev){try{const d=await api(kind,args);if(rev!==revision)return;currentData[kind]=d;draw(d);}catch(e){if(rev===revision)note(parent,e.message);}}
  function render(){
    if(panel.hidden)return;const rev=++revision;currentData={};if(!visible(selected))selected='overview';$('dashboard-title').textContent=(personaMeta[getMode()]?.name||'')+' — '+labels[selected];$('dashboard-cards').replaceChildren();$('dashboard-nav').replaceChildren();
    for(const key of ['overview',...new Set([...(defaults[getMode()]||[]),...widgets()])].filter(visible)){const b=el('button',labels[key]);b.setAttribute('aria-pressed',String(key===selected));b.onclick=()=>show(key);$('dashboard-nav').append(b);}
    const keys=selected==='overview'?widgets():[selected];
    if(!keys.length)note($('dashboard-cards'),'「表示設定」から項目を選択してください。');
    for(const key of keys){const c=card(labels[key]);
      if(key==='weather'){
        if(!state.location){note(c,'地域を設定すると気温・湿度・3日予報が表示されます。');const b=el('button','地域を設定');b.onclick=$('dashboard-customize').onclick;c.append(b);continue;}
        note(c,state.location.name);load(c,'weather',state.location,d=>{c.append(el('div',`${d.current.temperature_2m}°`,'metric'));note(c,`${weatherLabel(d.current.weather_code)} · 湿度 ${d.current.relative_humidity_2m}%`);d.daily.time.forEach((day,i)=>note(c,`${day.slice(5)}　${weatherLabel(d.daily.weather_code[i])}　${d.daily.temperature_2m_min[i]} / ${d.daily.temperature_2m_max[i]}°`));c.append(link('Open-Meteo',d.sourceUrl));stamp(c,`予報モデル値 ${d.current.time} / ${d.timezone}`);},rev);
      }else if(key==='tasks'){
        const tasks=Array.isArray(state.tasks)?state.tasks:[];const googleTasks=googleSnapshot?.tasks||[];stamp(c,googleTasks.length?'Google Tasks / Self Connect + この端末':'この端末のタスク · Google接続待ち');
        for(const task of googleTasks.slice(0,12)){const row=el('div',undefined,'task-row');row.append(el('span','○'),el('span',task.title));if(task.account)row.append(el('small',task.account));if(task.due)row.append(el('small',new Date(task.due).toLocaleDateString('ja-JP')));c.append(row);}
        for(const task of tasks){const row=el('label',undefined,'task-row'),check=el('input');check.type='checkbox';check.checked=!!task.done;check.onchange=()=>{save(s=>{const t=s.tasks?.find(t=>t.id===task.id);if(t)t.done=check.checked;});render();};row.append(check,el('span',task.text));const del=el('button','×');del.setAttribute('aria-label','タスクを削除');del.onclick=()=>{save(s=>{s.tasks=(s.tasks||[]).filter(t=>t.id!==task.id);});render();};row.append(del);c.append(row);}
        const form=el('form',undefined,'inline-controls'),input=el('input'),add=el('button','＋');input.placeholder='やることを追加';input.maxLength=200;input.setAttribute('aria-label','新しいタスク');add.type='submit';form.append(input,add);form.onsubmit=e=>{e.preventDefault();if(!input.value.trim())return;save(s=>{s.tasks=[...(s.tasks||[]),{id:crypto.randomUUID(),text:input.value.trim(),done:false}].slice(-100);});render();};c.append(form);
      }else if(key==='calendar'){
        if(googleSnapshot){const events=googleSnapshot.calendar?.events||[];if(!events.length)note(c,`今後7日間の予定はありません。参照カレンダー: ${googleSnapshot.calendar?.visibleCalendarCount||0}件`);for(const event of events){const row=el('div',undefined,'calendar-event'),when=el('time',new Date(event.start).toLocaleString('ja-JP',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit'}));when.dateTime=event.start;row.append(when,el('span',event.title));if(event.account)row.append(el('small',event.account));if(event.calendar)row.append(el('small',event.calendar));if(event.location)row.append(el('small',event.location));c.append(row);}stamp(c,`Self Connect / GAS · ${googleSnapshot.connectedAccounts?.length||1}アカウント · ${googleSnapshot.calendar?.visibleCalendarCount||0}カレンダー`);}
        else{note(c,'Google接続後はSelf Connectから直接取得します。未接続時はCodexコネクタを使用します。');load(c,'calendar',{},d=>{c.querySelectorAll('p').forEach(p=>p.remove());if(!d.events.length)note(c,'今後7日間の予定はありません。');for(const event of d.events){const row=el('div',undefined,'calendar-event');const when=el('time',new Date(event.start).toLocaleString('ja-JP',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit'}));when.dateTime=event.start;row.append(when,event.url?link(event.summary,event.url):el('span',event.summary));if(event.location)row.append(el('small',event.location));c.append(row);}stamp(c,`読取専用 · ${d.source} · ${new Date(d.at).toLocaleTimeString('ja-JP')}`);},rev);}c.append(link('Self Connect（Google連携）を開く ↗',links.calendar),link('Google Calendarを開く ↗','https://calendar.google.com/'));
      }else if(key==='home'){
        c.append(link('OmniEnvironmentを開く ↗',environmentUrl));const envButton=el('button','環境ログをE.D.E.N.に同期','dashboard-action');envButton.onclick=async()=>{envButton.disabled=true;try{environmentSnapshot=(await api('environmentSnapshot',{snapshot:await connectEnvironment()})).snapshot;$('dashboard-status').textContent='環境ログを同期しました。';render();}catch(e){$('dashboard-status').textContent=e.message;}finally{envButton.disabled=false;}};c.append(envButton);if(environmentSnapshot){for(const s of environmentSnapshot.sensors)note(c,`${s.name} · ${s.latest?.temperature??'未取得'}°C / ${s.latest?.humidity??'未取得'}% / 照度 ${s.latest?.illumination??'未取得'}`);stamp(c,'環境ログ取得 '+environmentSnapshot.generatedAt);promptButton(c,'環境の推移を相談する','同期した環境ログで、寝室とリビングの温度・湿度の変化を教えて。記録期間と更新時刻も示して。');}
        load(c,'remo',{},d=>{remoState=d;if(!d.connected){note(c,'Nature Remo · 未接続');note(c,'初回だけアクセストークンを登録すると、次回から自動接続します。');const b=el('button','Nature Remoを接続','dashboard-action');b.type='button';b.onclick=openNatureSettings;c.append(b);return;}
          for(const device of d.devices){const temp=device.events?.te,humidity=device.events?.hu,illumination=device.events?.il;note(c,`${device.name} · ${temp?temp.val+'°':'温度未取得'} / ${humidity?humidity.val+'%':'湿度未取得'} / ${illumination?'照度 '+illumination.val:'照度未取得'}`);const observed=[temp,humidity,illumination].filter(Boolean).map(x=>x.created_at).sort().at(-1);if(observed)stamp(c,`観測 ${observed}`);}
          c.append(link('環境履歴をGoogleスプレッドシートで開く ↗',links.environmentMonitor));for(const a of d.appliances){note(c,a.name);for(const s of a.signals){const b=el('button',s.name,'dashboard-action');b.onclick=async()=>{b.disabled=true;try{const result=await api('signal',{id:s.id});$('dashboard-status').textContent=result.message;}catch(e){$('dashboard-status').textContent=e.message;}finally{b.disabled=false;}};c.append(b);}const preferred=a.controls?.filter(x=>['power','on','off','mute','vol-up','vol-down','ch-up','ch-down','select-input-src'].includes(x.action))||[];for(const control of preferred){const labels={power:'電源（オン／オフ）',on:'オン',off:'オフ',mute:'消音','vol-up':'音量＋','vol-down':'音量－','ch-up':'チャンネル＋','ch-down':'チャンネル－','select-input-src':'入力切替'};const b=el('button',labels[control.action]||control.label,'dashboard-action');b.onclick=async()=>{b.disabled=true;try{const result=await api('applianceAction',{applianceId:a.id,action:control.action});$('dashboard-status').textContent=result.message;}catch(e){$('dashboard-status').textContent=e.message;}finally{b.disabled=false;}};c.append(b);}if(a.aircon){const s=a.aircon.settings;if(s)note(c,`${s.power==='off'?'停止中':'運転中'} · ${({cool:'冷房',warm:'暖房',dry:'除湿',blow:'送風',auto:'自動'})[s.mode]||s.mode||'-'}${s.temp?' '+s.temp+'°':''}（最後に送った設定）`);const acButtons=[['運転',{power:'on'}],['停止',{power:'off'}],...[['cool','冷房'],['warm','暖房'],['dry','除湿']].filter(([m])=>a.aircon.modes[m]).map(([m,label])=>[label,{power:'on',mode:m}]),['温度－',{power:'on',tempDelta:-1}],['温度＋',{power:'on',tempDelta:1}]];for(const [label,request] of acButtons){const b=el('button',label,'dashboard-action');b.onclick=async()=>{b.disabled=true;try{const result=await api('airconAction',{applianceId:a.id,...request});$('dashboard-status').textContent=result.message;remoState=null;render();}catch(e){$('dashboard-status').textContent=e.message;}finally{b.disabled=false;}};c.append(b);}}
          if(!a.signals.length&&!preferred.length&&!a.aircon)note(c,'この家電の専用操作は未対応。Natureアプリをご利用ください。');}stamp(c,'テレビの電源はトグル信号です。赤外線の送信受付後、実機の状態をご確認ください。');},rev);
      }else if(key==='markets'){
        load(c,'markets',{},d=>{if(d.eth.length){const last=d.eth.at(-1);c.append(el('div','$'+last.close.toLocaleString(),'metric'));note(c,'ETH / USD · 1時間足終値');const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 300 80');svg.setAttribute('role','img');svg.setAttribute('aria-label','ETH USD 過去24時間の終値推移');const line=document.createElementNS(svg.namespaceURI,'polyline'),values=d.eth.map(p=>p.close),min=Math.min(...values),range=Math.max(1,Math.max(...values)-min);line.setAttribute('points',values.map((v,i)=>`${i*300/Math.max(1,values.length-1)},${72-(v-min)/range*64}`).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');svg.append(line);c.append(svg,link('Coinbase','https://exchange.coinbase.com/trade/ETH-USD'));stamp(c,new Date(last.time*1000).toLocaleString('ja-JP'));}
          for(const f of d.fx)note(c,`1 USD = ${f.rate} ${f.quote} · ${f.date}`);c.append(link('Frankfurter / ECB 日次参考値','https://frankfurter.dev/'));for(const error of d.errors)note(c,error);stamp(c,'要確認：取引価格ではありません。株価データは未接続。');c.append(link('株価をGoogle Financeで見る ↗','https://www.google.com/finance/'));},rev);
      }else if(key==='news'){
        if(googleSnapshot?.news?.items?.length){for(const item of googleSnapshot.news.items.slice(0,8)){const row=el('div',undefined,'news-item');row.append(link(item.title,item.url));row.append(el('small',[item.publisher,new Date(item.publishedAt).toLocaleString('ja-JP')].filter(Boolean).join(' · ')));c.append(row);}stamp(c,'Google News RSS · GAS 10分キャッシュ');}else note(c,'表示設定の「Googleアカウントを追加」で、GASからGoogleニュースを取得できます。');c.append(link('NHKニュース ↗','https://news.web.nhk/newsweb/'));promptButton(c,'最新ニュースを分析する','ダッシュボードに表示された最新ニュースから、重要な3件と理由を短く教えて。');
      }else if(key==='brief'||key==='artemis'){
        // 報告: 起こしたときに話す内容と同じもの。Artemisの項目は、アルテミス（発信）／カーディナル（運用）の視点の報告を出す。
        const who=key==='artemis'?(getMode()==='artemis'?'artemis':'cardinal'):getMode();
        load(c,'brief',{mode:who,location:state.location||null,tasks:state.tasks||[]},d=>{note(c,d.text);for(const item of d.items)row(c,'brief-row',el('span',item.label),el('b',item.value));stamp(c,`${personaMeta[who]?.jp||''} · ${new Date(d.at).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})}`);
          if(key==='artemis'){promptButton(c,'運用の現在地を聞く','運用の現在地を報告して。止まっているものと判断待ちを分けて。');promptButton(c,'今日の作業を記事にする','今日やった作業を記事にしたい。芯になる出来事を聞き出して。');}},rev);
      }else if(key==='watchlist'){
        const query=typeof state.watch==='string'&&state.watch.trim()?state.watch:defaultWatch;
        load(c,'quotes',{query},d=>{for(const q of d.quotes||[]){if(q.error){row(c,'quote-row',el('span',q.name),el('small','取得できませんでした'));continue;}const change=Number.isFinite(q.changePercent)?`${q.changePercent>0?'+':''}${q.changePercent}%`:'';const r=row(c,'quote-row',q.googleFinance?link(q.name,q.googleFinance):el('span',q.name),el('b',q.price.toLocaleString('ja-JP',{maximumFractionDigits:2})),el('em',change));r.classList.toggle('up',q.changePercent>0);r.classList.toggle('down',q.changePercent<0);}
          stamp(c,(d.stale?`前回の値（${new Date(d.cachedAt).toLocaleString('ja-JP')}） · `:'')+'Yahoo Finance · 遅延を含む参考値');},rev);
        const form=el('form',undefined,'inline-controls'),input=el('input'),save_=el('button','更新');input.value=query;input.maxLength=200;input.setAttribute('aria-label','表示する銘柄（名前・証券コード・ティッカー）');input.placeholder='例：日経平均 トヨタ 7203 NVIDIA ドル円';save_.type='submit';form.append(input,save_);form.onsubmit=e=>{e.preventDefault();save(s=>{s.watch=input.value.trim().slice(0,200);});render();};c.append(form);
        promptButton(c,'この値動きを解説してもらう',`${query} の今の値と前日比を見て、気になる動きを短く解説して。`);
      }else if(key==='omni'){
        note(c,'Omniシリーズの入口。E.D.E.N.の記憶は共有脳へ写され、OmniのBrainや他のAIからも読めます。');
        for(const [name,url] of [...omniLinks,...(Array.isArray(state.omniLinks)?state.omniLinks:[])])c.append(link(name+' ↗',url));
        const form=el('form',undefined,'inline-controls'),name=el('input'),url=el('input'),add=el('button','追加');name.placeholder='名前';name.maxLength=40;url.placeholder='https://…';url.type='url';url.maxLength=300;add.type='submit';form.append(name,url,add);
        form.onsubmit=e=>{e.preventDefault();if(!name.value.trim()||!/^https:\/\//.test(url.value))return;save(s=>{s.omniLinks=[...(s.omniLinks||[]),[name.value.trim(),url.value.trim()]].slice(-12);});render();};c.append(form);
        if(state.omniLinks?.length){const clear=el('button','追加した入口を消す','dashboard-action');clear.onclick=()=>{save(s=>{delete s.omniLinks;});render();};c.append(clear);}
      }else if(key==='workspaceProject'){
        note(c,'しおん / プロジェクトの相談窓口');note(c,'記憶はプロジェクトの区画に分けて保存し、Project Artemis には渡しません。');
        promptButton(c,'今週の発信を考える','今週のSNS発信の案を3つ出して。季節と天気も踏まえて。');promptButton(c,'商品の紹介文を作る','プロジェクトの商品紹介文を一緒に作りたい。まず誰に届けたいかを聞いて。');promptButton(c,'次の一手を整理する','プロジェクトの入口資料を見て、次の一手を3つ、理由つきで整理して。');
      }else if(key==='studio'){
        note(c,'画像・コミック・小説と挿絵・動画を、PCの中だけで作ります。');
        for(const [label,type] of [['画像を作る','image'],['コミックを作る','comic'],['小説と挿絵を作る','novel'],['動画を作る','video']]){const b=el('button',label,'dashboard-action');b.onclick=()=>onStudio(type);c.append(b);}
      }else if(key==='workspace'){
        note(c,'OmniHub / GAS・経営の作業入口');c.append(link('OmniHub カタログを開く ↗',links.omnihub),link('freeeを開く ↗','https://secure.freee.co.jp/'));note(c,'OmniHubはGoogle Workspaceアカウントで開きます。データ読込・編集エージェントは未接続です。');
        promptButton(c,'改修依頼を整理する','GAS改修の要件・対象・期待動作・検証方法を整理したい。まず対象システムと変更内容を聞いて。実装済みとは言わず、Codexへ渡せる依頼書にまとめて。');promptButton(c,'マニュアルを作る','操作マニュアルとマインドマップの構成を作りたい。対象と資料を一つずつ確認して。');
      }else if(key==='strategy'){
        note(c,'CIEL / マスターの参謀');note(c,'ラファエルと同じ会話履歴・マスター情報を引き継ぎます。');promptButton(c,'今日の優先順位を決める','私が共有した目標と会話を踏まえて今日の優先順位を一緒に決めて。不足情報は一つずつ確認して。');promptButton(c,'経営資源と新技術を照合','最新技術と競合を調査し、私の経営資源との組み合わせを検討したい。まず業界と資源の情報を確認して。未接続の資料を読んだとは言わないで。');
      }
    }
  }
  function syncMode(next){if(!isPersona(next)||next===getMode())return;setMode(next,false);if(getMode()!==next)channel?.postMessage({type:'mode',mode:getMode()});settingsChoices();render();}
  channel?.addEventListener('message',e=>{const d=e.data;if(d?.type==='mode')syncMode(d.mode);if(d?.type==='tab'&&detached&&d.tab!=='dialogue')show(d.tab,false);if(d?.type==='data'){state=read();settingsChoices();render();}if(d?.type==='prompt'&&!detached&&typeof d.text==='string'&&d.text.length<6000)onPrompt(d.text);});
  window.addEventListener('storage',e=>{if(e.key===storage){state=read();settingsChoices();render();}});
  renderTimer=setInterval(()=>{if(!document.hidden&&!panel.hidden)render();},300000);
  api('environmentSnapshotGet').then(result=>{if(result.snapshot){environmentSnapshot=result.snapshot;if(!panel.hidden)render();}}).catch(()=>{});
  window.addEventListener('pagehide',()=>{clearInterval(renderTimer);channel?.close();selfConnect.destroy();},{once:true});
  settingsChoices();show(detached?'overview':'dialogue',false);
  api('googleSnapshotGet').then(result=>{if(!result.snapshot)return;googleSnapshot=result.snapshot;const names=googleSnapshot.connectedAccounts?.map(a=>a.displayName).filter(Boolean)||[];$('self-connect-status').textContent=`Google接続済み: ${names.join('、')||'1アカウント'}。必要なら別アカウントを追加できます。`;render();}).catch(()=>{});
  api('connections').then(result=>{$('nature-status').textContent=result.remo?'接続済み · 起動時に自動接続します。':'未接続 · 初回だけトークンを登録してください。';}).catch(()=>{$('nature-status').textContent='接続状態を確認できませんでした。';});
  async function operateAppliance(command){
    const d=remoState?.connected?remoState:await api('remo');remoState=d;
    if(!d.connected)return {handled:true,message:'Nature Remoが未接続です。表示設定から接続してください。'};
    const candidates=d.appliances.filter(a=>a.name===command.target||(command.target==='テレビ'&&a.type==='TV')||((command.target==='照明'||command.target==='ライト')&&a.type==='LIGHT'));
    const appliance=d.appliances.find(a=>a.name===command.target)||(candidates.length===1?candidates[0]:null);
    if(!appliance)return {handled:true,message:candidates.length>1?`対象が複数あります。${candidates.map(a=>a.name).join('、')}のどれかを名前で指定してください。`:`${command.target}はNature Remoに見つかりません。`};
    const action=appliance.type==='TV'?'power':command.action;
    if(!appliance.controls?.some(c=>c.action===action))return {handled:true,message:`${appliance.name}では、その操作を利用できません。`};
    const result=await api('applianceAction',{applianceId:appliance.id,action});
    return {handled:true,message:result.message};
  }
  async function operateAircon(command){
    const d=await api('remo');remoState=d;
    if(!d.connected)return {handled:true,message:'Nature Remoが未接続です。表示設定から接続してください。'};
    const units=d.appliances.filter(a=>a.type==='AC');
    if(!units.length)return {handled:true,message:'Nature Remoにエアコンが登録されていません。'};
    const room=command.target.replace(/(?:エアコン|クーラー)$/,'');
    const inRoom=room?units.filter(a=>a.name.includes(room)):[];
    const appliance=units.find(a=>a.name===command.target)||(inRoom.length===1?inRoom[0]:null)||(!inRoom.length?(units.find(a=>a.name==='エアコン')||(units.length===1?units[0]:null)):null);
    if(!appliance)return {handled:true,message:`エアコンが複数あります。${(inRoom.length?inRoom:units).map(a=>a.name).join('、')}のどれかを指定してください。`};
    const {target,...request}=command;
    const result=await api('airconAction',{applianceId:appliance.id,...request});
    return {handled:true,message:result.message};
  }
  return {show,operateAppliance,operateAircon,setDemo:value=>{if(demo!==value){demo=value;settingsChoices();render();}},wakeEnabled:()=>state.wake!==false,modeChanged:()=>{settingsChoices();render();channel?.postMessage({type:'mode',mode:getMode()});},snapshot:()=>({location:state.location,tasks:state.tasks||[],google:googleSnapshot,environment:environmentSnapshot})};
}
