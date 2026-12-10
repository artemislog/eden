// 思考エンジンの選び方。auto はジャービスだけ常にPC内、ほかは「まずPC内、必要なときだけ契約内のクラウドへ」。
// v2.0: claude（Claude Code・契約内）を追加。シークレットモードとオフラインは必ずPC内。
export function resolveRoute(mode,engine='auto',model='',{secret=false,offline=false}={}) {
  if(secret||engine==='local')return{engine:'local',model,fallbackLocal:false};
  if(engine==='codex')return{engine:'codex',model:'',fallbackLocal:false};
  if(engine==='claude')return{engine:'claude',model:'',fallbackLocal:false};
  if(offline)return{engine:'local',model:'',fallbackLocal:false};
  return mode==='jarvis'?{engine:'local',model:'',fallbackLocal:false}:{engine:'smart',model:'',fallbackLocal:true};
}
