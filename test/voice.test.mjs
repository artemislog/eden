import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateVoice, createVoiceStore, VOICE_DEFAULTS } from '../voice.mjs';

test('voice settings are clamped and unknown voices rejected',()=>{
  assert.deepEqual(validateVoice({base:'jm_kumo',blend:'jf_alpha',mix:0.9,speed:3,pitch:0.1}),{base:'jm_kumo',blend:'jf_alpha',mix:0.6,speed:1.6,pitch:0.8});
  assert.deepEqual(validateVoice({base:'jf_alpha',blend:'jf_alpha',mix:0.3,speed:1,pitch:1}),{base:'jf_alpha',blend:'',mix:0,speed:1,pitch:1});
  assert.throws(()=>validateVoice({base:'en_bella'}));
});
test('voice store saves per mode and resets to defaults',async()=>{
  const file=join(await mkdtemp(join(tmpdir(),'eden-voice-')),'voice-settings.json');
  const store=createVoiceStore(file);
  assert.equal(await store.get('ciel'),null);
  let all=await store.save('ciel',{base:'jf_nezumi',blend:'',mix:0,speed:1.1,pitch:1.05});
  assert.equal(all.ciel.base,'jf_nezumi');assert.equal(all.ciel.custom,true);assert.equal(all.jarvis.base,VOICE_DEFAULTS.jarvis.base);
  assert.equal(JSON.parse(await readFile(file,'utf8')).ciel.pitch,1.05);
  all=await store.save('ciel',null);
  assert.equal(all.ciel.custom,false);assert.equal(await store.get('ciel'),null);
  await assert.rejects(store.save('unknown',{base:'jm_kumo'}));
});
