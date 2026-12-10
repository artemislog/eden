const $=id=>document.getElementById(id);let token,state,selected='',pending=false;
async function api(action,values={}){const r=await fetch('/api/companions',{method:'POST',headers:{'content-type':'application/json','x-companions-token':token},body:JSON.stringify({action,...values})});const data=await r.json();if(!r.ok)throw Error(data.error);return data;}
const status=s=>$('status').textContent=s;
async function act(fn){try{await fn();}catch(e){status(e.message);}}
async function refresh(){state=await api('state');if(!state.personas.some(p=>p.id===selected))selected=state.personas[0]?.id||'';render();}
function render(){
 $('people').replaceChildren();for(const p of state.personas){const b=document.createElement('button');b.textContent=p.name;b.className=p.id===selected?'active':'';b.onclick=()=>{selected=p.id;render();};$('people').append(b);}
 const p=state.personas.find(p=>p.id===selected);$('name').textContent=p?.name||'新しい人格';$('role').textContent=p?.role||'';$('pname').value=p?.name||'';$('prole').value=p?.role||'';$('traits').value=p?.traits||'';
 if(p?.model&&!Array.from($('model').options).some(o=>o.value===p.model))$('model').add(new Option(p.model,p.model));$('model').value=p?.model||'';
 $('history').replaceChildren();for(const m of state.histories[selected]||[]){const div=document.createElement('div');div.className=`bubble ${m.role}`;div.textContent=`${m.role==='user'?'あなた':p.name}\n${m.content}`;if(m.sources?.length){const c=document.createElement('p');c.className='citation';c.textContent='参照候補: '+m.sources.map(s=>`${s.document}（${s.chunk}）`).join(' / ');div.append(c);}$('history').append(div);}$('history').scrollTop=$('history').scrollHeight;
 $('docs').replaceChildren();for(const d of state.documents[selected]||[]){const row=document.createElement('p');row.textContent=d.name+' ';const b=document.createElement('button');b.textContent='削除';b.onclick=()=>act(async()=>{await api('removeDocument',{id:selected,documentId:d.id});await refresh();});row.append(b);$('docs').append(row);}
 $('send').disabled=pending||!p;$('clear').disabled=pending||!p;$('delete').disabled=pending||!p;
}
$('new').onclick=()=>{selected='';render();$('pname').focus();};
$('settings').onsubmit=e=>{e.preventDefault();act(async()=>{const r=await api('save',{id:selected||undefined,name:$('pname').value,role:$('prole').value,traits:$('traits').value,model:$('model').value});selected=r.id;await refresh();status('人格を保存しました。');});};
$('document').onsubmit=e=>{e.preventDefault();act(async()=>{await api('document',{id:selected,name:$('dname').value,content:$('dcontent').value});$('document').reset();await refresh();status('この人格の資料を追加しました。');});};
$('chat').onsubmit=e=>{e.preventDefault();if(pending)return;const id=selected,message=$('message').value;act(async()=>{pending=true;render();status('ローカルAIが考えています…');try{await api('chat',{id,message});$('message').value='';await refresh();status('回答しました。');}finally{pending=false;render();}});};
$('clear').onclick=()=>act(async()=>{if(confirm('この人格の会話履歴を消去しますか？')){await api('clearHistory',{id:selected});await refresh();}});
$('delete').onclick=()=>act(async()=>{if(confirm('この人格・資料・会話履歴を削除しますか？')){await api('delete',{id:selected});selected='';await refresh();}});
await act(async()=>{const r=await fetch('/api/companions/session');({token}=await r.json());await refresh();try{const data=await api('models');for(const name of data.models)if(!Array.from($('model').options).some(o=>o.value===name))$('model').add(new Option(name,name));render();}catch{status('Ollamaを起動するとモデルを選べます。起動後に画面を再読み込みしてください。');}});
