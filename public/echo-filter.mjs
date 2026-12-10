// 音声認識の表記ゆれを含む「読み上げの一部」を除く。話者識別ではない。
export const normalizeEcho = text => String(text).normalize('NFKC').toLowerCase()
  .replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60))
  .replace(/[\s\p{P}\p{S}]/gu,'');
function nearSubstring(text, reference) {
  if(reference.includes(text))return true;
  if(text.length<6)return false;
  const limit=Math.min(6,Math.floor(text.length*.2));
  let previous=new Uint16Array(reference.length+1);
  for(let i=1;i<=text.length;i++) {
    const row=new Uint16Array(reference.length+1);row[0]=i;
    for(let j=1;j<=reference.length;j++)row[j]=Math.min(previous[j]+1,row[j-1]+1,previous[j-1]+(text[i-1]===reference[j-1]?0:1));
    previous=row;
  }
  return previous.some(cost=>cost<=limit);
}
function common(a,b) {
  let best='',row=new Uint16Array(b.length+1);
  for(let i=1;i<=a.length;i++){let previous=0;for(let j=1;j<=b.length;j++){const keep=row[j];row[j]=a[i-1]===b[j-1]?previous+1:0;if(row[j]>best.length)best=a.slice(i-row[j],i);previous=keep;}}
  return best;
}
export function removePlaybackEcho(heard,spoken) {
  const original=normalizeEcho(heard),reference=normalizeEcho(spoken);
  if(!original||!reference)return heard.trim();
  if(nearSubstring(original,reference))return '';
  // 長い一致部分だけを除去。独立した割り込み（「次の曲にして」等）は残す。
  let rest=original;
  for(let i=0;i<8;i++){const part=common(rest,reference);if(part.length<5)break;rest=rest.replace(part,'');}
  if(rest===original)return heard.trim();
  if(rest.length<4||nearSubstring(rest,reference))return '';
  return rest;
}
