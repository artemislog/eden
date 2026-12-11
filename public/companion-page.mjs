import {companionMarkup,initCompanions} from './companions.mjs';
const host=document.getElementById('companions-host');host.innerHTML=companionMarkup;
const query=new URLSearchParams(location.search),owner=query.get('supervisor');
await initCompanions(host,{supervisor:['jarvis','raphael','ciel'].includes(owner)?owner:'ciel',selectedId:query.get('id')||''});
