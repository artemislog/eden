// Pure, bounded novel continuity contract shared by server and browser.
const clean = (v,n) => typeof v === 'string' ? v.replace(/\u0000/g,'').trim().slice(0,n) : '';
export function cleanNovel(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.chapters)) return null;
  if (value.chapters.length > 100) throw Error('1作品は100章までです。別の巻として保存してください。');
  if (value.chapters.some(c => typeof c?.text === 'string' && c.text.length > 16000)) throw Error('1章は16,000字までです。章を分けてください。');
  const chapters = value.chapters.map(c => ({heading:clean(c?.heading,60), text:clean(c?.text,16000)})).filter(c=>c.text);
  if (chapters.reduce((n,c)=>n+c.text.length,0)>400000) throw Error('作品の本文は40万字までです。');
  return {title:clean(value.title,80), characters:clean(value.characters,1200), summary:clean(value.summary,5000), chapters};
}
export function novelContext(value) {
 const p=cleanNovel(value); if(!p?.chapters.length)return '';
 const all=p.chapters.map((c,i)=>`第${i+1}章 ${c.heading}\n${c.text}`).join('\n\n');
 return `作品名: ${p.title}\n人物・外見の固定設定: ${p.characters}\nここまでの要点（作者が編集可能）: ${p.summary}\n既存${p.chapters.length}章。以下の末尾から続きを書く。既存本文を繰り返さず、勝手に最初からやり直さない。\n${all.length>14000?'（長い本文の前半は省略。要点欄の設定を優先）\n':''}${all.slice(-14000)}`;
}
export function mergeNovel(previous, next) {
 const p=cleanNovel(previous); if(!next || next.kind!=='novel') throw Error('小説の結果ではありません。');
 return {...next,title:p?.title || next.title,characters:p?.characters || next.characters || '',summary:p?.summary || next.summary || '',chapters:[...(previous?.chapters || []),...next.chapters]};
}
export function validateNovelArchive(p) {
 if(p?.app!=='E.D.E.N.' || p.version!==1 || p.kind!=='novel')throw Error('対応する小説ZIPではありません。');
 if(p.chapters?.some(c=>!c || typeof c.text!=='string' || !c.text.trim()))throw Error('空の章や不正な章があります。');
 const n=cleanNovel(p); if(!n?.chapters.length)throw Error('本文がありません。');
 const chapters=n.chapters.map((c,i)=>{
  const data=p.chapters[i]?.image?.data;
  if(data && (typeof data!=='string'||data.length>16000000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data)))throw Error('挿絵の形式が不正です。');
  return {...c,image:data?{url:data}:null};
 });
 return {...n,kind:'novel',chapters,instructions:clean(p.instructions,4000),idea:clean(p.idea,4000)};
}
