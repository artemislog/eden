import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceData} from '../services.mjs';
test('environment supplies sensor times and keeps zero values without credentials',async()=>{
 const fetchOriginal=globalThis.fetch,token=process.env.EDEN_PUBLIC_REMO_TOKEN;process.env.EDEN_PUBLIC_REMO_TOKEN='test-only';let calls=[];
 globalThis.fetch=async url=>{calls.push(url);return Response.json(url.endsWith('/devices')?[{name:'test room',newest_events:{te:{val:25,created_at:'2026-10-03T13:00:00Z'},il:{val:0,created_at:'2026-10-03T12:00:00Z'}}}]:[]);};
 try{const d=await serviceData('environment');assert.equal(d.sensors[0].illumination,0);assert.equal(d.sensors[0].humidity,null);assert.equal(d.sensors[0].observations.illumination,'2026-10-03T12:00:00Z');assert.ok(!JSON.stringify(d).includes('test-only'));assert.equal(calls.length,2);await serviceData('environment');assert.equal(calls.length,2);}finally{globalThis.fetch=fetchOriginal;if(token)process.env.EDEN_PUBLIC_REMO_TOKEN=token;else delete process.env.EDEN_PUBLIC_REMO_TOKEN;}
});

import {environmentSummary,connectEnvironment,environmentUrl} from '../public/environment.mjs';
test('environment context retains zero and strips unbounded nested fields',()=>{
 const p={time:'2026-10-03T14:00:00Z',temperature:26,humidity:62,illumination:0,credentials:'discard'};
 const d=environmentSummary({generatedAt:p.time,sensors:[{name:'room',latest:p,count:12,points:Array(30).fill(p),extra:'discard'}],secrets:'discard'});
 assert.equal(d.sensors[0].latest.illumination,0);assert.equal(d.sensors[0].points.length,24);assert.ok(!JSON.stringify(d).includes('discard'));
 assert.equal(environmentSummary({sensors:[{latest:{time:'bad',humidity:Infinity},points:{malformed:true}}]}).sensors[0].latest.humidity,null);
 assert.equal(environmentSummary({sensors:'malformed'}),null);
});

test('environment popup accepts only the matching Google reply and removes listener',async()=>{
 const oldWindow=globalThis.window,oldLocation=globalThis.location;let receive,opened,removed=false;
 globalThis.location={origin:'http://127.0.0.1:4328'};
 globalThis.window={open(url){opened=new URL(url);return {};},addEventListener(type,fn){receive=fn;},removeEventListener(type,fn){removed=fn===receive;}};
 try{
  const pending=connectEnvironment('https://script.google.com/macros/s/EXAMPLE/exec');assert.equal(opened.origin,'https://script.google.com');assert.equal(opened.searchParams.get('origin'),location.origin);
  const data={source:'omni-environment-personal-ai',channel:opened.searchParams.get('channel'),result:{sensors:[{name:'room',latest:{time:'2026-10-03T14:00:00Z',illumination:0}}]}};
  receive({origin:'https://example.com',data});assert.equal(removed,false);
  receive({origin:'https://script.google.com',data:{...data,channel:'wrong'}});assert.equal(removed,false);
  receive({origin:'https://n-example-script.googleusercontent.com',data});const summary=await pending;assert.equal(summary.sensors[0].latest.illumination,0);assert.equal(removed,true);
 }finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;if(oldLocation===undefined)delete globalThis.location;else globalThis.location=oldLocation;}
});

test('unconfigured environment connection fails clearly',async()=>{await assert.rejects(connectEnvironment(),/未設定/);});
