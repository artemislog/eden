import test from 'node:test';
import assert from 'node:assert/strict';
const {isBrainRequest,cleanAnswer,continuesBrain}=await import('../brain.mjs');
const {chooseSmartRoute}=await import('../server.mjs');

test('brain requests are detected only when the notebook is named or past records are asked',()=>{
  for(const t of['ブレインに聞いて、Artemisの次の一手は？','ノートブックで調べて','日記から先週の出来事を教えて','前に決めた方針は？'])assert.equal(isBrainRequest(t),true,t);
  for(const t of['少し相談したい','エアコン消して','今日のニュースを教えて','これ覚えておいて'])assert.equal(isBrainRequest(t),false,t);
});
test('public defaults do not route to an unconfigured notebook',()=>{
  assert.notEqual(chooseSmartRoute({mode:'ciel',engine:'smart',messages:[{role:'user',content:'ブレインに聞いて、今の進捗は？'}]}).engine,'brain');
  assert.equal(chooseSmartRoute({mode:'ciel',engine:'smart',messages:[{role:'user',content:'少し相談したい'}]}).engine,'local');
});
test('notebook answers lose citation markers and the suggestion tail',()=>{
  assert.equal(cleanAnswer('**現在地** 転換しました [1, 2]。次は棚卸し [3]。\n\n---\n\n💡 次のステップ'),'現在地 転換しました。次は棚卸し。');
});
test('section separators do not cut the notebook answer (regression 09-28)',()=>{
  const raw='今週の進捗をまとめました。\n\n---\n\n### 1. E.D.E.N.\n* v1.7 [1]\n\n---\n\n### 2. Omni系\n* OmniGate [16, 17]\n\n---\n\n💡 **次のステップのアイデア**  \n確認しますか？';
  const out=cleanAnswer(raw);
  assert.match(out,/v1\.7/);assert.match(out,/OmniGate/);assert.doesNotMatch(out,/次のステップ|\[\d/);
});
test('short follow-ups after a brain request stay on the brain',()=>{
  const m=(...u)=>u.flatMap((c,i)=>[{role:'user',content:c},...(i<u.length-1?[{role:'assistant',content:'…'}]:[])]);
  assert.equal(continuesBrain(m('ブレインに聞いて、今週の進捗は？','Omni系の記事は？E.D.E.N.の記事も')),true);
  assert.equal(continuesBrain(m('少し相談したい','Omni系の記事は？')),false);
  assert.notEqual(chooseSmartRoute({mode:'ciel',engine:'smart',messages:m('ブレインに聞いて、今週の進捗は？','Omni系の記事は？')}).engine,'brain');
});