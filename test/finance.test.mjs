import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteSymbols} from '../services.mjs';
const {chooseSmartRoute}=await import('../server.mjs');
const ask=content=>chooseSmartRoute({mode:'raphael',engine:'smart',messages:[{role:'user',content}]});

test('stock questions are routed with data instead of being answered blind',()=>{
  // 「株価」does not contain「価格」— this was the original bug.
  assert.equal(ask('トヨタの株価は？').engine,'local');
  assert.equal(ask('日経平均はいくら？').engine,'local');
  assert.equal(ask('7203の株価を教えて').engine,'local');
  assert.equal(ask('架空商事の株価は？').engine,'codex');
  assert.equal(ask('少し相談したい').engine,'local');
});
test('symbols resolve from names, 4-digit codes and tickers, but not years',()=>{
  assert.deepEqual(quoteSymbols('トヨタと日経平均').map(s=>s.symbol),['^N225','7203.T']);
  assert.deepEqual(quoteSymbols('銘柄コード6758の株価').map(s=>s.symbol),['6758.T']);
  assert.deepEqual(quoteSymbols('NVDAの株価').map(s=>s.symbol),['NVDA']);
  assert.deepEqual(quoteSymbols('2026年の株の予定'),[]);
});
