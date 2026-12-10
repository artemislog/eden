import {executionPlan} from './workspace-contract.mjs';
const $=id=>document.getElementById(id);
let state, token, pending=false;
const labels={purpose:'目的',decision:'決定',task:'タスク',artifact:'成果物'};
const status=text=>{$('status').textContent=text;};
async function api(path,body) {
  const res=await fetch(path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-session-token':token},...(body?{body:JSON.stringify(body)}:{})});
  const data=await res.json();if(!res.ok)throw Error(data.error);return data;
}
function render(){
  $('messages').replaceChildren(...state.messages.map(m=>{const n=document.createElement('div');n.className=`message ${m.role}`;n.textContent=(m.role==='user'?'あなた\n':'E.D.E.N.\n')+m.text;return n;}));
  $('entries').replaceChildren(...state.entries.map(e=>{const n=document.createElement('li'),label=document.createElement('strong'),text=document.createElement('p'),remove=document.createElement('button');label.textContent=labels[e.kind];text.textContent=e.text;remove.textContent='削除';remove.setAttribute('aria-label',`${labels[e.kind]}を削除`);remove.onclick=()=>update({action:'delete',id:e.id});n.append(label,text,remove);return n;}));
  $('entry-count').textContent=`${state.entries.length} / 128件`;
  $('dot-url').value=state.dotUrl;$('dot-open').hidden=!state.dotUrl;
  if(state.dotUrl)$('dot-open').href=state.dotUrl;else $('dot-open').removeAttribute('href');
  $('dot-state').textContent=state.dotUrl?'設定済み / URLの実在・権限は未検証':'未設定';
}
async function guarded(action){if(pending)return false;pending=true;for(const b of document.querySelectorAll('button'))b.disabled=true;try{await action();return true;}catch(e){status(e.message);return false;}finally{pending=false;for(const b of document.querySelectorAll('button'))b.disabled=false;}}
async function update(body){return guarded(async()=>{state=await api('/api/workspace',{...body,revision:state.revision});render();status('試作プロセス内で更新しました。');});}
$('kind').onchange=()=>{const heavy=$('kind').value==='heavy';$('provider-label').hidden=!heavy;const p=executionPlan({kind:$('kind').value,provider:$('provider').value});$('plan').textContent=`実行先: ${p.provider} / STUB・未接続。自動フォールバックなし。`;};
$('provider').onchange=$('kind').onchange;
$('entry-form').onsubmit=async e=>{e.preventDefault();if(await update({action:'add',entry:{kind:$('entry-kind').value,text:$('entry-text').value}}))$('entry-text').value='';};
$('dot-form').onsubmit=e=>{e.preventDefault();update({action:'dot',url:$('dot-url').value.trim()});};
$('chat').onsubmit=e=>{e.preventDefault();guarded(async()=>{const result=await api('/api/workspace/chat',{kind:$('kind').value,provider:$('provider').value,text:$('text').value});state=result.state;render();$('text').value='';status(`${result.plan.provider}: STUB応答。外部処理は実行していません。`);});};
$('clear').onclick=()=>$('clear-confirm').showModal();
$('cancel-clear').onclick=()=>$('clear-confirm').close();
$('confirm-clear').onclick=async()=>{if(await update({action:'clear'}))$('clear-confirm').close();};
async function refresh(){if(pending)return;try{state=await api('/api/workspace');render();}catch(e){status(e.message);}}
try{const session=await(await fetch('/api/workspace/session')).json();token=session.token;await refresh();}catch(e){status(`接続できません: ${e.message}`);}
// Avoid overwriting in-progress form edits. Reconcile when returning to this page.
addEventListener('pageshow',()=>{if(token)refresh();});
addEventListener('focus',()=>{if(token&&!document.querySelector('input:focus,textarea:focus,select:focus'))refresh();});
