import {spawn} from 'node:child_process';

// Fixed upstream endpoints only. Credentials stay on the server, never in model context.
const cache = new Map();
async function cached(key, ttl, load) {
  const old=cache.get(key); if(old && old.expires>Date.now())return old.promise;
  const promise=load().catch(error=>{cache.delete(key);throw error;});
  cache.set(key,{expires:Date.now()+ttl,promise});
  if(cache.size>100)cache.delete(cache.keys().next().value);
  return promise;
}
async function upstream(url, options={}) {
  const r=await fetch(url,{...options,signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error(`データ提供元が応答できません（HTTP ${r.status}）。`);
  return r.json();
}
export function coordinates(body) {
  if(typeof body.lat!=='number'||typeof body.lon!=='number'||!Number.isFinite(body.lat)||!Number.isFinite(body.lon)||Math.abs(body.lat)>90||Math.abs(body.lon)>180)throw Error('地域を設定してください。');
  return {lat:Math.round(body.lat*1000)/1000,lon:Math.round(body.lon*1000)/1000};
}
export function validNatureToken(token) {
  return typeof token==='string'&&token===token.trim()&&/^[\x21-\x7e]{20,1000}$/.test(token);
}
function persistNatureToken(token) {
  return new Promise((resolve,reject)=>{
    const command=`$token=[Console]::In.ReadToEnd(); [Environment]::SetEnvironmentVariable('EDEN_PUBLIC_REMO_TOKEN',$token,'User')`;
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,stdio:['pipe','ignore','pipe']});
    let error='';child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{error+=chunk.slice(0,1000);});
    child.once('error',()=>reject(new Error('この端末へ接続情報を保存できませんでした。')));
    child.once('close',code=>code===0?resolve():reject(new Error(error.trim()||'この端末へ接続情報を保存できませんでした。')));
    child.stdin.end(token);
  });
}
export async function serviceData(kind,body={}) {
  if(kind==='environment') {
    const state=await serviceData('remo');
    return {connected:state.connected,source:'Nature Remo',at:state.at||new Date().toISOString(),sensors:(state.devices||[]).map(d=>({name:d.name,temperature:d.events?.te?.val??null,humidity:d.events?.hu?.val??null,illumination:d.events?.il?.val??null,observations:{temperature:d.events?.te?.created_at||null,humidity:d.events?.hu?.created_at||null,illumination:d.events?.il?.created_at||null}}))};
  }
  if(kind==='connections')return {remo:!!process.env.EDEN_PUBLIC_REMO_TOKEN,google:false,freee:false,agent:false};
  if(kind==='remoConnect'){
    const token=typeof body.token==='string'?body.token.trim():'';
    if(!validNatureToken(token))throw Error('Nature Remoのアクセストークンを正しく入力してください。');
    const headers={Authorization:`Bearer ${token}`};
    let devices,appliances;
    try{[devices,appliances]=await Promise.all([upstream('https://api.nature.global/1/devices',{headers}),upstream('https://api.nature.global/1/appliances',{headers})]);}
    catch{throw Error('Nature Remoへ接続できませんでした。トークンとインターネット接続を確認してください。');}
    await persistNatureToken(token);
    process.env.EDEN_PUBLIC_REMO_TOKEN=token;cache.delete('remo');
    return {connected:true,deviceCount:Array.isArray(devices)?devices.length:0,applianceCount:Array.isArray(appliances)?appliances.length:0};
  }
  if(kind==='places'){
    if(typeof body.query!=='string'||body.query.trim().length<2||body.query.length>80)throw Error('地域名を2〜80文字で入力してください。');
    const data=await cached('place:'+body.query,3600000,()=>upstream('https://geocoding-api.open-meteo.com/v1/search?count=5&language=ja&name='+encodeURIComponent(body.query)));
    return {places:(data.results||[]).map(p=>({name:[p.name,p.admin1,p.country].filter(Boolean).join(' / '),lat:p.latitude,lon:p.longitude}))};
  }
  if(kind==='weather'){
    const {lat,lon}=coordinates(body);
    return cached(`weather:${lat}:${lon}`,600000,async()=>{
      const d=await upstream(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&forecast_days=3&timezone=auto`);
      return {current:d.current,daily:d.daily,timezone:d.timezone,source:'Open-Meteo',sourceUrl:'https://open-meteo.com/',at:new Date().toISOString()};
    });
  }
  if(kind==='markets')return cached('markets',300000,async()=>{
    const [eth,fx]=await Promise.allSettled([
      upstream('https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=3600'),
      upstream('https://api.frankfurter.dev/v2/rates?base=USD&quotes=JPY,EUR&providers=ECB')
    ]);
    return {eth:eth.status==='fulfilled'&&Array.isArray(eth.value)?eth.value.filter(x=>Array.isArray(x)&&Number.isFinite(x[4])).sort((a,b)=>a[0]-b[0]).slice(-24).map(x=>({time:x[0],close:x[4]})):[],fx:fx.status==='fulfilled'?fx.value:[],errors:[eth,fx].map((r,i)=>r.status==='rejected'?`${i?'為替':'ETH'}: ${r.reason.message}`:null).filter(Boolean),at:new Date().toISOString()};
  });
  if(kind==='remo') {
    if(!process.env.EDEN_PUBLIC_REMO_TOKEN)return {connected:false};
    return cached('remo',60000,async()=>{
      const headers={Authorization:`Bearer ${process.env.EDEN_PUBLIC_REMO_TOKEN}`};
      const [devices,appliances]=await Promise.all([upstream('https://api.nature.global/1/devices',{headers}),upstream('https://api.nature.global/1/appliances',{headers})]);
      return {connected:true,at:new Date().toISOString(),devices:devices.map(d=>({name:d.name,events:d.newest_events})),appliances:appliances.map(a=>({
        id:a.id,name:a.nickname,type:a.type,settings:a.settings,
        signals:(a.signals||[]).map(s=>({id:s.id,name:s.name})),
        controls:(a.type==='TV'?a.tv?.buttons:a.type==='LIGHT'?a.light?.buttons:[])
          ?.filter(button=>button&&typeof button.name==='string'&&button.name)
          .map(button=>({action:button.name,label:button.label||button.name}))||[],
        ...(a.type==='AC'?{aircon:airconModel(a)}:{})
      }))};
    });
  }
  if(kind==='signal'){
    if(typeof body.id!=='string'||body.id.length>100)throw Error('信号を選択してください。');
    const state=await serviceData('remo');
    if(!state.connected||!state.appliances.some(a=>a.signals.some(s=>s.id===body.id)))throw Error('登録済みの信号ではありません。');
    // Only an explicit button action invokes this route; no text/LLM inference controls appliances.
    await upstream('https://api.nature.global/1/signals/'+encodeURIComponent(body.id)+'/send',{method:'POST',headers:{Authorization:`Bearer ${process.env.EDEN_PUBLIC_REMO_TOKEN}`}});
    return {sent:true,message:'赤外線送信を受け付けました。実際の家電の状態をご確認ください。'};
  }
  if(kind==='applianceAction'){
    if(typeof body.applianceId!=='string'||body.applianceId.length>100||typeof body.action!=='string'||body.action.length>80)throw Error('家電と操作を選択してください。');
    const state=await serviceData('remo'),appliance=state.connected&&state.appliances.find(a=>a.id===body.applianceId);
    const endpoint=appliance?.type==='TV'?'tv':appliance?.type==='LIGHT'?'light':null;
    if(!endpoint||!appliance.controls.some(control=>control.action===body.action))throw Error('この家電で利用できない操作です。');
    const form=new URLSearchParams({button:body.action});
    await upstream(`https://api.nature.global/1/appliances/${encodeURIComponent(appliance.id)}/${endpoint}`,{method:'POST',headers:{Authorization:`Bearer ${process.env.EDEN_PUBLIC_REMO_TOKEN}`,'Content-Type':'application/x-www-form-urlencoded'},body:form});
    return {sent:true,appliance:appliance.name,action:body.action,message:`${appliance.name}へ操作信号を送りました。実機の状態をご確認ください。`};
  }
  if(kind==='quotes'){
    const symbols=quoteSymbols(typeof body.query==='string'?body.query.slice(0,300):'');
    if(!symbols.length)return {quotes:[],note:'銘柄を特定できませんでした。'};
    const quotes=await Promise.all(symbols.map(s=>cached('quote:'+s.symbol,60000,async()=>{
      const d=await upstream(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.symbol)}?range=1d&interval=5m`,{headers:{'User-Agent':'Mozilla/5.0'}});
      const m=d.chart?.result?.[0]?.meta;if(!m||!Number.isFinite(m.regularMarketPrice))throw Error('価格なし');
      const previous=m.chartPreviousClose??m.previousClose;
      return {name:s.name||m.longName||m.shortName||s.symbol,symbol:s.symbol,price:m.regularMarketPrice,previousClose:previous,changePercent:Number.isFinite(previous)&&previous?Math.round((m.regularMarketPrice/previous-1)*10000)/100:null,currency:m.currency,marketTime:m.regularMarketTime?new Date(m.regularMarketTime*1000).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}):'',googleFinance:s.google?`https://www.google.com/finance/quote/${s.google}`:'https://www.google.com/finance/'};
    }).catch(e=>({name:s.name||s.symbol,symbol:s.symbol,error:e.message}))));
    return {quotes,source:'Yahoo Finance chart API（取引所の遅延を含む参考値）',at:new Date().toISOString()};
  }
  if(kind==='news'){
    const query=typeof body.query==='string'?body.query.replace(/(?:の)?(?:最新|今日|きょう)?(?:の)?ニュース(?:を|は)?.*$/,'').replace(/[?？。！!]/g,'').trim().slice(0,80):'';
    const url=query?`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ja&gl=JP&ceid=JP:ja`:'https://news.google.com/rss?hl=ja&gl=JP&ceid=JP:ja';
    return cached('news:'+query,600000,async()=>{
      const r=await fetch(url,{signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error(`Googleニュースが応答できません（HTTP ${r.status}）。`);
      const xml=await r.text(),decode=s=>s.replace(/<!\[CDATA\[|\]\]>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
      const items=[...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0,8).map(([,item])=>({title:decode(item.match(/<title>([\s\S]*?)<\/title>/)?.[1]||''),url:decode(item.match(/<link>([\s\S]*?)<\/link>/)?.[1]||''),publishedAt:item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]||'',publisher:decode(item.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1]||'')})).filter(i=>i.title);
      return {query:query||'トップニュース',items,source:'Google News RSS',at:new Date().toISOString()};
    });
  }
  if(kind==='airconAction'){
    if(typeof body.applianceId!=='string'||body.applianceId.length>100)throw Error('エアコンを選択してください。');
    const state=await serviceData('remo'),appliance=state.connected&&state.appliances.find(a=>a.id===body.applianceId&&a.type==='AC');
    if(!appliance)throw Error('登録済みのエアコンではありません。');
    const {form,summary}=airconRequest(appliance.aircon,body);
    const next=await upstream(`https://api.nature.global/1/appliances/${encodeURIComponent(appliance.id)}/aircon_settings`,{method:'POST',headers:{Authorization:`Bearer ${process.env.EDEN_PUBLIC_REMO_TOKEN}`,'Content-Type':'application/x-www-form-urlencoded'},body:form});
    cache.delete('remo');
    return {sent:true,appliance:appliance.name,settings:next,message:`${appliance.name}を${summary}。`};
  }
  throw Error('未対応のデータ種別です。');
}
// Name → Yahoo symbol (+ Google Finance id for links). Numeric codes and US tickers are resolved separately.
const knownQuotes=[
  [/日経平均|日経225|日経/,'^N225','日経平均','NI225:INDEXNIKKEI'],[/TOPIX|トピックス/i,'1306.T','TOPIX連動ETF（1306）','1306:TYO'],
  [/ダウ/,'^DJI','NYダウ','.DJI:INDEXDJX'],[/S&P ?500|エスアンドピー/i,'^GSPC','S&P500','.INX:INDEXSP'],[/ナスダック|NASDAQ/i,'^IXIC','ナスダック総合','.IXIC:INDEXNASDAQ'],
  [/ドル円|米ドル|円相場|為替/,'JPY=X','米ドル/円','USD-JPY'],[/ユーロ円|ユーロ/,'EURJPY=X','ユーロ/円','EUR-JPY'],
  [/ビットコイン|BTC/i,'BTC-USD','ビットコイン','BTC-USD'],[/金価格|ゴールド|金先物/,'GC=F','金先物',''],[/原油|WTI/,'CL=F','WTI原油先物',''],
  [/ソフトバンクグループ|ソフトバンクG|SBG/,'9984.T','ソフトバンクグループ','9984:TYO'],[/トヨタ/,'7203.T','トヨタ自動車','7203:TYO'],[/ソニー/,'6758.T','ソニーグループ','6758:TYO'],
  [/任天堂/,'7974.T','任天堂','7974:TYO'],[/三菱UFJ|MUFG/,'8306.T','三菱UFJ FG','8306:TYO'],[/キーエンス/,'6861.T','キーエンス','6861:TYO'],
  [/東京エレクトロン|東エレク/,'8035.T','東京エレクトロン','8035:TYO'],[/ファーストリテイリング|ユニクロ/,'9983.T','ファーストリテイリング','9983:TYO'],
  [/日立/,'6501.T','日立製作所','6501:TYO'],[/三菱商事/,'8058.T','三菱商事','8058:TYO'],[/NTT/,'9432.T','NTT','9432:TYO'],[/KDDI/,'9433.T','KDDI','9433:TYO'],
  [/NVIDIA|エヌビディア/i,'NVDA','NVIDIA','NVDA:NASDAQ'],[/アップル|Apple/i,'AAPL','Apple','AAPL:NASDAQ'],[/マイクロソフト|Microsoft/i,'MSFT','Microsoft','MSFT:NASDAQ'],
  [/テスラ|Tesla/i,'TSLA','Tesla','TSLA:NASDAQ'],[/アマゾン|Amazon/i,'AMZN','Amazon','AMZN:NASDAQ'],[/グーグル|アルファベット|Alphabet/i,'GOOGL','Alphabet','GOOGL:NASDAQ'],[/メタ|Meta/,'META','Meta','META:NASDAQ']
];
export function quoteSymbols(text){
  const t=text.normalize('NFKC'),found=[];
  for(const [pattern,symbol,name,google] of knownQuotes)if(pattern.test(t)&&!found.some(f=>f.symbol===symbol))found.push({symbol,name,google});
  if(/株|銘柄|証券コード|コード/.test(t))for(const [,code] of t.matchAll(/(?<![\d.])(\d{4})(?![\d年月日.])/g))if(!found.some(f=>f.symbol===code+'.T'))found.push({symbol:code+'.T',name:'',google:code+':TYO'});
  if(/株|ティッカー|ticker/i.test(t))for(const [,ticker] of t.matchAll(/\b([A-Z]{2,5})\b/g))if(!['ETF','NTT','KDDI','SBG','MUFG','BTC','ETH','USD','JPY','WTI','TOPIX'].includes(ticker)&&!found.some(f=>f.symbol===ticker))found.push({symbol:ticker,name:'',google:''});
  return found.slice(0,6);
}
const airconModeNames={cool:'冷房',warm:'暖房',dry:'除湿',blow:'送風',auto:'自動'};
function airconModel(a){
  const modes=a.aircon?.range?.modes||{};
  return {modes:Object.fromEntries(Object.entries(modes).map(([name,range])=>[name,{temps:(range.temp||[]).filter(Boolean),volumes:(range.vol||[]).filter(Boolean)}])),settings:a.settings?{power:a.settings.button==='power-off'?'off':'on',mode:a.settings.mode||'',temp:a.settings.temp||'',volume:a.settings.vol||''}:null};
}
// Builds a Nature aircon_settings form from an explicit request, clamped to the appliance's registered range.
export function airconRequest(model,body){
  if(body.power==='off')return {form:new URLSearchParams({button:'power-off'}),summary:'停止しました'};
  if(body.power!=='on')throw Error('エアコンの操作を指定してください。');
  const current=model?.settings||{},modes=model?.modes||{};
  const mode=body.mode??current.mode;
  if(body.mode!==undefined&&!Object.hasOwn(modes,body.mode))throw Error(`このエアコンは${airconModeNames[body.mode]||'その'}運転に対応していません。`);
  const temps=modes[mode]?.temps||[];
  const form=new URLSearchParams({button:''});
  if(body.mode!==undefined)form.set('operation_mode',mode);
  let temp;
  if(body.temp!==undefined||body.tempDelta!==undefined){
    if(!temps.length||temps.some(t=>/^[-+]?0$|^-/.test(t)))throw Error(`${airconModeNames[mode]||'現在の'}運転では温度を指定できません。冷房・暖房などと一緒に指定してください。`);
    const base=body.temp!==undefined?Number(body.temp):Number(current.temp)+Number(body.tempDelta);
    if(!Number.isFinite(base))throw Error('現在の設定温度が不明です。「25度にして」のように指定してください。');
    temp=temps.reduce((best,t)=>Math.abs(Number(t)-base)<Math.abs(Number(best)-base)?t:best,temps[0]);
    form.set('temperature',temp);
  }
  const summary=[body.mode!==undefined?airconModeNames[mode]||mode:'',temp?`${temp}度`:''].filter(Boolean).join(' ');
  return {form,summary:summary?`${summary}で運転しました`:'運転しました'};
}
