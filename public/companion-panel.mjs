import {companionMarkup,initCompanions} from './companions.mjs';
import {personaMeta} from './persona-meta.mjs';
const labels={jarvis:'ジャービス',raphael:'ラファエル',ciel:'シエル'};
export function initCompanionPanel({getMode,isSecret,onOpen,onClose}) {
  const dialog=document.getElementById('companions-dialog'),host=document.getElementById('companions-host'),rail=document.getElementById('persona-rail');
  host.innerHTML=companionMarkup;let ui,pendingUi,state={personas:[]},token;
  async function refresh(){try{if(!token){const r=await fetch('/api/companions/session');if(!r.ok)throw Error();({token}=await r.json());}const r=await fetch('/api/companions',{method:'POST',headers:{'content-type':'application/json','x-companions-token':token},body:JSON.stringify({action:'state'})});if(!r.ok)throw Error();state=await r.json();renderRail();}catch{renderRail();}}
  function renderRail(){for(const p of state.personas)if(personaMeta[p.id]?.tier==='agent')Object.assign(personaMeta[p.id],{jp:p.name,name:p.name,role:p.role,personality:p.traits});rail.querySelector('.public-agent-group')?.remove();const group=document.createElement('div');group.className='agent-group public-agent-group';group.setAttribute('aria-label','配下AI');const label=document.createElement('span');label.className='agent-group-label';label.textContent=(labels[getMode()]||'主役')+'の配下';group.append(label);
    for(const p of state.personas.filter(p=>(p.supervisor||'ciel')===getMode())){const b=document.createElement('button');b.type='button';b.className='mode agent';const icon=document.createElement('span');icon.className='mode-icon';icon.textContent='◇';const name=document.createElement('b');name.textContent=p.name;b.append(icon,name);b.title=p.role||'会話・資料・特性';b.onclick=()=>open(p.id);group.append(b);}
    const add=document.createElement('button');add.type='button';add.className='mode agent';add.textContent='＋ 設定';add.onclick=()=>open();group.append(add);rail.append(group);
  }
  async function open(id=''){if(isSecret())return;onOpen();if(!dialog.open)dialog.showModal();try{if(!pendingUi)pendingUi=initCompanions(host,{supervisor:getMode(),selectedId:id,onChange:refresh});ui=await pendingUi;const found=state.personas.find(p=>p.id===id);await ui.select(found?.supervisor||getMode(),id);}catch{host.textContent='配下AIを読み込めませんでした。画面を再読み込みしてください。';}}
  document.getElementById('companions-button').onclick=()=>open();document.getElementById('companions-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{refresh();onClose();});refresh();
  return {open,renderRail,refresh};
}
